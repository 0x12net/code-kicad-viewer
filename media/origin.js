// Marks where the origin of a symbol or footprint is.
"use strict";
(() => {
  const ARM = 5, WIDTH = 1; // pixels on screen, whatever the zoom
  const DEPTH = 0.9999; // above all other layers, which stay below 1 as well

  /** Draw a mark at each of the `origins` on top of everything, with every picture of the viewer. */
  function install(app, origins) {
    const { viewer } = app;
    const { on_draw: onDraw } = viewer;
    viewer.on_draw = function () {
      onDraw.call(this);
      if (!this.layers) return;
      const { renderer, viewport: { camera } } = this;
      const color = this.theme.grid_axes;
      const Point = camera.center.constructor;
      const px = 1 / camera.zoom;
      renderer.start_layer(":Origin");
      for (const { x, y } of origins) {
        const at = (dx, dy) => new Point(x + dx * px, y + dy * px);
        renderer.line([at(-ARM, 0), at(ARM, 0)], WIDTH * px, color);
        renderer.line([at(0, -ARM), at(0, ARM)], WIDTH * px, color);
      }
      const mark = renderer.end_layer();
      try { mark.render(camera.matrix, DEPTH); } finally {
        mark.dispose();
        renderer.remove_layer(mark); // dispose() alone leaves it in the list of the renderer
      }
    };
  }

  const api = { install };
  if (typeof module !== "undefined") module.exports = api;
  else globalThis.KicadOrigin = api;
})();
