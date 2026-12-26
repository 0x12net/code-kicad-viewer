// Makes boards look like in KiCad: the active side on top, vias and pads in the colour of their layer.
"use strict";
(() => {
  const PLATING = 0.03; // mm, KiCad draws the 0.02 mm plating 1.5 times as thick
  const HOLES = /^:(Via|Pad:|NonPlated|Anchors)/;
  const FRONT = /^(F\.|:F\.Cu:|:Pads:Front)/, BACK = /^(B\.|:B\.Cu:|:Pads:Back)/;
  const NAMES = ":Pad:Holes:NetName";

  function install(app) {
    if (app.localName !== "kc-board-app") return false;
    const { viewer } = app;

    // KiCad raises the side of the active layer above user layers, board edges and the like.
    const create = viewer.create_layer_set;
    viewer.create_layer_set = function () {
      const set = create.call(this);
      const inOrder = set.in_display_order;
      set.in_display_order = function* () {
        const all = [...inOrder.call(this)];
        if (this.is_any_layer_highlighted()) { yield* all; return; }
        const side = viewer.viewport?.camera.flipped ? BACK : FRONT;
        const level = (l) => (l === this.overlay ? 3 : HOLES.test(l.name) ? 2 : side.test(l.name) ? 1 : 0);
        for (let i = 0; i <= 3; i++) for (const l of all) if (level(l) === i) yield l;
      };
      return set;
    };

    /** Copper layers a via goes through. */
    const span = (via) => {
      const order = (n) => (n === "F.Cu" ? 0 : n === "B.Cu" ? 99 : Number(/\d+/.exec(n)?.[0]));
      const [from, to] = [order(via.layers?.[0] ?? "F.Cu"), order(via.layers?.[1] ?? "B.Cu")].sort((a, b) => a - b);
      return viewer.document.layers.map((l) => l.canonical_name).filter((n) => /\.Cu$/.test(n) && order(n) >= from && order(n) <= to);
    };

    globalThis.KicadColors.hook(viewer, (document, painter, name) => {
      const { paint, layers_for: layersFor } = painter;
      if (name === "Via") {
        painter.layers_for = function (via) {
          const holes = via.type === "blind" || via.type === "micro" ? layersFor.call(this, via) : [":Via:Holes", ":Via:HoleWalls"];
          return [...span(via), ...holes, NAMES];
        };
        painter.paint = function (layer, via) {
          if (this.filter_net && via.net !== this.filter_net) return;
          const at = via.at.position;
          if (layer.name === NAMES) {
            const text = via.netname?.split("/").at(-1).replaceAll("{slash}", "/");
            if (text) this.draw_net_name(text, at, via.size * 1.1, via.size * 0.4, new layer.color.constructor(0.2, 0.2, 0.2, 0.9));
          } else if (/Holes$/.test(layer.name)) paint.call(this, layer, via);
          else {
            const radius = /HoleWalls$/.test(layer.name) ? Math.min(via.drill / 2 + PLATING, via.size / 2) : via.size / 2;
            this.gfx.circle(at, radius, layer.color);
          }
        };
      }
      if (name === "Pad") {
        painter.paint = function (layer, pad) {
          if (layer.name !== ":Pad:HoleWalls" || !pad.drill) return paint.call(this, layer, pad);
          // Only the wall of the hole is golden; the pad itself is on its copper layers.
          const { drill } = pad;
          const wall = Object.create(drill);
          for (const key of ["diameter", "width", "height"]) if (drill[key]) wall[key] = drill[key] + 2 * PLATING;
          pad.drill = wall;
          try { paint.call(this, Object.create(layer, { name: { value: ":Pad:Holes" } }), pad); } finally { pad.drill = drill; }
        };
      }
    });
    return true;
  }

  globalThis.KicadBoardView = { install };
})();
