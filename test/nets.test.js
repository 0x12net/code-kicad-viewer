"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { NetClasses, busMembers, connect } = require("../media/nets.js");

const NONE = "rgba(0, 0, 0, 0.000)";
const settings = {
  classes: [
    { name: "Default", priority: 2147483647, schematic_color: NONE, pcb_color: NONE },
    { name: "I2C", priority: 1, schematic_color: "rgb(255, 0, 0)", pcb_color: NONE },
    { name: "Bus", priority: 0, schematic_color: NONE, pcb_color: "rgb(0, 0, 255)" },
  ],
  netclass_patterns: [{ netclass: "I2C", pattern: "/I2C*" }, { netclass: "Bus", pattern: "/(I2C|SPI)_.*" }],
};

test("colours come from the most important class that has one", () => {
  const c = new NetClasses(settings);
  assert.deepEqual(c.of("/I2C_SDA"), ["Bus", "I2C"]);
  assert.deepEqual(c.schematicColor("/I2C_SDA"), [1, 0, 0, 1]);
  assert.deepEqual(c.boardColor("/I2C_SDA"), [0, 0, 1, 1]);
  assert.equal(c.schematicColor("/sub/I2C_SDA"), null); // patterns match the whole name
  assert.equal(c.schematicColor("GND"), null);
  assert.equal(new NetClasses(null).hasColors, false);
});

test("bus names expand to their members", () => {
  assert.deepEqual(busMembers("/D[1..0]"), ["/D0", "/D1"]);
  assert.deepEqual(busMembers("/a/USB{DP, DM}"), ["/a/USB.DP", "/a/USB.DM"]);
  assert.deepEqual(busMembers("X{ALL}", new Map([["ALL", ["A[0..1]", "B"]]])), ["X.A0", "X.A1", "X.B"]);
  assert.equal(busMembers("~{RST}"), null);
  assert.equal(busMembers("A{slash}B"), null);
  assert.deepEqual(busMembers("~{A}{slash}_{B}{X Y}"), ["~{A}{slash}_{B}.X", "~{A}{slash}_{B}.Y"]);
  assert.equal(busMembers("D[0..4096]").length, 4097);
  assert.equal(busMembers("D[0..4097]"), null);
});

test("D-04: aliases that name each other are not followed without end", () => {
  const twice = new Map(Array.from({ length: 60 }, (_, i) => [`a${i}`, [`{a${i + 1} a${i + 1}}`]]));
  assert.equal(busMembers("{a0}", twice), null);
  assert.equal(busMembers("{a50}", twice).length, 1024);
  assert.equal(busMembers("{a}", new Map([["a", ["{a}"]]])), null);
  const empty = new Map(Array.from({ length: 15 }, (_, i) => [`a${i}`, i < 14 ? [`{${`a${i + 1} `.repeat(8)}}`] : []]));
  assert.equal(busMembers("{a0}", empty), null);
  const label = '(label "{a0}" (at 0 0 0) (uuid "l"))';
  const file = `(kicad_sch (uuid "R") ${[...twice].map(([a, m]) => `(bus_alias "${a}" (members "${m}"))`).join(" ")} ${label})`;
  assert.equal(connect(new Map([["a.kicad_sch", file]]), "a.kicad_sch").items.get("/R l").net, "/{a0}");
});

test("broken net class patterns are left out", () => {
  const netclass_patterns = [undefined, null, 5, "a)|(?:b", "/A"].map((pattern) => ({ netclass: "I2C", pattern }));
  const c = new NetClasses({ ...settings, netclass_patterns });
  assert.deepEqual(["/A", "a", "b"].map((n) => c.of(n)), [["I2C"], [], []]);
});

test("D-04: the classes of a bus with several ranges do not multiply", () => {
  const c = new NetClasses({ classes: [{ name: "X" }], netclass_patterns: [{ netclass: "X", pattern: "[^\\[]*" }] });
  assert.deepEqual(c.of("A[0..3]"), ["X"]);
  assert.deepEqual(c.of("A[0..4000][0..4000][0..4000]"), []);
});

test("D-05: a long name with escaped slashes is read at once", () => {
  assert.equal(busMembers(`${"~{slash}".repeat(60)}{`), null);
});

const wire = (id, x1, y1, x2, y2) => `(wire (pts (xy ${x1} ${y1}) (xy ${x2} ${y2})) (stroke (width 0) (type default)) (uuid "${id}"))`;
const label = (kind, text, x, y, id) => `(${kind} "${text}" (at ${x} ${y} 0) (uuid "${id}"))`;
const root = `(kicad_sch (uuid "R")
  ${wire("w1", 0, 0, 10, 0)} ${wire("w2", 5, -5, 5, 5)} ${wire("w3", 8, -5, 8, 5)} ${wire("w4", 0, 20, 10, 20)}
  (junction (at 5 0) (uuid "j1")) ${label("label", "I2C_SDA", 2, 0, "l1")}
  (sheet (at 10 0) (size 5 5) (uuid "S") (property "Sheetname" "sub") (property "Sheetfile" "sub.kicad_sch")
    (pin "SDA" input (at 10 0 180) (uuid "p1")) (pin "X" output (at 10 20 180) (uuid "p2"))))`;
const sub = `(kicad_sch (uuid "U") ${wire("s1", 0, 0, 10, 0)} ${wire("s2", 0, 9, 10, 9)}
  ${label("hierarchical_label", "SDA", 0, 0, "h1")} ${label("hierarchical_label", "X", 0, 9, "h2")} ${label("global_label", "VCC", 10, 9, "g1")}
  (netclass_flag "" (at 5 9 0) (uuid "f1") (property "Netclass" "I2C")))`;

test("nets follow junctions, labels and sheets", () => {
  const classes = new NetClasses(settings);
  const { items, netAt } = connect(new Map([["a.kicad_sch", root], ["sub.kicad_sch", sub]]), "a.kicad_sch", { classes });
  const net = (id) => items.get(id).net;
  assert.equal(net("/R w1"), "/I2C_SDA");
  assert.equal(net("/R w2"), "/I2C_SDA"); // joined by the junction
  assert.equal(netAt("/R", { x: 5.2, y: 3 }, 0.5), "/I2C_SDA");
  assert.equal(netAt("/R", { x: 5.2, y: 3 }, 0.1), undefined);
  assert.equal(netAt("/R/S", { x: 3, y: 9 }, 0.5), "VCC");
  assert.equal(net("/R w3"), ""); // only crosses
  assert.equal(net("/R/S s1"), "/I2C_SDA"); // named by the sheet above
  assert.equal(net("/R w4"), "VCC"); // named by the global label below
  assert.deepEqual(classes.of("VCC"), ["I2C"]); // class directive
});

test("a sheet that includes itself or is missing does not hang", () => {
  const loop = root.replace("sub.kicad_sch", "a.kicad_sch");
  assert.equal(connect(new Map([["a.kicad_sch", loop]]), "a.kicad_sch").sheets.length, 1);
  assert.equal(connect(new Map([["a.kicad_sch", root]]), "a.kicad_sch").sheets.length, 1);
});
