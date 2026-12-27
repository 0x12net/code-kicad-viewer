// A symbol library: its list in the side bar, and pins drawn as in the symbol editor of KiCad.
"use strict";
(() => {
  const { pinType, pinTypeSize, PIN_TYPE_GAP } = typeof module !== "undefined" ? require("./common.js") : globalThis.KicadCommon;
  const WIDTH_KEY = "kicadViewer:symbolWidth";
  const DEFAULT_WIDTH = "max(25%, 240px)";
  const PIN_RADIUS = 0.381, CIRCLE_WIDTH = 0.05; // mm

  // --- side bar ------------------------------------------------------------

  // The list moves into the shadow root of KiCanvas, out of reach of viewer.css.
  const STYLE = `
    #side { display: flex; flex-direction: column; height: 100%; font: 13px var(--vscode-font-family); color: var(--vscode-sideBar-foreground, var(--vscode-foreground)); background: var(--vscode-sideBar-background); }
    #side[hidden] { display: none; }
    #search { all: revert; box-sizing: border-box; flex: none; margin: 8px; padding: 4px 6px; font: inherit; color: var(--vscode-input-foreground); background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border, transparent); }
    #search:focus { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
    #list { flex: 1; min-height: 0; overflow: auto; outline: none; }
    #list div { padding: 3px 10px; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    #list div:hover { background: var(--vscode-list-hoverBackground); }
    #list div[aria-selected="true"] { color: var(--vscode-list-activeSelectionForeground); background: var(--vscode-list-activeSelectionBackground); }`;

  let shown = null; // { app, side } of the library on screen
  const applied = new WeakMap(); // side bar -> width it was given here

  const barOf = (app) => app.shadowRoot.querySelector("kc-ui-activity-side-bar");

  function applyWidth(bar) {
    if (!bar.activity) return; // collapsed: KiCanvas sets its own width
    Object.assign(bar.style, { width: localStorage.getItem(WIDTH_KEY) ?? DEFAULT_WIDTH, minWidth: "200px", maxWidth: "85%" });
    applied.set(bar, bar.style.width);
  }

  const reveal = (side) => side.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });

  /** Another panel was opened. The list cannot scroll while it is closed, so it does now. */
  function onOpen(app, bar) {
    applyWidth(bar);
    if (shown?.app !== app || bar.activity !== "symbols") return;
    reveal(shown.side);
  }

  /** What a library opens with: the list when there is something to choose from, or when it is `inUse` already. */
  const firstPanel = (count, inUse) => (inUse || count > 1 ? "symbols" : "properties");

  /** Open the panel that was open in the view before, or else `first`. Has to come before the view is framed. */
  function openPanel(app, before, first = "properties") {
    const old = before && barOf(before);
    app.change_activity(old ? old.activity : first);
  }

  /** The same for a symbol, whose side bar also has a width of its own. */
  function arrange(app, before, first) {
    const bar = barOf(app);
    if (!bar) return;
    new MutationObserver(() => onOpen(app, bar)).observe(bar, { subtree: true, attributes: true, attributeFilter: ["active"] });
    openPanel(app, before, first);
    applyWidth(bar);
  }

  /** Move the list into the side bar of the symbol now on screen. `focused` is what had the focus in it. */
  function attach(app, side, focused = side.getRootNode().activeElement) {
    shown = null;
    const activity = barOf(app)?.querySelector('kc-ui-activity[name="Symbols"]');
    if (!activity) return;
    const list = side.querySelector("#list"), { scrollTop } = list;
    activity.replaceChildren(side);
    side.hidden = false;
    list.scrollTop = scrollTop;
    reveal(side);
    if (side.contains(focused)) focused.focus({ preventScroll: true });
    shown = { app, side };
  }

  /** Put the cursor into the search; false when no library is shown. */
  function focus(app) {
    if (shown?.app !== app) return false;
    app.change_activity("symbols");
    shown.side.querySelector("#search").focus();
    return true;
  }

  /** The mouse was released: remember the width if it was dragged. */
  function keepWidth() {
    const bar = shown && barOf(shown.app);
    if (!bar?.activity || !bar.style.width.endsWith("%") || bar.style.width === applied.get(bar)) return;
    localStorage.setItem(WIDTH_KEY, bar.style.width);
    applyWidth(bar);
  }

  // --- pins ----------------------------------------------------------------

  /** The electrical type next to the free end of a pin: drawn like the name of a pin that points the other way. */
  function drawType(painter, draw, gfx, { def, position, orientation }) {
    const { font } = def.name.effects;
    const size = position.copy(), height = pinTypeSize(font.size.y);
    size.set(height, height);
    const effects = { justify: {}, font: { size, thickness: height / 8, color: font.color } };
    const away = { left: "right", right: "left", up: "down", down: "up" }[orientation];
    draw.call(painter, gfx, {
      pin: { parent: { lib_symbol: { pin_names: { offset: PIN_TYPE_GAP }, pin_numbers: { hide: true } } } },
      def: { name: { text: pinType(def.type), effects }, number: { text: "", effects }, length: 0 },
      position, orientation: away,
    });
  }

  /** KiCanvas fails on other pins. A hidden one must not keep the symbol from opening. */
  const canDraw = ({ definition: { at } }) => Boolean(at?.position) && [0, 90, 180, 270].includes(at.rotation);

  /**
   * Hidden pins that are not drawn: broken ones, and those that lie on another pin. These are often
   * a stack of the same net, whose texts would cover each other.
   */
  function skippedPins(pins) {
    const skipped = new Set(), taken = new Set();
    const placeOf = ({ definition: { at } }) => `${at?.position?.x} ${at?.position?.y} ${at?.rotation}`;
    for (const pin of pins) if (!pin.definition.hide) taken.add(placeOf(pin));
    for (const pin of pins) {
      if (!pin.definition.hide) continue;
      const place = placeOf(pin);
      if (taken.has(place) || !canDraw(pin)) skipped.add(pin);
      taken.add(place);
    }
    return skipped;
  }

  /** Draw hidden pins too, in the colour the theme has for hidden items. */
  function showHidden(document, painter) {
    const { paint } = painter;
    const skipped = new WeakMap(); // symbol -> its skipped pins
    painter.paint = function (layer, pin, ...rest) {
      const { definition: def, parent } = pin;
      if (!def.hide) return paint.call(this, layer, pin, ...rest);
      if (!skipped.has(parent)) skipped.set(parent, skippedPins(parent.unit_pins));
      if (skipped.get(parent).has(pin)) return;
      const { theme } = document;
      const colors = ["pin", "pin_name", "pin_number", "private_note"].map((key) => [key, { value: theme.hidden }]);
      document.theme = Object.create(theme, Object.fromEntries(colors));
      def.hide = false;
      try { paint.call(this, layer, pin, ...rest); } finally {
        def.hide = true;
        document.theme = theme;
      }
    };
  }

  /** Pins as in the symbol editor. Returns whether the viewer has to be painted again. */
  function install(app) {
    globalThis.KicadColors.hook(app.viewer, (document, painter, name) => {
      if (name !== "PinInstance") return;
      showHidden(document, painter);
      const draw = painter.draw_name_and_number;
      // KiCanvas draws name and number in the colour of the pin.
      painter.draw_name_and_number = function (gfx, pin) {
        const { theme } = this, { pin_names, pin_numbers } = pin.pin.parent.lib_symbol;
        const only = (part) => ({ ...pin, pin: { alternate: pin.pin.alternate, parent: { lib_symbol: { pin_names, pin_numbers, ...part } } } });
        gfx.state.stroke = theme.pin;
        gfx.arc(pin.position, PIN_RADIUS, undefined, undefined, CIRCLE_WIDTH);
        gfx.state.stroke = theme.pin_name;
        draw.call(this, gfx, only({ pin_numbers: { hide: true } }));
        gfx.state.stroke = theme.pin_number;
        draw.call(this, gfx, only({ pin_names: { hide: true, offset: pin_names.offset } }));
        gfx.state.stroke = theme.private_note ?? theme.note;
        drawType(this, draw, gfx, pin);
      };
    });
    return true;
  }

  // --- properties ----------------------------------------------------------

  /** Add the electrical type to the pins listed in the properties. */
  function extendProperties(content, { selected_item: item }) {
    if (!item?.unit_pins) return;
    const label = [...content.querySelectorAll('kc-ui-property-list-item.label[name="Pins"]')].at(-1);
    if (!label) return;
    const definitions = new Map(item.unit_pins.map((p) => [p.number, p.definition]));
    const table = document.createElement("div");
    table.style.cssText = "grid-column: 1 / -1; display: grid; grid-template-columns: auto minmax(4ch, 1fr) minmax(0, auto); gap: 1px;";
    for (let row; (row = label.nextElementSibling); row.remove()) {
      const number = row.getAttribute("name"), def = definitions.get(number);
      const type = pinType(def?.type ?? "");
      for (const text of [number, row.textContent.trim(), def?.hide ? `${type} (hidden)` : type]) {
        const cell = document.createElement("span");
        cell.textContent = cell.title = text;
        cell.style.cssText = "padding: 0.2em; background: var(--bg); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; user-select: all;";
        table.append(cell);
      }
    }
    label.after(table);
  }

  const api = { firstPanel, openPanel, arrange, attach, focus, keepWidth, install, extendProperties };
  if (typeof module !== "undefined") module.exports = api;
  else {
    globalThis.KicadSymbols = api;
    const style = document.createElement("style");
    style.textContent = STYLE;
    document.getElementById("side").prepend(style);
    window.addEventListener("mouseup", keepWidth);
    globalThis.KicadPanel.extend("kc-schematic-properties-panel", extendProperties);
  }
})();
