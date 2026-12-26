// The Objects panel of a board: its choices are remembered and outlive a repaint. And the 3D models in the properties.
"use strict";
(() => {
  // Named like the sliders of KiCanvas. `layers` is the method of its layer set that lists them.
  const OPACITIES = {
    tracks: { layers: "copper_layers", initial: 1 },
    vias: { layers: "via_layers", initial: 1 },
    pads: { layers: "pad_layers", initial: 1 },
    holes: { layers: "pad_hole_layers", initial: 1 },
    zones: { layers: "zone_layers", initial: 0.5 },
    grid: { layers: "grid_layers", initial: 0.5 },
    page: { initial: 0.5 },
  };
  const keyOf = (name) => `kicadViewer:opacity:${name}`;
  // Texts of footprints. KiCad has only a switch for them, no opacity.
  const FIELDS = [
    { key: "kicadViewer:values", label: "Values", property: "Value", variable: "${VALUE}", type: "value" },
    { key: "kicadViewer:references", label: "References", property: "Reference", variable: "${REFERENCE}", type: "reference" },
  ];
  const isShown = (field) => localStorage.getItem(field.key) !== "false";

  function opacity(name) {
    const stored = localStorage.getItem(keyOf(name));
    const value = stored ? Number(stored) : NaN;
    return value >= 0 && value <= 1 ? value : OPACITIES[name].initial;
  }

  function applyOpacities({ layers }) {
    if (!layers) return;
    for (const [name, { layers: list }] of Object.entries(OPACITIES)) {
      const value = opacity(name);
      for (const layer of list ? layers[list]() : [layers.by_name(":DrawingSheet")]) if (layer) layer.opacity = value;
    }
  }

  /** The switch that a text of a footprint follows, on whatever layer it is. */
  function fieldOf(item) {
    return FIELDS.find((f) => item.parent?.properties?.[f.property] === item
      || item.type === f.type || (item.text ?? item.value) === f.variable);
  }

  function hideFields(viewer) {
    globalThis.KicadColors.hook(viewer, (document, painter, name) => {
      if (name !== "SymbolProperty" && name !== "FpText") return;
      const { paint } = painter;
      painter.paint = function (layer, item, ...rest) {
        const field = fieldOf(item);
        if (!field || isShown(field)) paint.call(this, layer, item, ...rest);
      };
    });
  }

  let shown = null; // app of the board on screen

  /** Has to be there when the viewer paints: painting makes new layers. Returns whether to paint again. */
  function install(app) {
    if (app.localName !== "kc-board-app") return false;
    const { viewer } = app;
    hideFields(viewer);
    const { paint } = viewer;
    viewer.paint = function () {
      paint.call(this);
      applyOpacities(this);
    };
    return true;
  }

  function attach(app) {
    shown = app.localName === "kc-board-app" ? app : null;
  }

  /** Adjust the content of the panel before it is shown. */
  function extendPanel(content, { viewer }) {
    for (const range of content.querySelectorAll("kc-ui-range")) {
      if (!OPACITIES[range.name]) continue;
      range.setAttribute("value", String(opacity(range.name)));
      // KiCanvas itself applies the value.
      range.addEventListener("kc-ui-range:input", () => localStorage.setItem(keyOf(range.name), String(range.valueAsNumber)));
    }
    for (const field of FIELDS) {
      content.querySelector("kc-ui-control-list").append(globalThis.KicadPanel.checkbox(field.key, field.label, isShown(field), (on) => {
        localStorage.setItem(field.key, String(on));
        viewer.paint();
        viewer.draw();
      }));
    }
  }

  /** List the paths of the 3D models in the properties of a footprint, each on a line of its own: they are long. */
  function extendProperties(content, { selected_item: item }) {
    const before = content.querySelector('kc-ui-property-list-item[name="Fabrication attributes"]');
    if (!item?.pads || !before) return;
    const label = document.createElement("kc-ui-property-list-item");
    label.className = "label";
    label.setAttribute("name", "3D model");
    const models = (item.models ?? []).map((m) => (m.hide ? `${m.filename} (hidden)` : m.filename));
    const lines = (models.length ? models : ["none"]).map((text) => {
      const line = document.createElement("span");
      line.textContent = line.title = text;
      line.style.cssText = "grid-column: 1 / -1; padding: 0.2em; background: var(--bg); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; user-select: all;";
      return line;
    });
    before.before(label, ...lines);
  }

  /** Something was changed in another tab. */
  function onStorage({ key }) {
    if (!shown) return;
    if (key === null || FIELDS.some((f) => f.key === key)) shown.viewer.paint();
    else if (key.startsWith("kicadViewer:opacity:")) applyOpacities(shown.viewer);
    else return;
    shown.viewer.draw();
    const panel = shown.shadowRoot.querySelector("kc-board-objects-panel");
    if (panel?.shadowRoot?.childElementCount) panel.update();
  }

  const api = { install, attach, opacity, fieldOf, extendPanel, extendProperties, onStorage };
  if (typeof module !== "undefined") module.exports = api;
  else {
    globalThis.KicadObjects = api;
    globalThis.KicadPanel.extend("kc-board-objects-panel", extendPanel);
    globalThis.KicadPanel.extend("kc-board-properties-panel", extendProperties);
    window.addEventListener("storage", onStorage);
  }
})();
