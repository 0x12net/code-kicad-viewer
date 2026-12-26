"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");

let via; // the painter of vias
globalThis.KicadColors = { hook: (viewer, wrap) => {
  via = { layers_for: () => [":F.Cu:BBViaHoles", ":F.Cu:BBViaHoleWalls"], paint() {} };
  wrap({}, via, "Via");
} };
require("../media/board-view.js");

class Layer {
  constructor(set, name, visible, interactive, color) { Object.assign(this, { name, shown: visible, interactive, color, highlighted: false }); }
  get visible() { return typeof this.shown === "function" ? this.shown() : this.shown; }
}

/** The layer set of KiCanvas, as far as it matters here; the first layer is on top. */
class LayerSet {
  all = [];
  overlay = new Layer(this, ":Overlay", true, false, "white");
  constructor() {
    for (const n of [":Via:Holes", ":Pad:Holes:NetName", ":F.Cu:Zones", "F.Cu", ":B.Cu:Zones", "B.Cu"]) {
      this.add(new Layer(this, n, true, true, `color of ${n}`));
    }
  }
  add(layer) { this.all.push(layer); }
  by_name(name) { return this.all.find((l) => l.name === name); }
  *in_order() { yield* this.all; }
  *in_display_order() { yield* [...this.all].reverse(); yield this.overlay; }
  *copper_layers() { yield* this.all.filter((l) => /^[FB]\.Cu$/.test(l.name)); }
  *via_layers() { yield this.by_name(":Via:Holes"); }
  is_any_layer_highlighted() { return this.all.some((l) => l.highlighted); }
  highlight(name) { for (const l of this.all) l.highlighted = Boolean(name) && (l.name === name || l.name.startsWith(`:${name}:`) || l.name.startsWith(":Pad")); }
}

function board() {
  const viewer = { create_layer_set: () => new LayerSet(), document: { layers: ["F.Cu", "In1.Cu", "B.Cu"].map((n) => ({ canonical_name: n })) } };
  globalThis.KicadBoardView.install({ localName: "kc-board-app", viewer });
  return { viewer, set: viewer.create_layer_set() };
}
const names = (layers) => [...layers].map((l) => l.name);

test("D-01: the copper of a via is on layers of the Vias slider, not of the tracks", () => {
  const { set } = board();
  const used = via.layers_for({ type: "through", layers: ["F.Cu", "B.Cu"] });
  assert.deepEqual(used, [":F.Cu:Vias", ":In1.Cu:Vias", ":B.Cu:Vias", ":Via:Holes", ":Via:HoleWalls", ":Via:NetName"]);
  assert.deepEqual(names(set.via_layers()), [":Via:Holes", ":F.Cu:Vias", ":B.Cu:Vias", ":Via:NetName"]);
  assert.deepEqual(names(set.copper_layers()), ["F.Cu", "B.Cu"]);
});

test("vias are drawn right above the tracks of their layer and found before them", () => {
  const { set } = board();
  assert.deepEqual(names(set.in_display_order()), ["B.Cu", ":B.Cu:Vias", ":B.Cu:Zones",
    "F.Cu", ":F.Cu:Vias", ":F.Cu:Zones", ":Pad:Holes:NetName", ":Via:NetName", ":Via:Holes", ":Overlay"]);
  const order = names(set.in_order());
  assert.equal(order.length, new Set(order).size);
  assert.equal(order.indexOf(":F.Cu:Vias") + 1, order.indexOf("F.Cu"));
});

test("vias follow the visibility, colour and highlight of their layer", () => {
  const { set } = board();
  const front = set.by_name(":F.Cu:Vias"), back = set.by_name(":B.Cu:Vias");
  assert.equal(front.color, "color of F.Cu");
  set.by_name("F.Cu").shown = false;
  assert.deepEqual([front.visible, back.visible], [false, true]);
  set.highlight("B.Cu");
  assert.deepEqual([front.highlighted, back.highlighted, set.by_name(":Via:NetName").highlighted], [false, true, true]);
  set.highlight(null);
  assert.equal(set.by_name(":Via:NetName").highlighted, false);
});

test("a blind via is only on the copper it goes through", () => {
  board();
  assert.deepEqual(via.layers_for({ type: "blind", layers: ["F.Cu", "In1.Cu"] }),
    [":F.Cu:Vias", ":In1.Cu:Vias", ":F.Cu:BBViaHoles", ":F.Cu:BBViaHoleWalls", ":Via:NetName"]);
});

test("any number of layers is drawn from the bottom up within the depth range", () => {
  const { viewer, set } = board();
  const depths = [], opacities = [];
  for (let i = 0; i < 200; i++) set.add(new Layer(set, `User.${i}`, true, false, ""));
  for (const layer of set.in_display_order()) {
    layer.opacity = 0.5;
    layer.graphics = { render: (camera, depth, opacity) => { depths.push(depth); opacities.push(opacity); } };
  }
  set.by_name("User.7").shown = false;
  Object.assign(viewer, { layers: set, renderer: { clear_canvas() {} }, viewport: { camera: { matrix: null } } });
  viewer.on_draw();
  assert.equal(depths.length, [...set.in_display_order()].length - 1);
  assert.ok(depths.every((d, i) => d > (depths[i - 1] ?? 0) && d < 1));
  assert.ok(opacities.every((o) => o === 0.5));
});
