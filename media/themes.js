// Extra colour themes for KiCanvas, taken from KiCad theme files.
"use strict";
(() => {
  const THEMES = {
    // By Jan Vykydal, CC0 1.0, https://github.com/pointhi/kicad-color-schemes
    // It has no board colours. Its "override_item_colors" is left out on purpose: that switch
    // would hide net class colours.
    wdark: {
      title: "wDark Theme",
      schematic: {
        "anchor": "rgb(97, 175, 239)",
        "aux_items": "rgb(0, 0, 0)",
        "background": "rgb(40, 44, 52)",
        "brightened": "rgb(255, 0, 255)",
        "bus": "rgb(97, 175, 239)",
        "bus_junction": "rgb(97, 175, 239)",
        "component_body": "rgb(84, 88, 98)",
        "component_outline": "rgb(224, 108, 117)",
        "cursor": "rgb(194, 194, 194)",
        "erc_error": "rgb(255, 0, 0)",
        "erc_warning": "rgb(255, 0, 0)",
        "fields": "rgb(86, 182, 194)",
        "grid": "rgb(132, 132, 132)",
        "grid_axes": "rgb(229, 192, 123)",
        "hidden": "rgb(194, 194, 194)",
        "junction": "rgb(152, 195, 121)",
        "label_global": "rgb(224, 108, 117)",
        "label_hier": "rgb(198, 120, 221)",
        "label_local": "rgb(229, 192, 123)",
        "net_name": "rgb(198, 120, 221)",
        "no_connect": "rgb(97, 175, 239)",
        "note": "rgb(97, 175, 239)",
        "private_note": "rgb(97, 175, 239)",
        "pin": "rgb(224, 108, 117)",
        "pin_name": "rgb(152, 195, 121)",
        "pin_number": "rgb(224, 108, 117)",
        "reference": "rgb(86, 182, 194)",
        "shadow": "rgba(102, 179, 255, 0.800)",
        "sheet": "rgb(198, 120, 221)",
        "sheet_background": "rgb(0, 0, 0)",
        "sheet_fields": "rgb(132, 0, 132)",
        "sheet_filename": "rgb(198, 120, 221)",
        "sheet_label": "rgb(198, 120, 221)",
        "sheet_name": "rgb(198, 120, 221)",
        "value": "rgb(86, 182, 194)",
        "wire": "rgb(152, 195, 121)",
        "worksheet": "rgb(127, 132, 142)"
      },
    },
  };

  /** Colours a theme does not set are taken from `base`, the KiCad Default theme of KiCanvas. */
  function merge(base, colors = {}) {
    const Color = base.background.constructor;
    const known = Object.entries(colors).filter(([key]) => key in base);
    return { ...base, ...Object.fromEntries(known.map(([key, css]) => [key, Color.from_css(css)])) };
  }

  // Called by KiCanvas, see scripts/patch-kicanvas.js.
  globalThis.KicadThemes = (base) => {
    // A colour of KiCad that KiCanvas does not know: electrical types of pins.
    base.schematic.private_note = base.schematic.background.constructor.from_css("rgb(72, 72, 255)");
    return Object.entries(THEMES).map(([name, theme]) => ({
      name,
      friendly_name: theme.title,
      board: base.board,
      schematic: merge(base.schematic, theme.schematic),
    }));
  };
})();
