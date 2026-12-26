// The coordinates, zoom and flip buttons of a KiCanvas viewer, and their switches in its settings.
"use strict";
(() => {
  const SWITCHES = [
    { key: "kicadViewer:coordinates", label: "Show coordinates", initial: false, css: "--coordinates", shown: "inline-block" },
    { key: "kicadViewer:zoomButtons", label: "Show zoom buttons", initial: false, css: "--zoom-buttons", shown: "inline-flex" },
    { key: "kicadViewer:flipButton", label: "Show flip view button", initial: false, css: "--flip-button", shown: "inline-flex" },
  ];
  const isOn = (s) => (localStorage.getItem(s.key) ?? String(s.initial)) === "true";

  // Custom properties reach into every shadow root, so a change applies at once.
  function apply() {
    for (const s of SWITCHES) document.documentElement.style.setProperty(s.css, isOn(s) ? s.shown : "none");
  }
  apply();
  window.addEventListener("storage", apply); // changed in another tab

  const components = new WeakMap(); // viewer -> selected component

  function position() {
    const output = this.renderRoot.querySelector("output");
    if (!output) return;
    const component = components.get(this.viewer);
    const { x, y } = component?.at.position ?? this.viewer.mouse_position;
    output.value = `${component ? `${component.lib_symbol?.power ? component.value : component.reference}: ` : ""}${x.toFixed(2)}, ${y.toFixed(2)} mm`;
  }

  /** Let `change` adjust what an element of KiCanvas renders. */
  async function extend(tag, change) {
    await customElements.whenDefined(tag);
    const { prototype } = customElements.get(tag);
    const { render } = prototype;
    prototype.render = function () {
      const content = render.call(this);
      change(content, this);
      return content;
    };
    return prototype;
  }

  /** One switch per line; a long label wraps next to its box, not under it. */
  function styleCheckbox(box) {
    box.style.cssText = "flex: none; width: auto; margin: 0.2em 0 0;";
    box.parentElement.style.cssText = "display: flex; align-items: flex-start; gap: 0.5em; margin-top: 0.6em;";
    box.closest("kc-ui-control").style.display = "block";
  }

  /** A switch for a panel of KiCanvas. */
  function checkbox(name, text, checked, change) {
    const control = document.createElement("kc-ui-control");
    const label = document.createElement("label");
    const box = document.createElement("input");
    box.type = "checkbox";
    box.name = name;
    box.checked = checked;
    box.addEventListener("input", () => change(box.checked));
    label.append(box, text);
    control.append(label);
    styleCheckbox(box);
    return control;
  }

  extend("kc-viewer-bottom-toolbar", (content) => {
    content.querySelector("output").style.display = "var(--coordinates)";
    for (const button of content.querySelectorAll("kc-ui-button")) button.style.display = "var(--zoom-buttons)";
  }).then((prototype) => { prototype.update_position = position; });

  extend("kc-preferences-panel", (content) => {
    // controls.js always follows KiCad, so this switch of KiCanvas does nothing.
    content.querySelector('input[name="align-controls-kicad"]')?.closest("kc-ui-control").remove();
    for (const s of SWITCHES) {
      content.querySelector("kc-ui-panel-body").append(checkbox(s.key, s.label, isOn(s), (on) => {
        localStorage.setItem(s.key, String(on));
        apply();
      }));
    }
    for (const box of content.querySelectorAll('input[type="checkbox"]')) styleCheckbox(box);
  });

  /** Keep the flip button pressed while the board is seen from below. */
  function attachFlip(app) {
    const { viewer } = app;
    const button = app.shadowRoot.querySelector('kc-ui-button[name="flip_view"]');
    if (!button) return;
    button.style.display = "var(--flip-button)";
    const sync = () => {
      button.selected = viewer.viewport.camera.flipped;
      button.setAttribute("aria-pressed", String(button.selected));
    };
    const flip = viewer.flip_view;
    viewer.flip_view = function () { flip.call(this); sync(); };
    sync();
  }

  /** A symbol or footprint shown alone: only the buttons that make sense, and its properties at once. */
  function attachSingle(app) {
    const bar = app.shadowRoot.querySelector("kc-ui-activity-side-bar")?.shadowRoot;
    for (const name of ["footprints", "nets", "net classes", "board info", "symbols", "info"]) {
      bar?.querySelector(`kc-ui-button[name="${name}"]`)?.remove();
    }
    const { document: shown } = app.viewer;
    const [item] = shown.footprints ?? shown.symbols.values();
    const panel = app.shadowRoot.querySelector("kc-board-properties-panel, kc-schematic-properties-panel");
    if (!item || !panel) return;
    // With nothing selected (or another unit deselected) the panel falls back to the part itself.
    let selected = panel.selected_item;
    Object.defineProperty(panel, "selected_item", {
      configurable: true, get: () => selected ?? item, set: (value) => { selected = value; },
    });
    if (panel.shadowRoot?.childElementCount) panel.update();
  }

  const groups = new WeakMap(); // viewer -> boxes of several selected components

  /** Frame several components at once; KiCanvas itself selects one. */
  function setGroup(viewer, boxes) {
    if (boxes) groups.set(viewer, boxes); else groups.delete(viewer);
  }

  /** Changes to a schematic viewer that have to be there when it paints. Returns whether there are any. */
  function install(app) {
    if (app.localName !== "kc-schematic-app") return false;
    const { viewer } = app;
    // KiCanvas leaves power symbols out of the layer that reacts to clicks.
    globalThis.KicadColors.hook(viewer, (document, painter, name) => {
      if (name !== "SchematicSymbol") return;
      const paint = painter.paint;
      painter.paint = function (layer, item, ...rest) {
        const lib = item.lib_symbol;
        if (layer.name !== ":Interactive" || !lib?.power) return paint.call(this, layer, item, ...rest);
        const { power } = lib;
        lib.power = false;
        try { return paint.call(this, layer, item, ...rest); } finally { lib.power = power; }
      };
    });
    // Power symbols overlap their neighbours, so take the smallest thing under the cursor.
    const pick = viewer.on_pick;
    viewer.on_pick = function (mouse, items) {
      return pick.call(this, mouse, [...items].sort((a, b) => a.bbox.w * a.bbox.h - b.bbox.w * b.bbox.h));
    };
    const paintSelected = viewer.paint_selected;
    viewer.paint_selected = function () {
      const boxes = groups.get(this);
      if (!boxes || this.selected) return paintSelected.call(this);
      const layer = this.layers.overlay;
      layer.clear();
      this.renderer.start_layer(layer.name);
      for (const box of boxes) {
        const b = box.copy().grow(box.w * 0.1);
        const corners = [b.top_left, b.top_right, b.bottom_right, b.bottom_left];
        this.renderer.line([...corners, b.top_left], 0.254, this.selection_color);
        this.renderer.polygon(corners, this.selection_color);
      }
      layer.graphics = this.renderer.end_layer();
      layer.graphics.composite_operation = "overlay";
      this.draw();
    };
    viewer.addEventListener("kicanvas:select", () => groups.delete(viewer));
    return true;
  }

  /** Show the position of the selected component of this viewer instead of the cursor. */
  function attach(app) {
    const { viewer } = app;
    const show = (item) => {
      const isComponent = item?.at?.position && (item.pads || item.lib_symbol);
      if (isComponent) components.set(viewer, item); else components.delete(viewer);
      app.shadowRoot.querySelector("kc-viewer-bottom-toolbar")?.update_position();
    };
    viewer.addEventListener("kicanvas:select", (e) => show(e.detail.item));
    // Highlighting a net replaces the selection on screen without announcing it.
    const highlight = viewer.highlight_net;
    if (highlight) viewer.highlight_net = function (net) { show(null); return highlight.call(this, net); };
  }

  globalThis.KicadPanel = { attach, attachFlip, attachSingle, checkbox, extend, install, setGroup };
})();
