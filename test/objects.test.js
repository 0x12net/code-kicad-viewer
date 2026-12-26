"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");

const stored = new Map();
globalThis.localStorage = { getItem: (k) => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, v) };
// What media/colors.js does: let `wrap` change the painters of the viewer.
let painters = {};
globalThis.KicadColors = { hook: (viewer, wrap) => { for (const name in painters) wrap({}, painters[name], name); } };
const { install, attach, opacity, fieldOf, extendPanel, extendProperties, onStorage } = require("../media/objects.js");

/** A viewer that, like KiCanvas, makes new opaque layers whenever it paints. */
function board() {
  const names = { copper_layers: "F.Cu", via_layers: ":Via:Holes", pad_layers: ":Pads:Front",
    pad_hole_layers: ":Pad:Holes", zone_layers: ":F.Cu:Zones", grid_layers: ":Grid" };
  const viewer = {
    paint() {
      const all = [...Object.values(names), ":DrawingSheet"].map((name) => ({ name, opacity: 1 }));
      this.layers = { by_name: (name) => all.find((l) => l.name === name) };
      for (const [list, name] of Object.entries(names)) this.layers[list] = () => [this.layers.by_name(name)];
    },
  };
  return { localName: "kc-board-app", viewer };
}

test("zones, grid and page start half transparent, the rest opaque", () => {
  stored.clear();
  const all = Object.fromEntries(["tracks", "vias", "pads", "holes", "zones", "grid", "page"].map((n) => [n, opacity(n)]));
  assert.deepEqual(all, { tracks: 1, vias: 1, pads: 1, holes: 1, zones: 0.5, grid: 0.5, page: 0.5 });
});

test("a stored opacity is used, zero included; a broken one is not", () => {
  stored.clear();
  for (const [text, value] of [["0", 0], ["0.25", 0.25], ["1", 1], ["", 0.5], ["x", 0.5], ["7", 0.5], ["-1", 0.5]]) {
    stored.set("kicadViewer:opacity:zones", text);
    assert.equal(opacity("zones"), value, JSON.stringify(text));
  }
});

test("opacities outlive painting again", () => {
  stored.clear();
  stored.set("kicadViewer:opacity:tracks", "0.3");
  const app = board();
  assert.equal(install(app), true);
  for (let i = 0; i < 2; i++) {
    app.viewer.paint();
    const of = (name) => app.viewer.layers.by_name(name).opacity;
    assert.deepEqual(["F.Cu", ":Via:Holes", ":F.Cu:Zones", ":Grid", ":DrawingSheet"].map(of), [0.3, 1, 0.5, 0.5, 0.5]);
  }
});

test("a schematic is left alone", () => {
  assert.equal(install({ localName: "kc-schematic-app", viewer: {} }), false);
});

/** A footprint with its fields and the texts that stand for them, as KiCanvas keeps them. */
function footprint() {
  const parent = { properties: {} };
  for (const name of ["Reference", "Value", "Datasheet"]) parent.properties[name] = { parent, value: name };
  parent.properties.Note = { parent, value: "${VALUE}" };
  const text = (type, value) => ({ parent, type, text: value });
  return { ...parent.properties, texts: {
    reference: text("user", "${REFERENCE}"), value: text("user", "${VALUE}"), other: text("user", "K ${VALUE}"),
    oldReference: text("reference", "R1"), oldValue: text("value", "10k"),
  } };
}

test("texts of a footprint follow the switch of KiCad", () => {
  const { Reference, Value, Datasheet, Note, texts } = footprint();
  const labels = [Reference, Value, Datasheet, Note, ...Object.values(texts)].map((item) => fieldOf(item)?.label);
  assert.deepEqual(labels, ["References", "Values", undefined, "Values", "References", "Values", undefined, "References", "Values"]);
});

test("a switched off field is not painted, the others are", () => {
  stored.clear();
  const painted = [];
  const paint = (layer, item) => painted.push(item);
  painters = { SymbolProperty: { paint }, FpText: { paint } };
  install(board());
  const { Reference, Value, texts } = footprint();
  const run = () => {
    painted.length = 0;
    for (const item of [Reference, Value]) painters.SymbolProperty.paint({}, item);
    for (const item of [texts.value, texts.other]) painters.FpText.paint({}, item);
    return [...painted];
  };
  assert.deepEqual(run(), [Reference, Value, texts.value, texts.other]);
  stored.set("kicadViewer:values", "false");
  assert.deepEqual(run(), [Reference, texts.other]);
  stored.set("kicadViewer:values", "true");
  stored.set("kicadViewer:references", "false");
  assert.deepEqual(run(), [Value, texts.value, texts.other]);
});

test("the panel shows the stored choices and stores new ones", () => {
  stored.clear();
  stored.set("kicadViewer:opacity:tracks", "0.3");
  stored.set("kicadViewer:values", "false");
  const range = { name: "tracks", setAttribute(k, v) { this[k] = v; }, addEventListener(type, fn) { this[type] = fn; } };
  const boxes = {};
  let painted = 0;
  globalThis.KicadPanel = { checkbox: (key, label, checked, change) => (boxes[label] = { checked, change }) };
  extendPanel({ querySelectorAll: () => [range], querySelector: () => ({ append() {} }) },
    { viewer: { paint() { painted++; }, draw() {} } });
  assert.equal(range.value, "0.3");
  range.valueAsNumber = 0;
  range["kc-ui-range:input"]();
  assert.equal(opacity("tracks"), 0);
  assert.deepEqual([boxes.Values.checked, boxes.References.checked], [false, true]);
  boxes.Values.change(true);
  assert.equal(stored.get("kicadViewer:values"), "true");
  assert.equal(painted, 1);
});

test("the properties of a footprint list its 3D models", () => {
  globalThis.document = { createElement: () => ({ style: {}, setAttribute(k, v) { this[k] = v; } }) };
  const show = (selected_item) => {
    let added = [];
    extendProperties({ querySelector: () => ({ before: (...nodes) => { added = nodes; } }) }, { selected_item });
    return added.map((n) => n.name ?? n.textContent);
  };
  assert.deepEqual(show({ pads: [], models: [{ filename: "${A}/<b>.step" }, { filename: "c.wrl", hide: true }] }),
    ["3D model", "${A}/<b>.step", "c.wrl (hidden)"]);
  assert.deepEqual(show({ pads: [] }), ["3D model", "none"]);
  assert.deepEqual(show(undefined), []);
});

test("a change in another tab applies here", () => {
  stored.clear();
  const app = { ...board(), shadowRoot: { querySelector: () => null } };
  let painted = 0, drawn = 0;
  const { paint } = app.viewer;
  app.viewer.paint = function () { painted++; paint.call(this); };
  app.viewer.draw = () => { drawn++; };
  install(app);
  app.viewer.paint();
  attach(app);
  stored.set("kicadViewer:opacity:tracks", "0.4");
  onStorage({ key: "kicadViewer:opacity:tracks" });
  assert.equal(app.viewer.layers.by_name("F.Cu").opacity, 0.4);
  assert.deepEqual([painted, drawn], [1, 1]);
  onStorage({ key: "kicadViewer:values" });
  assert.deepEqual([painted, drawn], [2, 2]);
  onStorage({ key: "kc:prefs:theme" });
  assert.deepEqual([painted, drawn], [2, 2]);
});
