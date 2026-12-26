"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const s = require("../media/scene3d.js");

const apply = (m, [x, y, z]) => [0, 1, 2].map((i) => Number((m[i] * x + m[4 + i] * y + m[8 + i] * z + m[12 + i]).toFixed(6)) + 0);
const at = (x, y, rotation) => ({ position: { x, y }, rotation });

test("a model stands on its side of the board, turned with the footprint", () => {
  const model = { offset: { xyz: [1, 0, 0.5] } };
  assert.deepEqual(apply(s.modelMatrix({ at: at(10, 20, 0), layer: "F.Cu" }, model, 1.6), [0, 0, 1]), [11, -20, 2.3]);
  assert.deepEqual(apply(s.modelMatrix({ at: at(10, 20, 90), layer: "F.Cu" }, model, 1.6), [0, 0, 0]), [10, -19, 1.3]);
  // On the back it hangs below, mirrored from top to bottom.
  assert.deepEqual(apply(s.modelMatrix({ at: at(10, 20, 0), layer: "B.Cu" }, model, 1.6), [0, 2, 1]), [11, -22, -2.3]);
});

test("a model is scaled, then turned against the sign of the file, then moved", () => {
  const model = { scale: { xyz: [2, 1, 1] }, rotate: { xyz: [0, 0, 90] }, offset: { xyz: [0, 0, 1] } };
  assert.deepEqual(apply(s.modelMatrix({ at: at(0, 0), layer: "F.Cu" }, model, 0), [1, 0, 0]), [0, -2, 1]);
  assert.deepEqual(apply(s.modelMatrix({ at: at(0, 0), layer: "F.Cu" }, { offset: {}, scale: { xyz: [1, NaN, 1] } }, 0), [1, 2, 3]), [1, 2, 3]);
});

test("lines in any order and direction make the outline, open ones do not", () => {
  const found = s.loops([[[0, 0], [10, 0]], [[10, 5], [10, 0.01]], [[0, 5], [0, 0]], [[0, 5], [5, 6], [10, 5]],
    [[2, 2], [3, 2], [3, 3], [2, 2]], [[50, 50], [60, 50]], [[1, 1], [1, 1]]]);
  assert.equal(found.length, 2);
  assert.deepEqual(found.map((l) => l.length), [3, 5]);
  assert.deepEqual(s.boxOf(found[1]), { x: 0, y: 0, w: 10, h: 6 });
});

test("an outline of very many lines at one place does not hang", () => {
  const lines = Array.from({ length: 40000 }, (_, i) => [[0.001 * (i % 40), 0], [i + 1, 7 * i + 9]]);
  const start = Date.now();
  s.loops(lines);
  assert.ok(Date.now() - start < 3000);
});

test("holes, walls and boxes", () => {
  const slot = s.boxOf(s.holeOutline([0, 0], [4, 0], 1));
  assert.deepEqual([slot.x, slot.y, slot.w, slot.h].map((v) => Number(v.toFixed(6))), [-1, -1, 6, 2]);
  const mesh = s.walls([{ points: s.rectangle({ x: 0, y: 0, w: 2, h: 1 }), color: [1, 2, 3] }], 2);
  assert.equal(mesh.indices.length, 4 * 6);
  assert.deepEqual([...mesh.positions.slice(0, 6)].map((v) => v + 0), [0, 0, 1, 2, 0, 1]);
  assert.deepEqual([...mesh.colors.slice(0, 4)], [1, 2, 3, 255]);
  assert.deepEqual([...mesh.normals.slice(0, 3)].map((v) => v + 0), [0, 127, 0]); // y points up
  assert.equal(s.boxOf([]), undefined);
  assert.deepEqual(s.bounds([1, 2, 3, -1, 5, 0]), [[-1, 2, 0], [1, 5, 3]]);
  assert.equal(s.reachOf([[0, 0, 0], [3, 4, 0]], s.identity(), [0, 0, 0]), 5);
});

test("colours of the stackup are names or hex", () => {
  const stackup = { layers: [{ name: "F.Mask", color: "Blue" }, { name: "B.Mask", color: "#102030FF" }, { name: "F.SilkS", color: "constructor" }] };
  assert.deepEqual(s.stackColor(stackup, "F.Mask", "green"), [15, 45, 130]);
  assert.deepEqual(s.stackColor(stackup, "B.Mask", "green"), [16, 32, 48]);
  assert.deepEqual(s.stackColor(stackup, "F.SilkS", "white"), s.stackColor(undefined, "F.SilkS", "white"));
});
