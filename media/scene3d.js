// Geometry of the 3D view: outline of the board, walls, places of the components. Runs in the webview and in Node.
"use strict";
(() => {
  const MAX_STEPS = 5e6; // looking for the next line; a real outline takes a few for each
  const JOIN = 0.05; // mm between the ends of two lines of the outline that KiCad still takes as one

  // --- matrices, column by column as WebGL wants them -----------------------

  const identity = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

  function multiply(a, b) {
    const out = new Array(16).fill(0);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) out[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
    return out;
  }

  function translation(x, y, z) { const m = identity(); m[12] = x; m[13] = y; m[14] = z; return m; }
  function scaling(x, y, z) { const m = identity(); m[0] = x; m[5] = y; m[10] = z; return m; }

  /** Turn around the axis 0, 1 or 2 by degrees. */
  function rotation(axis, degrees) {
    const m = identity(), a = (degrees * Math.PI) / 180, i = (axis + 1) % 3, j = (axis + 2) % 3;
    m[i * 4 + i] = m[j * 4 + j] = Math.cos(a);
    m[i * 4 + j] = Math.sin(a);
    m[j * 4 + i] = -Math.sin(a);
    return m;
  }

  function perspective(angle, aspect, near, far) {
    const f = 1 / Math.tan((angle * Math.PI) / 360), m = new Array(16).fill(0);
    m[0] = f / aspect; m[5] = f;
    m[10] = (far + near) / (near - far); m[11] = -1; m[14] = (2 * far * near) / (near - far);
    return m;
  }

  /** Where a 3D model of a footprint stands: x to the right, y up, z towards the front side; the board is around z = 0. */
  function modelMatrix(footprint, model, thickness) {
    const xyz = (part, otherwise) => {
      const v = part?.xyz ?? part;
      return Array.isArray(v) && v.length === 3 && v.every(Number.isFinite) ? v : otherwise;
    };
    const { position, rotation: angle = 0 } = footprint.at, isBack = footprint.layer === "B.Cu";
    const turn = xyz(model.rotate, [0, 0, 0]);
    return [
      translation(position.x, -position.y, ((isBack ? -1 : 1) * thickness) / 2),
      rotation(2, angle),
      ...(isBack ? [rotation(1, 180), rotation(2, 180)] : []),
      translation(...xyz(model.offset, [0, 0, 0])),
      rotation(2, -turn[2]), rotation(1, -turn[1]), rotation(0, -turn[0]),
      scaling(...xyz(model.scale, [1, 1, 1])),
    ].reduce(multiply);
  }

  // --- outline ---------------------------------------------------------------

  const near = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) <= JOIN;

  /** Closed loops out of lines, each a list of points, in any order and direction. Open ones are left out. */
  function loops(lines) {
    const closed = [], open = [];
    for (const line of lines) {
      if (line.length > 3 && near(line[0], line.at(-1))) closed.push(line.slice(0, -1));
      else if (line.length > 1 && !(line.length === 2 && near(...line))) open.push(line);
    }
    // Ends by the square they are in; a neighbour may be in the next one.
    const cells = new Map(), cell = ([x, y], dx = 0, dy = 0) => `${Math.floor(x / JOIN) + dx},${Math.floor(y / JOIN) + dy}`;
    const ends = open.flatMap((line, i) => [{ i, at: line[0], line }, { i, at: line.at(-1), line: [...line].reverse() }]);
    for (const end of ends) {
      const key = cell(end.at);
      if (cells.has(key)) cells.get(key).push(end); else cells.set(key, [end]);
    }
    const used = new Set();
    let steps = 0;
    const next = (at) => {
      let best, distance = JOIN;
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          for (const end of cells.get(cell(at, dx, dy)) ?? []) {
            if (++steps > MAX_STEPS) return undefined;
            const d = Math.hypot(end.at[0] - at[0], end.at[1] - at[1]);
            if (!used.has(end.i) && d <= distance) { best = end; distance = d; }
          }
        }
      }
      return best;
    };
    open.forEach((line, i) => {
      if (used.has(i)) return;
      used.add(i);
      const loop = [...line];
      while (!(loop.length > 2 && near(loop[0], loop.at(-1)))) {
        const end = next(loop.at(-1));
        if (!end) return;
        used.add(end.i);
        for (const p of end.line.slice(1)) loop.push(p);
      }
      closed.push(loop.slice(0, -1));
    });
    return closed;
  }

  /** The points of a round hole, or of a slot between two points. */
  function holeOutline(a, b, radius, steps = 24) {
    const angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const half = (at, from) => Array.from({ length: steps / 2 + 1 }, (_, i) => {
      const t = from + (Math.PI * i) / (steps / 2);
      return [at[0] + radius * Math.cos(t), at[1] + radius * Math.sin(t)];
    });
    return [...half(b, angle - Math.PI / 2), ...half(a, angle + Math.PI / 2)];
  }

  const rectangle = ({ x, y, w, h }) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];

  /** Box around points, or undefined without any. */
  function boxOf(points) {
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    for (const [x, y] of points) {
      x1 = Math.min(x1, x); x2 = Math.max(x2, x);
      y1 = Math.min(y1, y); y2 = Math.max(y2, y);
    }
    return x1 < x2 && y1 < y2 && [x1, y1, x2, y2].every(Number.isFinite) ? { x: x1, y: y1, w: x2 - x1, h: y2 - y1 } : undefined;
  }

  /** Radius around a point that holds a mesh placed by a matrix; its box is good enough. */
  function reachOf(box, matrix, centre) {
    let reach = 0;
    for (let corner = 0; corner < 8; corner++) {
      const p = [0, 1, 2].map((i) => box[corner & (1 << i) ? 1 : 0][i]);
      reach = Math.max(reach, Math.hypot(...[0, 1, 2].map((i) => matrix[i] * p[0] + matrix[4 + i] * p[1] + matrix[8 + i] * p[2] + matrix[12 + i] - centre[i])));
    }
    return reach;
  }

  /** The least and greatest corner of positions. */
  function bounds(positions) {
    const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
    positions.forEach((v, i) => { low[i % 3] = Math.min(low[i % 3], v); high[i % 3] = Math.max(high[i % 3], v); });
    return [low, high];
  }

  /** Walls between the two sides along outlines in board coordinates: [{ points, color: [r, g, b] in bytes }]. */
  function walls(outlines, thickness) {
    const sides = outlines.reduce((sum, o) => sum + o.points.length, 0);
    const positions = new Float32Array(sides * 12), normals = new Int8Array(sides * 16), colors = new Uint8Array(sides * 16);
    const indices = new Uint32Array(sides * 6);
    let side = 0;
    for (const { points, color } of outlines) {
      points.forEach((a, i) => {
        const b = points[(i + 1) % points.length], length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        const v = side * 4;
        [[a, 1], [b, 1], [b, -1], [a, -1]].forEach(([p, z], k) => {
          positions.set([p[0], -p[1], (z * thickness) / 2], (v + k) * 3);
          normals.set([(127 * (b[1] - a[1])) / length, (127 * (b[0] - a[0])) / length, 0, 0], (v + k) * 4);
          colors.set([...color, 255], (v + k) * 4);
        });
        indices.set([v, v + 1, v + 2, v, v + 2, v + 3], side * 6);
        side++;
      });
    }
    return { positions, normals, colors, indices };
  }

  // --- colours ---------------------------------------------------------------

  // Names in the board setup of KiCad: [solder mask, silkscreen].
  const NAMED = {
    green: [20, 75, 45], red: [150, 20, 20], blue: [15, 45, 130], purple: [65, 15, 85], black: [18, 18, 20],
    white: [225, 225, 225], yellow: [190, 170, 15],
  };

  /** Colour of a layer of the stackup as [r, g, b]: a name or #rrggbb. */
  function stackColor(stackup, layer, otherwise) {
    const text = String(stackup?.layers?.find((l) => l.name === layer)?.color ?? "").toLowerCase();
    const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/.exec(text);
    if (hex) return hex.slice(1).map((h) => parseInt(h, 16));
    return Object.hasOwn(NAMED, text) ? NAMED[text] : NAMED[otherwise];
  }

  const mix = (a, b, part) => a.map((v, i) => Math.round(v * (1 - part) + b[i] * part));

  const api = { identity, multiply, translation, scaling, rotation, perspective, modelMatrix, loops, holeOutline, rectangle, boxOf, reachOf, bounds, walls, stackColor, mix };
  if (typeof module !== "undefined") module.exports = api;
  else globalThis.KicadScene3d = api;
})();
