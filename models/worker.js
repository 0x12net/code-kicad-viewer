// Turns STEP files into triangles, in a thread of its own: it takes a while and may never end.
"use strict";
const fs = require("fs");
const path = require("path");
const { parentPort } = require("worker_threads");

const MAX_VERTICES = 6e6;
const GREY = [0.35, 0.35, 0.35];
const FINENESS = { linearUnit: "millimeter", linearDeflectionType: "absolute_value", linearDeflection: 0.05, angularDeflection: 0.5 };

/** OpenCASCADE gives linear light, a screen wants sRGB. */
const toByte = (v) => Math.round(255 * Math.min(1, v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));

/** One mesh out of all bodies: positions in mm, normals as signed bytes, colours as bytes. */
function join(meshes) {
  let points = 0, corners = 0;
  for (const m of meshes) { points += m.attributes.position.array.length / 3; corners += m.index.array.length; }
  if (points > MAX_VERTICES) throw new Error("The model is too detailed");
  const positions = new Float32Array(points * 3), normals = new Int8Array(points * 4), colors = new Uint8Array(points * 4);
  const indices = new Uint32Array(corners);
  let at = 0, corner = 0;
  for (const m of meshes) {
    const { position, normal } = m.attributes, { array: index } = m.index;
    const count = position.array.length / 3;
    positions.set(position.array, at * 3);
    const paint = (v, color) => { for (let k = 0; k < 3; k++) colors[v * 4 + k] = toByte(color[k]); };
    for (let v = 0; v < count; v++) {
      for (let k = 0; k < 3; k++) normals[(at + v) * 4 + k] = Math.round((normal?.array[v * 3 + k] ?? 0) * 127);
      paint(at + v, m.color ?? GREY);
      colors[(at + v) * 4 + 3] = 255;
    }
    // Faces do not share vertices.
    for (const { first, last, color } of m.brep_faces ?? []) {
      if (color) for (let i = first * 3; i < (last + 1) * 3; i++) paint(at + index[i], color);
    }
    for (let i = 0; i < index.length; i++) indices[corner++] = at + index[i];
    at += count;
  }
  return { positions, normals, colors, indices };
}

const library = require("./occt/occt-import-js.js")({
  wasmBinary: fs.readFileSync(path.join(__dirname, "occt", "occt-import-js.wasm")), print() {}, printErr() {},
});

parentPort.on("message", async (bytes) => {
  try {
    const result = (await library).ReadStepFile(bytes, FINENESS);
    if (!result.success || !result.meshes?.length) throw new Error("Not a STEP file with a solid");
    const mesh = join(result.meshes);
    parentPort.postMessage({ mesh }, Object.values(mesh).map((a) => a.buffer));
  } catch (e) {
    parentPort.postMessage({ error: String(e?.message ?? e) });
  }
});
