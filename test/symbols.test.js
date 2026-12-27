"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");

const stored = new Map();
globalThis.localStorage = { getItem: (k) => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, v) };
globalThis.MutationObserver = class { constructor(run) { this.run = run; } observe(bar) { bar.changed = this.run; } };
let painter;
globalThis.KicadColors = { hook: (viewer, wrap) => { wrap(painter.document ?? {}, painter, "PinInstance"); wrap({}, {}, "Wire"); } };
const { firstPanel, openPanel, arrange, attach, focus, keepWidth, install, extendProperties } = require("../media/symbols.js");
const { pinType } = require("../media/common.js");
const c = require("../media/convert.js");

class Vec {
  constructor(x, y) { this.set(x, y); }
  set(x, y) { this.x = x; this.y = y; }
  copy() { return new Vec(this.x, this.y); }
}

test("a pin shows name, number and type in their colours, the type pointing away", () => {
  const drawn = [];
  const theme = { pin: "red", pin_name: "teal", pin_number: "light red", private_note: "blue" };
  // Like KiCanvas: what is hidden is not drawn, the rest in the colour set before.
  painter = { theme, draw_name_and_number(gfx, { pin, def, orientation }) {
    const { pin_names, pin_numbers } = pin.parent.lib_symbol;
    if (!pin_names.hide && def.name.text) drawn.push([pin.alternate ?? def.name.text, gfx.state.stroke, orientation]);
    if (!pin_numbers.hide && def.number.text) drawn.push([def.number.text, gfx.state.stroke, orientation]);
  } };
  assert.equal(install({ viewer: {} }), true);
  const effects = { font: { size: new Vec(1.27, 1.27) } };
  const pin = (lib_symbol, alternate) => ({
    pin: { alternate, parent: { lib_symbol } }, position: new Vec(0, 0), orientation: "right",
    def: { type: "open_collector", length: 2.54, name: { text: "PG", effects }, number: { text: "10", effects } },
  });
  const gfx = { state: {}, arc: () => drawn.push(["circle", gfx.state.stroke]) };
  painter.draw_name_and_number(gfx, pin({ pin_names: { offset: 0.5 }, pin_numbers: {} }));
  assert.deepEqual(drawn, [["circle", "red"], ["PG", "teal", "right"], ["10", "light red", "right"], ["Open collector", "blue", "left"]]);
  drawn.length = 0;
  painter.draw_name_and_number(gfx, pin({ pin_names: { hide: true }, pin_numbers: { hide: true } }, "SCL"));
  assert.deepEqual(drawn.map(([text]) => text), ["circle", "Open collector"]);
  drawn.length = 0;
  painter.draw_name_and_number(gfx, pin({ pin_names: {}, pin_numbers: {} }, "SCL"));
  assert.deepEqual(drawn.map(([text]) => text), ["circle", "SCL", "10", "Open collector"]);
});

test("hidden pins are drawn in the hidden colour, but not on top of another pin", () => {
  const drawn = [], theme = { pin: "red", pin_name: "teal", hidden: "grey" }, document = { theme };
  painter = { document, draw_name_and_number() {}, paint(layer, { number, definition }) {
    if (!definition.hide) drawn.push([number, document.theme.pin, document.theme.pin_name]);
  } };
  install({ viewer: {} });
  const pin = (number, x, rotation, hide) => ({ number, definition: { hide, at: { position: new Vec(x, 0), rotation } } });
  const unit_pins = [pin("1", 0, 0, true), pin("2", 0, 0, false), pin("3", 5, 0, true), pin("4", 5, 0, true), pin("5", 5, 90, true),
    pin("6", 9, 45, true), { number: "7", definition: { hide: true } }]; // the last two cannot be drawn
  for (const p of unit_pins) painter.paint({}, Object.assign(p, { parent: { unit_pins } }));
  assert.deepEqual(drawn, [["2", "red", "teal"], ["3", "grey", "grey"], ["5", "grey", "grey"]]);
  assert.equal(document.theme, theme);
  assert.deepEqual(unit_pins.map((p) => p.definition.hide), [true, false, true, true, true, true, true]);
});

test("an unknown type is shown as it is", () => {
  assert.deepEqual(["power_in", "constructor", "x"].map(pinType), ["Power input", "constructor", "x"]);
});

test("the view has room for the types of all pins, also of hidden ones", () => {
  const view = (pin) => c.wrapSymbol(c.indexSymbols(`(kicad_symbol_lib (symbol "A" (symbol "A_1_1"
    (rectangle (start 0 5) (end 10 -5)) ${pin})))`), "A").view;
  const pin = (type, hide = "") => `(pin ${type} line ${hide} (at -5 0 0) (length 5) (name "A") (number "1"))`;
  assert.deepEqual(view(pin("bidirectional", "(hide yes)")), view(pin("bidirectional")));
  assert.ok(view(pin("input")).w < view(pin("bidirectional")).w);
});

/** A side bar as KiCanvas makes it. */
function app(activity = "symbols") {
  const slot = { children: [], replaceChildren(...all) { this.children = all; } };
  const bar = { activity, style: {}, querySelector: () => slot };
  return { slot, bar, shadowRoot: { querySelector: () => bar }, change_activity(name) { bar.activity = name; } };
}

test("properties are open at first, then the panel of the symbol before", () => {
  stored.clear();
  const first = app(), second = app(), third = app();
  arrange(first);
  assert.equal(first.bar.activity, "properties");
  assert.equal(first.bar.style.width, "max(25%, 240px)");
  first.change_activity("symbols");
  stored.set("kicadViewer:symbolWidth", "40%");
  arrange(second, first);
  assert.deepEqual([second.bar.activity, second.bar.style.width], ["symbols", "40%"]);
  second.change_activity(null);
  arrange(third, second);
  assert.deepEqual([third.bar.activity, third.bar.style.width], [null, undefined]); // stays collapsed
});

test("a library of several symbols opens with the list, unless another panel was chosen", () => {
  assert.deepEqual([firstPanel(1, false), firstPanel(2, false), firstPanel(1, true)], ["properties", "symbols", "symbols"]);
  const before = app("properties"), next = app();
  arrange(next, before, firstPanel(2, false));
  assert.equal(next.bar.activity, "properties");
});

test("a footprint opens its properties too, and keeps the panel after a save", () => {
  const first = app("layers"), saved = app("layers");
  openPanel(first);
  assert.equal(first.bar.activity, "properties");
  first.change_activity("objects");
  openPanel(saved, first);
  assert.equal(saved.bar.activity, "objects");
});

test("the list keeps its place and focus in the next symbol", () => {
  const list = { scrollTop: 50, focus() { this.focused = true; } }, search = { focus() { this.focused = true; } };
  const side = { hidden: true, getRootNode: () => ({ activeElement: list }), contains: (e) => e === list,
    querySelector: (id) => ({ "#list": list, "#search": search })[id] };
  const a = app("properties");
  a.slot.replaceChildren = function (...all) { this.children = all; list.scrollTop = 0; }; // as a browser does
  attach(a, side);
  assert.deepEqual([a.slot.children[0] === side, side.hidden, list.scrollTop, list.focused], [true, false, 50, true]);
  assert.equal(focus(app()), false);
  assert.equal(focus(a), true);
  assert.deepEqual([a.bar.activity, search.focused], ["symbols", true]);
});

test("the list shows the selected symbol when it is opened, and only a drag stores the width", () => {
  stored.clear();
  let revealed = 0;
  const row = { scrollIntoView() { revealed++; } };
  const side = { getRootNode: () => ({}), contains: () => false, querySelector: (q) => (q.startsWith("[") ? row : {}) };
  const a = app();
  arrange(a);
  attach(a, side);
  assert.equal(revealed, 1); // the list may be open already
  revealed = 0;
  a.bar.changed();
  assert.equal(revealed, 0); // the properties are open
  a.change_activity("symbols");
  a.bar.changed();
  assert.equal(revealed, 1);
  a.bar.style.width = "50%";
  keepWidth();
  assert.equal(stored.get("kicadViewer:symbolWidth"), "50%");
  stored.set("kicadViewer:symbolWidth", "30%"); // by another tab
  keepWidth();
  assert.equal(stored.get("kicadViewer:symbolWidth"), "30%");
  const b = app();
  arrange(b, undefined, "symbols");
  assert.equal(b.bar.activity, "symbols");
});

test("the pin table gets the electrical types", () => {
  const rows = [["1", " VHV "], ["2", "<b>"]].map(([name, textContent]) => ({
    textContent, getAttribute: () => name, remove() { rows.shift(); } }));
  const cells = [];
  globalThis.document = { createElement: (tag) => ({ tag, style: {}, append: (e) => cells.push(e.textContent) }) };
  let table;
  const label = { get nextElementSibling() { return rows[0]; }, after: (e) => { table = e; } };
  const content = { querySelectorAll: () => [label] };
  const unit_pins = [["2", "passive"], ["1", "power_in"]].map(([number, type]) => ({ number, definition: { type, hide: number === "2" } }));
  extendProperties(content, {}); // nothing selected
  extendProperties(content, { selected_item: { pins: [] } }); // a sheet
  assert.equal(table, undefined);
  extendProperties(content, { selected_item: { unit_pins } });
  assert.equal(table.tag, "div");
  assert.deepEqual(cells, ["1", "VHV", "Power input", "2", "<b>", "Passive (hidden)"]);
});
