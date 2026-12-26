// Makes boards look like in KiCad: the active side on top, vias and pads in the colour of their layer.
"use strict";
(() => {
  const { copperOrder } = typeof module !== "undefined" ? require("./common.js") : globalThis.KicadCommon;
  const PLATING = 0.03; // mm, KiCad draws the 0.02 mm plating 1.5 times as thick
  const HOLES = /^:(Via|Pad:|NonPlated|Anchors)/;
  const FRONT = /^(F\.|:F\.Cu:|:Pads:Front)/, BACK = /^(B\.|:B\.Cu:|:Pads:Back)/;
  const PAD_NAMES = ":Pad:Holes:NetName", VIA_NAMES = ":Via:NetName";
  const viaLayer = (copper) => `:${copper}:Vias`;

  /** KiCanvas has no layers for the copper and the net names of vias: add them, so that they can fade on their own. */
  function addViaLayers(set) {
    const Layer = set.overlay.constructor;
    const beside = new Map(); // name of a layer -> the via layer that goes with it
    const add = (name, next, visible) => {
      const layer = new Layer(set, name, visible, true, next.color);
      set.add(layer);
      beside.set(next.name, layer);
    };
    for (const copper of [...set.copper_layers()]) add(viaLayer(copper.name), copper, () => copper.visible);
    add(VIA_NAMES, set.by_name(PAD_NAMES), () => set.by_name(":Via:Holes").visible);
    const added = new Set(beside.values());

    const { via_layers: viaLayers, in_order: inOrder, in_display_order: inDisplayOrder, highlight } = set;
    set.via_layers = function* () { yield* viaLayers.call(this); yield* added; };
    // A click finds a via before the tracks around it.
    set.in_order = function* () {
      for (const layer of inOrder.call(this)) {
        if (added.has(layer)) continue;
        if (beside.has(layer.name)) yield beside.get(layer.name);
        yield layer;
      }
    };
    set.in_display_order = function* () {
      for (const layer of inDisplayOrder.call(this)) {
        if (added.has(layer)) continue;
        yield layer;
        if (beside.has(layer.name)) yield beside.get(layer.name);
      }
    };
    // The copper of a layer takes its vias along by itself.
    set.highlight = function (layer) {
      highlight.call(this, layer);
      this.by_name(VIA_NAMES).highlighted = this.by_name(PAD_NAMES).highlighted;
    };
  }

  function install(app) {
    if (app.localName !== "kc-board-app") return false;
    const { viewer } = app;

    // KiCad raises the side of the active layer above user layers, board edges and the like.
    const create = viewer.create_layer_set;
    viewer.create_layer_set = function () {
      const set = create.call(this);
      addViaLayers(set);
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

    // KiCanvas puts layers 0.01 apart in depth, so from the 100th on they no longer cover each other.
    viewer.on_draw = function () {
      this.renderer.clear_canvas();
      if (!this.layers) return;
      const drawn = [...this.layers.in_display_order()].filter((l) => l.visible && l.graphics);
      const active = this.layers.is_any_layer_highlighted();
      const step = Math.min(0.01, 1 / (drawn.length + 1));
      drawn.forEach((l, i) => l.graphics.render(this.viewport.camera.matrix, (i + 1) * step, active && !l.highlighted ? 0.25 : l.opacity));
    };

    /** Copper layers a via goes through. */
    const span = (via) => {
      const [from, to] = [copperOrder(via.layers?.[0] ?? "F.Cu"), copperOrder(via.layers?.[1] ?? "B.Cu")].sort((a, b) => a - b);
      return viewer.document.layers.map((l) => l.canonical_name).filter((n) => /\.Cu$/.test(n) && copperOrder(n) >= from && copperOrder(n) <= to);
    };

    globalThis.KicadColors.hook(viewer, (document, painter, name) => {
      const { paint, layers_for: layersFor } = painter;
      if (name === "Via") {
        painter.layers_for = function (via) {
          const holes = via.type === "blind" || via.type === "micro" ? layersFor.call(this, via) : [":Via:Holes", ":Via:HoleWalls"];
          return [...span(via).map(viaLayer), ...holes, VIA_NAMES];
        };
        painter.paint = function (layer, via) {
          if (this.filter_net && via.net !== this.filter_net) return;
          const at = via.at.position;
          if (layer.name === VIA_NAMES) {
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
