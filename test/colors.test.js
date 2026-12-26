"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");

globalThis.KicadNets = require("../media/nets.js");
globalThis.KicadClasses = { changed() {} };
require("../media/colors.js");

test("tracks, zones and vias of a board take the colour of their net class", () => {
  class Color { constructor(r, g, b, a) { Object.assign(this, { r, g, b, a }); } }
  const painted = [];
  class Via {}
  const painter = { classes: [Via], paint: (layer) => painted.push(layer.color) };
  const viewer = { create_painter: () => ({ painters: new Map([[Via, painter]]) }), document: { get_netname_by_number: () => "SDA" } };
  const project = { net_color_mode: 2, net_settings: {
    classes: [{ name: "Default", priority: 2147483647 }, { name: "I2C", priority: 0, pcb_color: "rgb(0, 0, 255)" }],
    netclass_patterns: [{ netclass: "I2C", pattern: "SDA" }],
  } };
  assert.equal(globalThis.KicadColors.install({ localName: "kc-board-app", viewer }, project, [], false), true);
  viewer.create_painter();
  const own = new Color(1, 0, 0, 1);
  for (const name of ["F.Cu", ":F.Cu:Zones", ":F.Cu:Vias", ":Via:Holes"]) {
    const layer = { name, color: own };
    painter.paint(layer, { net: 1 });
    assert.equal(layer.color, own); // put back
  }
  assert.deepEqual(painted.map((c) => c.b), [1, 1, 1, 0]);
});

test("the reason why nets cannot be traced is kept for the panel", () => {
  const { error } = console;
  console.error = () => {};
  try {
    const project = { root: "missing.kicad_sch", net_settings: { classes: [{ name: "Default", schematic_color: "rgb(0, 0, 255)" }] } };
    const files = [{ name: "a.kicad_sch", text: '(kicad_sch (uuid "a"))' }];
    assert.equal(globalThis.KicadColors.install({ localName: "kc-schematic-app", viewer: {} }, project, files, false), false);
  } finally { console.error = error; }
  assert.throws(() => globalThis.KicadColors.trace(), /"missing.kicad_sch" not found/);
});
