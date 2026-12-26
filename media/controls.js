// Mouse and keyboard control as in KiCad (default settings), on top of a KiCanvas viewer.
"use strict";
(() => {
  const { copperOrder } = globalThis.KicadCommon;

  // KiCanvas reads its theme from here when it starts; a theme picked in its settings is kept.
  if (localStorage.getItem("kc:prefs:theme") === null) {
    localStorage.setItem("kc:prefs:theme", JSON.stringify({ val: "kicad" }));
  }

  // The scrollbar colour is fixed inside every KiCanvas element, out of reach of viewer.css.
  const { replaceSync } = CSSStyleSheet.prototype;
  CSSStyleSheet.prototype.replaceSync = function (text) {
    return replaceSync.call(this, text.replace(/scrollbar-color:[^;]+;/g,
      "scrollbar-color: var(--vscode-scrollbarSlider-background, #6668) transparent;"));
  };

  const WHEEL_SCALE = 0.002; // KiCad on GTK: one notch (120) zooms by 1.24
  const KEY_ZOOM = 1.3;
  const MIN_ZOOM = 0.2, MAX_ZOOM = 2000;

  let shown = null; // { app, canvas, view }
  let mouse = null; // last cursor position over the canvas, client coordinates
  let drag = null;
  let layer = null; // active copper layer, null = all layers equal
  let back = [], forward = [], page = null;

  const camera = () => shown.app.viewer.viewport.camera;

  function local(at) {
    const rect = shown.canvas.getBoundingClientRect();
    const p = camera().center.copy();
    p.set(at ? at.x - rect.left : rect.width / 2, at ? at.y - rect.top : rect.height / 2);
    return p;
  }

  function redraw(at) {
    shown.app.viewer.draw();
    // Refreshes the coordinates in the corner.
    if (at) shown.canvas.dispatchEvent(new MouseEvent("panzoom", { clientX: at.x, clientY: at.y }));
  }

  function pan(dx, dy, at) {
    const c = camera();
    const from = local({ x: 0, y: 0 }), to = local({ x: dx, y: dy });
    const a = c.screen_to_world(from), b = c.screen_to_world(to);
    c.center.set(c.center.x + b.x - a.x, c.center.y + b.y - a.y);
    redraw(at);
  }

  /** Zoom so that the point under the cursor stays where it is. */
  function zoom(factor, at) {
    const c = camera();
    const p = local(at);
    const before = c.screen_to_world(p);
    c.zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, c.zoom * factor));
    const after = c.screen_to_world(p);
    c.center.set(c.center.x + before.x - after.x, c.center.y + before.y - after.y);
    redraw(at);
  }

  function fit(box) {
    const b = camera().bbox;
    Object.assign(b, box);
    camera().bbox = b;
    redraw(mouse);
  }

  function fitScreen() {
    const { viewer } = shown.app;
    if (shown.view) return fit(shown.view);
    if (viewer.document.edge_cuts_bbox?.w > 0) {
      viewer.zoom_to_board();
      return redraw(mouse);
    }
    viewer.zoom_to_page();
  }

  function fitObjects() {
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    for (const l of shown.app.viewer.layers.in_order()) {
      if (/^:(DrawingSheet|Grid|Overlay)/.test(l.name)) continue;
      for (const b of l.bboxes?.values() ?? []) {
        if (![b.x, b.y, b.w, b.h].every(Number.isFinite) || (!b.w && !b.h)) continue;
        x1 = Math.min(x1, b.x); y1 = Math.min(y1, b.y);
        x2 = Math.max(x2, b.x + b.w); y2 = Math.max(y2, b.y + b.h);
      }
    }
    if (x1 > x2) return fitScreen();
    const m = 0.03 * Math.max(x2 - x1, y2 - y1);
    fit({ x: x1 - m, y: y1 - m, w: x2 - x1 + 2 * m, h: y2 - y1 + 2 * m });
  }

  function centerOnCursor() {
    const p = camera().screen_to_world(local(mouse));
    camera().center.set(p.x, p.y);
    redraw(mouse);
  }

  // --- board ---------------------------------------------------------------

  const isBoard = () => shown.app.localName === "kc-board-app";
  const copper = () => shown.app.viewer.document.layers
    .map((l) => l.canonical_name).filter((n) => /\.Cu$/.test(n))
    .sort((a, b) => copperOrder(a) - copperOrder(b));

  function applyLayer() {
    const { viewer } = shown.app;
    viewer.layers.highlight(layer); // includes the pads, zones and holes of that layer
    viewer.draw();
  }

  function setLayer(name) {
    if (name !== null && !copper().includes(name)) return;
    layer = name;
    applyLayer();
  }

  function stepLayer(step) {
    const all = copper();
    const i = all.indexOf(layer ?? "F.Cu");
    setLayer(all[(i + step + all.length) % all.length]);
  }

  function clearHighlight() {
    const { viewer } = shown.app;
    globalThis.KicadColors.clearHighlight();
    viewer.select(null); // also ends the highlight of a net on a board
  }

  function highlightNet() {
    if (!mouse) return;
    const { viewer } = shown.app;
    const point = camera().screen_to_world(local(mouse));
    if (!isBoard()) return globalThis.KicadColors.highlightAt(point, 8 / camera().zoom); // 8 pixels
    for (const { bbox } of viewer.layers.query_point(point)) {
      const item = bbox.context;
      // A footprint covers its pads: look for the pad under the cursor.
      const net = item?.pads ? padNet(item, point) : item?.net;
      const number = typeof net === "object" ? net?.number : net;
      if (number > 0) return viewer.highlight_net(number);
    }
    clearHighlight();
  }

  function padNet(footprint, point) {
    const turn = (deg, x, y) => {
      const a = (deg * Math.PI) / 180;
      return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
    };
    const at = footprint.at;
    const [x, y] = turn(at.rotation, point.x - at.position.x, point.y - at.position.y);
    for (const pad of footprint.pads.values()) {
      // Pad rotation in the file is absolute.
      const [px, py] = turn(pad.at.rotation - at.rotation, x - pad.at.position.x, y - pad.at.position.y);
      if (Math.abs(px) <= pad.size.x / 2 && Math.abs(py) <= pad.size.y / 2) return pad.net;
    }
    return undefined;
  }

  // --- schematic sheets ----------------------------------------------------

  const go = (path) => shown.app.project.set_active_page(path);

  function stepSheet(step) {
    const pages = [...shown.app.project.pages()];
    const next = pages[pages.findIndex((p) => p.project_path === page) + step];
    if (next) go(next.project_path);
  }

  function leaveSheet() {
    const parent = shown.app.project.active_page.sheet_path.split("/").slice(0, -1).join("/");
    const up = [...shown.app.project.pages()].find((p) => parent && p.sheet_path === parent);
    if (up) go(up.project_path);
  }

  function history(from, to) {
    const path = from.pop();
    if (path === undefined) return;
    to.push(page);
    page = path; // already recorded, so onPage() has nothing to add
    go(path);
  }

  function onPage() {
    const path = shown?.app.project.active_page?.project_path;
    if (path === undefined || path === page) return;
    if (page !== null) back.push(page);
    forward = [];
    page = path;
  }

  // --- input ---------------------------------------------------------------

  function find() {
    if (globalThis.KicadBom.focus(shown.app) || globalThis.KicadSymbols.focus(shown.app)) return;
    const panel = isBoard() ? "footprints" : "symbols";
    if (!shown.view) shown.app.change_activity(panel); // one footprint needs no list
  }

  // Physical keys (e.code), so the shortcuts work in any keyboard layout.
  function command(e) {
    const mods = `${e.ctrlKey ? "Ctrl+" : ""}${e.altKey ? "Alt+" : ""}${e.shiftKey ? "Shift+" : ""}`;
    const key = mods + e.code;
    const common = {
      F1: () => zoom(KEY_ZOOM, mouse),
      F2: () => zoom(1 / KEY_ZOOM, mouse),
      F4: centerOnCursor,
      F5: () => redraw(mouse),
      Home: fitScreen,
      "Ctrl+Home": fitObjects,
      "Ctrl+KeyF": find,
      Backquote: highlightNet,
      Escape: clearHighlight,
      "Shift+Backquote": clearHighlight,
    };
    const board = {
      PageUp: () => setLayer("F.Cu"),
      PageDown: () => setLayer("B.Cu"),
      "Shift+Equal": () => stepLayer(1),
      NumpadAdd: () => stepLayer(1),
      Minus: () => stepLayer(-1),
      NumpadSubtract: () => stepLayer(-1),
      "Alt+Digit3": () => globalThis.KicadView3d.toggle(),
      "Ctrl+KeyH": () => setLayer(layer === null ? "F.Cu" : null),
    };
    const schematic = {
      PageUp: () => stepSheet(-1),
      PageDown: () => stepSheet(1),
      "Alt+Backspace": leaveSheet,
      "Alt+ArrowUp": leaveSheet,
      "Alt+ArrowLeft": () => history(back, forward),
      "Alt+ArrowRight": () => history(forward, back),
    };
    return common[key] ?? (isBoard() ? board : schematic)[key];
  }

  const onCanvas = (e) => shown && e.composedPath()[0] === shown.canvas;
  const take = (e) => { e.preventDefault(); e.stopPropagation(); };
  // Capturing on the document runs before both KiCanvas and Code see the event.
  const on = (type, fn) => document.addEventListener(type, fn, { capture: true, passive: false });

  on("keydown", (e) => {
    if (!shown || e.composedPath()[0].matches?.("input, textarea, select")) return;
    if (globalThis.KicadView3d.key(e)) return;
    const run = command(e);
    if (!run) return;
    take(e);
    run();
  });

  on("wheel", (e) => {
    if (!onCanvas(e)) return;
    take(e);
    const at = { x: e.clientX, y: e.clientY };
    // Chromium turns Shift+wheel into a horizontal scroll; KiCad wants it vertical.
    const turn = -(e.wheelDeltaY || e.wheelDeltaX || 0);
    if (e.shiftKey) return pan(0, turn / 2, at);
    if (e.ctrlKey) return pan(turn / 2, 0, at);
    const step = Math.min(Math.abs(turn), 480) * WHEEL_SCALE;
    if (step) zoom(turn < 0 ? 1 + step : 1 / (1 + step), at);
  });

  on("mousedown", (e) => {
    if (!onCanvas(e)) return;
    // The canvas does not take focus by itself, and shortcuts need it.
    window.focus();
    document.activeElement?.blur?.();
    if (e.button !== 1 && e.button !== 2) return;
    take(e);
    drag = { x: e.clientX, y: e.clientY };
  });

  on("mousemove", (e) => {
    if (onCanvas(e)) mouse = { x: e.clientX, y: e.clientY };
    if (!drag) return;
    if (!(e.buttons & 6)) { drag = null; return; } // released outside the window
    const at = { x: e.clientX, y: e.clientY };
    if (shown) pan(drag.x - at.x, drag.y - at.y, at);
    drag = at;
  });

  on("mouseup", (e) => { if (e.button === 1 || e.button === 2) drag = null; });
  on("contextmenu", (e) => { if (onCanvas(e)) take(e); });

  /** Take over a freshly shown viewer. `same` = the same file after a reload. */
  function attach({ app, view, same }) {
    const canvas = app.viewer.canvas;
    canvas.style.cursor = "crosshair";
    // Its help describes KiCanvas shortcuts, which do not apply here.
    app.shadowRoot.querySelector("kc-ui-activity-side-bar")
      ?.shadowRoot.querySelector('kc-ui-button[name="help"]')?.remove();
    shown = { app, canvas, view };
    // KiCanvas clears boards with black, ignoring the background of the theme.
    const { renderer } = app.viewer;
    if (renderer.gl) {
      const clear = renderer.clear_canvas.bind(renderer);
      renderer.clear_canvas = () => {
        renderer.gl.clearColor(...renderer.background_color.to_array());
        clear();
      };
      app.viewer.draw();
    }
    if (!same) { layer = null; back = []; forward = []; }
    page = app.project.active_page?.project_path ?? null;
    app.project.addEventListener("change", onPage);
    if (layer !== null && isBoard()) applyLayer();
  }

  globalThis.KicadControls = { attach };
})();
