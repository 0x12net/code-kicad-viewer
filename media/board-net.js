// Highlights nets of a board like KiCad: they keep their colours, everything else goes dark.
"use strict";
(() => {
  const DIM = 0.65; // how much of the background covers the rest of the board

  let kept = []; // names of the highlighted nets, to find them again after a reload
  let shown = null; // { viewer, highlight(numbers) }

  /** `same` = the same file after a reload. */
  function install(app, same) {
    shown = null;
    if (app.localName !== "kc-board-app") return;
    const { viewer } = app;
    let nets = new Set(); // numbers
    let shade = null; // graphics of the dark cover
    let parts = []; // the net alone: [{ layer, graphics }] from the bottom up

    const drop = () => {
      for (const g of [shade, ...parts.map((p) => p.graphics)]) {
        g?.dispose();
        if (g) viewer.renderer.remove_layer(g);
      }
      shade = null;
      parts = [];
    };

    const build = () => {
      drop();
      if (!nets.size) return;
      const { renderer, painter, layers } = viewer;
      const corner = (x, y) => { const p = viewer.viewport.camera.center.copy(); p.set(x, y); return p; };
      const cover = viewer.theme.background.copy();
      cover.a = DIM;
      renderer.start_layer("net shade");
      renderer.polygon([corner(-1e4, -1e4), corner(1e4, -1e4), corner(1e4, 1e4), corner(-1e4, 1e4)], cover);
      shade = renderer.end_layer();

      // Painting the real layers again with a filter keeps layer and net class colours.
      try {
        for (const layer of layers.in_display_order()) {
          if (layer === layers.overlay || !layer.items?.length) continue;
          renderer.start_layer(layer.name);
          for (const item of layer.items) {
            for (const net of netsOf(item)) {
              if (!nets.has(net)) continue;
              painter.filter_net = net;
              painter.paint_item(layer, item);
            }
          }
          parts.push({ layer, graphics: renderer.end_layer() });
        }
      } finally { painter.filter_net = null; }
    };

    const set = (numbers) => {
      nets = new Set(numbers.filter((n) => n > 0));
      kept = [...nets].map((n) => viewer.document.get_netname_by_number(n));
      build();
      viewer.draw();
      globalThis.KicadClasses.changed(kept);
    };

    viewer.highlight_net = (number) => set([number]);
    viewer.addEventListener("kicanvas:select", (e) => { if (!e.detail.item && nets.size) set([]); });

    const paint = viewer.paint;
    viewer.paint = function () {
      paint.call(this);
      build(); // another theme or side of the board
    };

    const draw = viewer.on_draw;
    viewer.on_draw = function () {
      if (!shade) return draw.call(this);
      const { overlay } = this.layers;
      const { visible } = overlay;
      overlay.visible = false; // the selection frame goes on top of the net
      try { draw.call(this); } finally { overlay.visible = visible; }
      const { gl } = this.renderer;
      gl.clear(gl.DEPTH_BUFFER_BIT); // start over above everything drawn so far
      const camera = this.viewport.camera.matrix;
      const active = this.layers.is_any_layer_highlighted();
      let depth = 0.005;
      shade.render(camera, depth, 1);
      for (const { layer, graphics } of parts) {
        if (!layer.visible) continue;
        graphics.render(camera, (depth += 0.005), active && !layer.highlighted ? 0.25 : layer.opacity);
      }
      overlay.graphics?.render(camera, depth + 0.005, 1);
    };

    shown = { viewer, set };
    if (same && kept.length) highlight(kept); else { kept = []; globalThis.KicadClasses.changed(kept); }
  }

  /** Numbers of the nets an item belongs to; a footprint has those of its pads. */
  function netsOf(item) {
    if (item.pads) return new Set([...item.pads.values()].map((p) => p.net?.number));
    return [item.net?.number ?? item.net];
  }

  function highlight(names) {
    if (!shown) return;
    const wanted = new Set(names);
    shown.set(shown.viewer.document.nets.filter((n) => wanted.has(n.name)).map((n) => n.number));
  }

  /** Bring a net into view without changing the zoom. */
  function reveal(name) {
    const { viewer } = shown, { document, viewport: { camera } } = viewer;
    const number = document.nets.find((n) => n.name === name)?.number;
    const boxes = [];
    for (const layer of viewer.layers.in_order()) {
      for (const [item, box] of layer.bboxes) if (box.w + box.h > 0 && [...netsOf(item)].includes(number)) boxes.push(box);
    }
    if (!boxes.length) return;
    const view = camera.bbox;
    if (boxes.some((b) => b.x < view.x + view.w && b.x + b.w > view.x && b.y < view.y + view.h && b.y + b.h > view.y)) return;
    camera.center.set(boxes[0].x + boxes[0].w / 2, boxes[0].y + boxes[0].h / 2);
    viewer.draw();
  }

  globalThis.KicadBoardNet = { install, highlight, reveal };
})();
