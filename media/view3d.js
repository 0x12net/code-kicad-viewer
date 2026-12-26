// The 3D view of a board or footprint: its two sides are pictures of what KiCanvas paints, the components STEP models.
"use strict";
(() => {
  const scene = globalThis.KicadScene3d;
  const COPPER = 0.035; // mm
  const MARGIN = 2; // mm around a footprint, or a board without an outline
  const MAX_PICTURE = 4096, MAX_DETAIL = 60; // pixels, pixels per mm
  const ANGLE = 30; // of the camera, degrees
  const LAMINATE = [120, 108, 70], GOLD = [212, 175, 55], SILVER = [190, 192, 195];
  const HOLES = [":Via:Holes", ":Pad:Holes", ":NonPlatedHoles"];
  const sideLayers = (side, pads) => [`${side}.Cu`, `:${side}.Cu:Zones`, `:${side}.Cu:Vias`, pads, `${side}.Mask`, `${side}.SilkS`];
  const FRONT = sideLayers("F", ":Pads:Front"), BACK = sideLayers("B", ":Pads:Back");

  const el = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  };

  // --- what KiCanvas paints ----------------------------------------------------

  /** Paint the board once more into lists of shapes: Map of layer -> [{ circle } | { line, width } | { area }]. */
  function record(viewer) {
    const Renderer = Object.getPrototypeOf(viewer.renderer.constructor);
    const layers = new Map();
    let list = [];
    const points = (all) => all.map((p) => [p.x, p.y]);
    class Recorder extends Renderer {
      constructor() { super({ style: {} }); }
      update_canvas_size() {}
      clear_canvas() {}
      remove_layer() {}
      start_layer(name) { layers.set(name, list = []); }
      end_layer() { return { dispose() {} }; }
      circle(...args) { const c = super.prep_circle(...args); list.push({ circle: [c.center.x, c.center.y], radius: c.radius }); }
      arc(...args) { super.prep_arc(...args); }
      line(...args) { const l = super.prep_line(...args); list.push({ line: points(l.points), width: l.width }); }
      polygon(...args) { list.push({ area: points(super.prep_polygon(...args).points) }); }
    }
    const set = viewer.create_layer_set();
    // The painter of the viewer with its changes (vias, hidden texts), but drawing into the recorder.
    const painter = viewer.create_painter.call(Object.create(viewer, { renderer: { value: new Recorder() }, layers: { value: set } }));
    painter.paintable_layers = function* () {
      for (const name of ["Edge.Cuts", ...FRONT, ...BACK, ...HOLES]) {
        const layer = set.by_name(name);
        if (layer) yield layer;
      }
    };
    painter.paint(viewer.document);
    return layers;
  }

  function draw(context, shapes, color) {
    context.fillStyle = context.strokeStyle = `rgb(${color.join(" ")})`;
    context.lineCap = context.lineJoin = "round";
    for (const s of shapes) {
      context.beginPath();
      if (s.circle) context.arc(...s.circle, s.radius, 0, 2 * Math.PI);
      else for (const [x, y] of s.area ?? s.line) context.lineTo(x, y);
      if (s.line) { context.lineWidth = s.width; context.stroke(); } else context.fill();
    }
  }

  /** What the sides and walls are made of. */
  function describe(app, view) {
    const { viewer } = app, layers = record(viewer);
    const of = (...names) => names.flatMap((n) => layers.get(n) ?? []);
    const circle = (s) => scene.holeOutline(s.circle, s.circle, s.radius, 48);
    const edges = of("Edge.Cuts");
    const loops = scene.loops(edges.filter((s) => s.line).map((s) => s.line));
    for (const s of edges) if (s.circle) loops.push(circle(s));
    let box = scene.boxOf(loops.flat());
    if (view || !box) {
      // No board: a plate under everything there is.
      const all = of("Edge.Cuts", ...FRONT, ...BACK).flatMap((s) => (s.circle ? circle(s) : s.line ?? s.area));
      const inner = view ?? scene.boxOf(all) ?? { x: 0, y: 0, w: 10, h: 10 };
      box = { x: inner.x - MARGIN, y: inner.y - MARGIN, w: inner.w + 2 * MARGIN, h: inner.h + 2 * MARGIN };
      loops.push(scene.rectangle(box));
    }
    const holes = (...names) => of(...names).map((s) => (s.circle ? circle(s) : scene.holeOutline(s.line[0], s.line.at(-1), s.width / 2)));
    return { of, box, loops, plated: holes(":Via:Holes", ":Pad:Holes"), bare: holes(":NonPlatedHoles") };
  }

  /** Picture of one side in board coordinates; what is not board is transparent. */
  function picture({ of, box, loops }, [copper, zones, vias, pads, mask, silk], colors, limit) {
    const scale = Math.min(MAX_DETAIL, Math.min(MAX_PICTURE, limit) / Math.max(box.w, box.h));
    const make = () => {
      const canvas = el("canvas", { width: Math.max(1, Math.ceil(box.w * scale)), height: Math.max(1, Math.ceil(box.h * scale)) });
      const context = canvas.getContext("2d");
      context.setTransform(scale, 0, 0, scale, -box.x * scale, -box.y * scale);
      return context;
    };
    const fill = (context, color) => { context.fillStyle = `rgb(${color.join(" ")})`; context.fillRect(box.x, box.y, box.w, box.h); };
    const put = (from, to) => { to.save(); to.resetTransform(); to.drawImage(from.canvas, 0, 0); to.restore(); };
    const metal = of(copper, zones, vias, pads), openings = of(mask);

    const main = make(), extra = make();
    fill(main, scene.mix(colors.mask, LAMINATE, 0.1));
    draw(main, metal, scene.mix(colors.mask, colors.metal, 0.25));
    // Where the solder mask is open.
    fill(extra, LAMINATE);
    draw(extra, metal, colors.metal);
    extra.globalCompositeOperation = "destination-in";
    const holesOfMask = make();
    draw(holesOfMask, openings, [0, 0, 0]);
    put(holesOfMask, extra);
    put(extra, main);
    // Silkscreen, which is not printed there.
    extra.globalCompositeOperation = "source-over";
    extra.clearRect(box.x, box.y, box.w, box.h);
    draw(extra, of(silk), colors.silk);
    extra.globalCompositeOperation = "destination-out";
    put(holesOfMask, extra);
    put(extra, main);

    main.globalCompositeOperation = "destination-out";
    draw(main, of(...HOLES), [0, 0, 0]);
    main.globalCompositeOperation = "destination-in";
    main.beginPath();
    for (const loop of loops) {
      loop.forEach(([x, y], i) => (i ? main.lineTo(x, y) : main.moveTo(x, y)));
      main.closePath();
    }
    main.fill("evenodd");
    for (const { canvas } of [extra, holesOfMask]) canvas.width = canvas.height = 0; // free the memory now
    return main.canvas;
  }

  // --- WebGL ---------------------------------------------------------------------

  const VERTEX = `#version 300 es
    layout(location=0) in vec3 position; layout(location=1) in vec4 normal; layout(location=2) in vec4 color; layout(location=3) in vec2 place;
    uniform mat4 camera, model, view;
    out vec3 side; out vec4 paint; out vec2 at;
    void main() {
      side = mat3(view) * mat3(model) * normal.xyz; paint = color; at = place;
      gl_Position = camera * model * vec4(position, 1.0);
    }`;
  const FRAGMENT = `#version 300 es
    precision highp float;
    in vec3 side; in vec4 paint; in vec2 at;
    uniform sampler2D picture; uniform bool pictured;
    out vec4 result;
    void main() {
      vec4 base = pictured ? texture(picture, at) : paint;
      if (base.a < 0.5) discard;
      vec3 n = normalize(side + vec3(0.0, 0.0, 1e-6));
      vec3 light = normalize(vec3(-0.25, 0.45, 1.0));
      float lit = 0.42 + 0.58 * abs(dot(n, light)) + 0.18 * pow(abs(dot(n, normalize(light + vec3(0.0, 0.0, 1.0)))), 24.0);
      result = vec4(base.rgb / base.a * lit, 1.0);
    }`;

  class Screen {
    constructor(canvas) {
      const gl = this.gl = canvas.getContext("webgl2", { antialias: true, alpha: true });
      if (!gl) throw new Error("WebGL 2 is not available");
      this.canvas = canvas;
      const program = gl.createProgram();
      for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
        const shader = gl.createShader(type);
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        gl.attachShader(program, shader);
      }
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(program));
      gl.useProgram(program);
      this.uniform = Object.fromEntries(["camera", "model", "view", "pictured"].map((n) => [n, gl.getUniformLocation(program, n)]));
      gl.enable(gl.DEPTH_TEST);
    }

    get limit() { return this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE); }

    mesh({ positions, normals, colors, places, indices }) {
      const { gl } = this, array = gl.createVertexArray(), buffers = [];
      const buffer = () => { buffers.push(gl.createBuffer()); return buffers.at(-1); };
      gl.bindVertexArray(array);
      [[positions, 3, gl.FLOAT, false], [normals, 4, gl.BYTE, true], [colors, 4, gl.UNSIGNED_BYTE, true], [places, 2, gl.FLOAT, false]].forEach(([data, size, type, scaled], i) => {
        if (!data) return;
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer());
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(i);
        gl.vertexAttribPointer(i, size, type, scaled, 0, 0);
      });
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buffer());
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
      gl.bindVertexArray(null);
      return { array, buffers, count: indices.length };
    }

    free({ array, buffers }) {
      this.gl.deleteVertexArray(array);
      for (const b of buffers) this.gl.deleteBuffer(b);
    }

    /** One side of the board. */
    side({ x, y, w, h }, z, canvas) {
      const { gl } = this, texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true); // no dark seams at the edges
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const sharp = gl.getExtension("EXT_texture_filter_anisotropic");
      if (sharp) gl.texParameterf(gl.TEXTURE_2D, sharp.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(sharp.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
      const mesh = this.mesh({
        positions: new Float32Array(scene.rectangle({ x, y, w, h }).flatMap(([px, py]) => [px, -py, z])),
        normals: new Int8Array(new Array(4).fill([0, 0, 127, 0]).flat()),
        places: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
      });
      return { ...mesh, texture };
    }

    /** Draw [{ mesh, model }] as the camera sees them. */
    draw(items, view, near, far) {
      const { gl, canvas } = this, ratio = window.devicePixelRatio;
      const width = Math.max(1, Math.round(canvas.clientWidth * ratio)), height = Math.max(1, Math.round(canvas.clientHeight * ratio));
      if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
      gl.viewport(0, 0, width, height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.uniformMatrix4fv(this.uniform.camera, false, scene.multiply(scene.perspective(ANGLE, width / height, near, far), view));
      gl.uniformMatrix4fv(this.uniform.view, false, view);
      for (const { mesh, model } of items) {
        gl.uniformMatrix4fv(this.uniform.model, false, model);
        gl.uniform1i(this.uniform.pictured, mesh.texture ? 1 : 0);
        if (mesh.texture) gl.bindTexture(gl.TEXTURE_2D, mesh.texture);
        gl.bindVertexArray(mesh.array);
        gl.drawElements(gl.TRIANGLES, mesh.count, gl.UNSIGNED_INT, 0);
      }
    }

    /** A page may have only a few contexts, so do not wait for the garbage collector. */
    dispose() { this.gl.getExtension("WEBGL_lose_context")?.loseContext(); }
  }

  // --- the view --------------------------------------------------------------------

  // Drawn here, as the icon font has only what KiCanvas needs: [lines, filled face], 24 x 24.
  const CUBE = "M12 3 20 7.5V16.5L12 21 4 16.5V7.5Z";
  const ICONS = {
    top: [`${CUBE}M4 7.5 12 12 20 7.5M12 12V21`, "M12 3 20 7.5 12 12 4 7.5Z"],
    bottom: [`${CUBE}M4 16.5 12 12 20 16.5M12 12V3`, "M12 21 20 16.5 12 12 4 16.5Z"],
    tilted: [`${CUBE}M4 7.5 12 12 20 7.5M12 12V21`, ""],
    components: ["M7 7H17V17H7ZM10 7V3.5M14 7V3.5M10 17V20.5M14 17V20.5M7 10H3.5M7 14H3.5M17 10H20.5M17 14H20.5", ""],
  };

  function icon(name) {
    const make = (tag, attributes) => {
      const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
      for (const [k, v] of Object.entries(attributes)) node.setAttribute(k, v);
      return node;
    };
    const [lines, face] = ICONS[name], svg = make("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" });
    svg.append(make("path", { d: face, fill: "currentColor" }), make("path", { d: lines, fill: "none", stroke: "currentColor", "stroke-width": "1.6", "stroke-linejoin": "round" }));
    return svg;
  }

  const STYLE = `
    .view3d { position: absolute; inset: 0; z-index: 20; font: 13px var(--vscode-font-family); color: var(--text); background: linear-gradient(#ffffff, #c2c2c2); }
    canvas { position: absolute; inset: 0; width: 100%; height: 100%; outline: none; cursor: grab; touch-action: none; }
    canvas:active { cursor: grabbing; }
    .tools { position: absolute; top: 8px; left: 8px; display: flex; gap: 0.2em; padding: 0.2em; background: var(--activity-bar-bg); border-radius: 4px; }
    button { all: unset; box-sizing: border-box; width: 32px; height: 32px; padding: 5px; cursor: pointer; border-radius: 4px; color: var(--activity-bar-fg); }
    button:hover, button[aria-pressed="true"] { background: var(--activity-bar-active-bg); color: var(--activity-bar-active-fg); }
    button:focus-visible { outline: 1px solid var(--accent); outline-offset: -1px; }
    button[aria-pressed="false"] { opacity: 0.55; } svg { display: block; width: 100%; height: 100%; }
    .status { position: absolute; left: 8px; bottom: 8px; max-width: calc(100% - 32px); padding: 5px 8px; border: 1px solid var(--line); background: var(--panel); white-space: pre-wrap; }
    .status ul { margin: 4px 0 6px; padding-left: 18px; max-height: 30vh; overflow: auto; } summary { cursor: pointer; }
    [hidden] { display: none !important; }`;

  const VIEWS = { top: [0, 0], bottom: [180, 180], tilted: [50, -30] }; // [pitch, turn] in degrees
  const meshes = new Map(); // key of a file -> mesh, for a reload while the view is open

  let post = () => {}; // sends a message to the extension
  let source = null; // { app, key, view } of the board on screen
  let shown = null; // View
  let kept = null; // { key, camera } of the view that is open, to open it again after a reload
  let requests = 0;
  let withModels = true;

  class View {
    constructor({ app, view }, camera) {
      this.app = app;
      this.items = []; // the board
      this.parts = []; // { name, model }
      this.keys = new Map(); // name of a model -> key of its file
      this.uploaded = new Map(); // key -> mesh on the graphics card
      this.problems = new Map(); // name -> text
      this.canvas = el("canvas", { tabIndex: 0 });
      this.status = el("div", { className: "status", textContent: "Preparing the board…" });
      const button = (name, title, act) => {
        const b = el("button", { title }, icon(name));
        b.setAttribute("aria-label", title);
        b.addEventListener("click", act);
        return b;
      };
      const models = button("components", "Components", () => {
        withModels = !withModels;
        models.setAttribute("aria-pressed", String(withModels));
        this.redraw();
      });
      models.setAttribute("aria-pressed", String(withModels));
      this.root = el("div", { className: "view3d" }, el("style", { textContent: STYLE }), this.canvas,
        el("div", { className: "tools" }, button("top", "From above (Z)", () => this.look("top")), button("bottom", "From below (Shift+Z)", () => this.look("bottom")),
          button("tilted", "Tilted (Home)", () => this.look("tilted")), models),
        this.status);
      const place = app.viewer.canvas.getRootNode().host.parentElement;
      place.style.position = "relative";
      place.append(this.root);
      this.listen();
      this.resize = new ResizeObserver(() => this.redraw());
      this.resize.observe(this.canvas);
      // Let the message appear first.
      setTimeout(() => {
        if (shown !== this) return;
        try { this.build(view, camera); } catch (e) {
          console.error("The 3D view is not available:", e);
          this.status.textContent = `Cannot show this board in 3D.\n${e?.message ?? e}`;
        }
      }, 30);
    }

    build(view, camera) {
      const board = this.app.viewer.document, { stackup } = board.setup ?? {};
      const thickness = Math.min(20, Math.max(0.1, board.general?.thickness || 1.6));
      this.screen = new Screen(this.canvas);
      this.canvas.addEventListener("webglcontextlost", () => { if (shown === this) close(); });
      const parts = describe(this.app, view), { box } = parts;
      const metal = /hal|hasl|silver|tin/i.test(stackup?.copper_finish ?? "") ? SILVER : GOLD;
      [["F", FRONT, 1], ["B", BACK, -1]].forEach(([side, layers, z]) => {
        const colors = { metal, mask: scene.stackColor(stackup, `${side}.Mask`, "green"), silk: scene.stackColor(stackup, `${side}.SilkS`, "white") };
        const canvas = picture(parts, layers, colors, this.screen.limit);
        this.items.push({ mesh: this.screen.side(box, (z * thickness) / 2, canvas), model: scene.identity() });
        canvas.width = canvas.height = 0;
      });
      const outlines = [...[...parts.loops, ...parts.bare].map((points) => ({ points, color: LAMINATE })), ...parts.plated.map((points) => ({ points, color: metal }))];
      this.items.push({ mesh: this.screen.mesh(scene.walls(outlines, thickness)), model: scene.identity() });

      this.centre = [box.x + box.w / 2, -(box.y + box.h / 2), 0];
      this.size = Math.hypot(box.w, box.h);
      this.reach = this.size / 2; // of the board and its components, from the centre
      this.camera = camera;
      if (!camera) this.look("tilted");
      for (const footprint of board.footprints) {
        for (const model of footprint.models ?? []) {
          if (model.hide || typeof model.filename !== "string") continue;
          const lifted = thickness + 2 * COPPER;
          this.parts.push({ name: model.filename, model: scene.modelMatrix(footprint, model, lifted) });
        }
      }
      this.request();
    }

    /** Ask the extension for the models. */
    request() {
      this.names = new Set(this.parts.map((p) => p.name));
      this.problems.clear();
      this.done = new Set();
      this.id = ++requests;
      if (this.names.size) post({ type: "models", id: this.id, names: [...this.names], known: [...meshes.keys()] });
      this.report();
      this.redraw();
    }

    /** The answer for the models with these names, which are all the same file. */
    receive({ id, names, key, mesh, missing, error }) {
      if (id !== this.id || !this.screen) return;
      if (mesh) meshes.set(key, mesh);
      const data = meshes.get(key);
      if (data && !this.uploaded.has(key)) this.uploaded.set(key, this.screen.mesh(data));
      const extent = data && scene.bounds(data.positions);
      for (const name of names) {
        this.done.add(name);
        if (data) this.keys.set(name, key);
        else {
          this.keys.delete(name);
          this.problems.set(name, missing ? "not found" : error ?? "not available");
        }
      }
      if (extent) {
        const same = new Set(names);
        for (const p of this.parts) if (same.has(p.name)) this.reach = Math.max(this.reach, scene.reachOf(extent, p.model, this.centre));
        if (this.looks) this.look(this.looks); // not moved yet: keep everything in view
      }
      if (this.done.size === this.names.size) this.forget();
      this.report();
      this.redraw();
    }

    /** Free the models that are not used any more. */
    forget() {
      const used = new Set(this.keys.values());
      for (const key of meshes.keys()) if (!used.has(key)) meshes.delete(key);
      for (const [key, mesh] of this.uploaded) {
        if (used.has(key)) continue;
        this.screen.free(mesh);
        this.uploaded.delete(key);
      }
    }

    report() {
      const left = this.names.size - this.done.size, bad = this.problems;
      this.status.hidden = !left && !bad.size;
      if (left) this.status.textContent = `Reading 3D models: ${this.done.size} of ${this.names.size}`;
      else if (bad.size) {
        const list = el("ul", {}, ...[...bad].map(([name, text]) => el("li", { textContent: `${name}: ${text}` })));
        this.status.replaceChildren(el("details", {}, el("summary", { textContent: `3D models not shown: ${bad.size} of ${this.names.size}` }), list,
          "Folders with 3D models can be added in the settings (gear icon)."));
      }
    }

    // --- camera: { pitch, turn, distance, target }

    look(name) {
      if (!this.centre) return;
      const [pitch, turn] = VIEWS[name];
      const aspect = this.canvas.clientWidth / Math.max(1, this.canvas.clientHeight);
      const distance = (this.reach * 1.02) / Math.sin((ANGLE * Math.PI) / 360) / Math.min(1, aspect);
      this.looks = name;
      this.camera = { pitch, turn, distance, target: [...this.centre] };
      this.redraw();
    }

    turned() { return scene.multiply(scene.rotation(0, -this.camera.pitch), scene.rotation(2, this.camera.turn)); }

    /** Move what the camera looks at by a distance on the screen, in mm. */
    shift(dx, dy) {
      const r = this.turned(); // its rows are the axes of the screen
      for (let i = 0; i < 3; i++) this.camera.target[i] += r[i * 4] * dx + r[i * 4 + 1] * dy;
    }

    /** Size of a pixel at the target, in mm. */
    get pixel() { return (2 * this.camera.distance * Math.tan((ANGLE * Math.PI) / 360)) / Math.max(1, this.canvas.clientHeight); }

    zoom(factor, e) {
      this.looks = null;
      const { camera } = this, before = this.pixel, rect = this.canvas.getBoundingClientRect();
      camera.distance = Math.min(this.size * 20, Math.max(this.size / 500, 0.5, camera.distance / factor));
      if (!e) return this.redraw();
      const moved = before - this.pixel;
      this.shift((e.clientX - rect.left - rect.width / 2) * moved, -(e.clientY - rect.top - rect.height / 2) * moved);
      this.redraw();
    }

    listen() {
      const { canvas } = this;
      let last = null;
      canvas.addEventListener("pointerdown", (e) => {
        canvas.setPointerCapture(e.pointerId);
        canvas.focus();
        last = [e.clientX, e.clientY];
        e.preventDefault();
      });
      canvas.addEventListener("pointermove", (e) => {
        if (!last || !e.buttons || !this.camera) return;
        const dx = e.clientX - last[0], dy = e.clientY - last[1];
        last = [e.clientX, e.clientY];
        this.looks = null;
        if (e.buttons & 6 || e.shiftKey) this.shift(-dx * this.pixel, dy * this.pixel);
        else {
          this.camera.turn += (Math.abs(this.camera.pitch % 360) > 90 ? -dx : dx) * 0.4;
          this.camera.pitch = Math.min(180, Math.max(0, this.camera.pitch - dy * 0.4));
        }
        this.redraw();
      });
      canvas.addEventListener("pointerup", () => { last = null; });
      canvas.addEventListener("contextmenu", (e) => e.preventDefault());
      canvas.addEventListener("wheel", (e) => {
        e.preventDefault();
        if (this.camera && e.deltaY) this.zoom(e.deltaY < 0 ? 1.2 : 1 / 1.2, e);
      }, { passive: false });
    }

    redraw() {
      if (this.frame || !this.camera || !this.screen) return;
      this.frame = requestAnimationFrame(() => {
        this.frame = 0;
        if (shown !== this) return;
        const { distance, target: [x, y, z] } = this.camera;
        const view = scene.multiply(scene.translation(0, 0, -distance), scene.multiply(this.turned(), scene.translation(-x, -y, -z)));
        const reach = this.reach + Math.hypot(...this.camera.target.map((v, i) => v - this.centre[i])) + 1;
        const parts = withModels ? this.parts.map((p) => ({ mesh: this.uploaded.get(this.keys.get(p.name)), model: p.model })).filter((p) => p.mesh) : [];
        this.screen.draw([...this.items, ...parts], view, Math.max(distance / 100, distance - reach), distance + reach);
      });
    }

    dispose() {
      cancelAnimationFrame(this.frame);
      this.resize.disconnect();
      this.screen?.dispose();
      this.root.remove();
    }
  }

  // --- opening and closing -------------------------------------------------------

  const buttons = new Set();
  const press = () => { for (const b of buttons) b.setAttribute("aria-pressed", String(Boolean(shown))); };

  function open(camera) {
    if (!source) return;
    shown = new View(source, camera);
    kept = { key: source.key };
    shown.canvas.focus();
    press();
  }

  /** `again` = it opens again at once, so the models are kept. */
  function close(again = false) {
    if (!shown) return;
    shown.dispose();
    shown = kept = null;
    if (!again) meshes.clear();
    post({ type: "models-stop" });
    press();
  }

  const toggle = () => (shown ? close() : open());

  /** Another board is on screen, or the same after a reload: then the view stays open. */
  function attach(app, key, view) {
    const again = kept?.key === key, camera = shown?.camera;
    if (shown) close(again);
    source = app.localName === "kc-board-app" ? { app, key, view } : null;
    if (again) open(camera);
  }

  // --- folders of the models, in the settings panel of a board ---------------------

  const TABLE = `
    table { width: 100%; table-layout: fixed; border-collapse: collapse; margin: 0.3em 0 0.5em; font-size: 0.9em; }
    th, td { padding: 0.25em 0.4em; border: 1px solid var(--line); text-align: left; font-weight: normal; }
    th { background: var(--panel-subtitle-bg); white-space: nowrap; } th + th, td + td { width: 1.8em; padding: 0; text-align: center; }
    td:first-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .absent { opacity: 0.5; }
    button { all: unset; cursor: pointer; } td button { width: 100%; } td button:hover { background: var(--hover); }
    .add { padding: 0.2em 0.6em; border: 1px solid var(--line); border-radius: 2px; background: var(--hover); }`;
  let folders = []; // [{ folder, exists }] of the setting
  let rows = null; // where they are shown

  function showFolders() {
    rows?.replaceChildren(...folders.map(({ folder, exists }) => {
      const remove = el("button", { textContent: "✕", title: "Remove from the list" });
      remove.addEventListener("click", () => post({ type: "remove-models", folder }));
      return el("tr", { className: exists ? "" : "absent" },
        el("td", { textContent: folder, title: exists ? folder : `${folder}\nThere is no such folder` }), el("td", {}, remove));
    }));
  }

  globalThis.KicadPanel.extend("kc-preferences-panel", (content, panel) => {
    if (panel.getRootNode().host?.localName !== "kc-board-app") return;
    const control = document.createElement("kc-ui-control");
    control.style.display = "block";
    const add = el("button", { className: "add", textContent: "Add folder…" });
    add.addEventListener("click", () => post({ type: "choose-models" }));
    rows = el("tbody");
    control.append(el("style", { textContent: TABLE }),
      el("table", { title: "" }, el("thead", {}, el("tr", {}, el("th", { textContent: "3D models", title: "Searched from top to bottom; stored in the settings of Code" }), el("th"))), rows), add);
    content.querySelector("kc-ui-panel-body").append(control);
    showFolders();
  });

  function receive(data) {
    if (data?.type === "model-folders") { folders = data.folders; showFolders(); }
    if (data?.type === "model") shown?.receive(data);
    if (data?.type === "models-changed" && shown?.screen) shown.request();
  }

  /** Keys as in the 3D viewer of KiCad. Returns whether the view is open: then the drawing below gets none. */
  function key(e) {
    if (!shown) return false;
    const act = {
      Escape: () => close(), "Alt+Digit3": () => close(), Home: () => shown.look("tilted"), KeyZ: () => shown.look("top"), "Shift+KeyZ": () => shown.look("bottom"),
      F1: () => shown.camera && shown.zoom(1.3), F2: () => shown.camera && shown.zoom(1 / 1.3),
    }[`${e.ctrlKey ? "Ctrl+" : ""}${e.altKey ? "Alt+" : ""}${e.shiftKey ? "Shift+" : ""}${e.code}`];
    if (act) { e.preventDefault(); e.stopPropagation(); act(); }
    return true;
  }

  // A button of its own in the side bar, which KiCanvas renders again now and then.
  globalThis.KicadPanel.extend("kc-ui-activity-side-bar", (content, bar) => {
    if (bar.getRootNode().host?.localName !== "kc-board-app") return;
    const button = el("button", { textContent: "3D", title: "3D view (Alt+3)" });
    button.style.cssText = "all: unset; box-sizing: border-box; width: 100%; padding: 0.35em 0; text-align: center; font-weight: 700; cursor: pointer; border-radius: 4px;";
    const style = el("style", { textContent: 'button[title^="3D"]:hover, button[title^="3D"][aria-pressed="true"] { background: var(--activity-bar-active-bg) !important; }' });
    button.addEventListener("click", toggle);
    buttons.clear();
    buttons.add(button);
    press();
    content.querySelector(".start").append(style, button);
  });

  globalThis.KicadView3d = { attach, key, receive, toggle, connect: (send) => { post = send; } };
})();
