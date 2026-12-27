"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { install } = require("../media/origin.js");

class Vec { constructor(x, y) { this.x = x; this.y = y; } }

test("the origin is marked after everything else, in the same size at any zoom", () => {
  const log = [], kept = [];
  const layer = { render: () => log.push("mark"), dispose: () => log.push("dispose") };
  const camera = { zoom: 2, center: new Vec(0, 0) };
  let lines = [];
  const viewer = {
    layers: {}, theme: { grid_axes: "blue" }, viewport: { camera }, on_draw() { log.push("drawing"); },
    renderer: { start_layer() {}, end_layer: () => { kept.push(layer); return layer; }, remove_layer: () => kept.pop(), line: (points, width, color) => lines.push({ points, width, color }) },
  };
  install({ viewer }, [{ x: 10, y: 20 }, { x: 50, y: 20 }]);
  viewer.on_draw();
  assert.deepEqual(log, ["drawing", "mark", "dispose"]);
  assert.equal(kept.length, 0); // or every picture would leave a layer behind
  assert.equal(lines.length, 4);
  const [{ points: [a, b], width, color }] = lines;
  assert.deepEqual([(a.x + b.x) / 2, a.y, color], [10, 20, "blue"]);
  const size = (b.x - a.x) * camera.zoom, thickness = width * camera.zoom;
  camera.zoom = 40;
  lines = [];
  viewer.on_draw();
  assert.ok(Math.abs((lines[0].points[1].x - lines[0].points[0].x) * 40 - size) < 1e-9);
  assert.ok(Math.abs(lines[0].width * 40 - thickness) < 1e-9);
});
