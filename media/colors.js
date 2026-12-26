// Paints wires, labels and board copper in the colours of their net classes,
// and highlights a net of a schematic.
"use strict";
(() => {
  const { once } = typeof module !== "undefined" ? require("./common.js") : globalThis.KicadCommon;
  const { NetClasses, connect } = globalThis.KicadNets;
  const WIRED = {
    Wire: ["wire"], Bus: ["bus"], BusEntry: ["wire"], Junction: ["junction"],
    NetLabel: ["label_local"], GlobalLabel: ["label_global"], HierarchicalLabel: ["label_hier"],
  };
  // These follow the highlighted net but not the colour of its class.
  const HIGHLIGHTED = {
    ...WIRED, PinInstance: ["pin", "pin_name", "pin_number"], Property: ["value"],
  };
  const COPPER = new Set(["LineSegment", "ArcSegment", "Via", "Zone", "Pad"]);
  const COPPER_LAYER = /\.Cu$|\.Cu:(Zones|Vias)$|^:Pads:(Front|Back)$/;
  const ALL_COPPER = 2; // board.net_color_mode in .kicad_prl: 0 off, 1 ratsnest only, 2 all

  /** Call `wrap(painter, className)` for the item painters of every painter the viewer creates. */
  function hook(viewer, wrap) {
    const create = viewer.create_painter;
    viewer.create_painter = function () {
      const document = create.call(this);
      for (const painter of new Set(document.painters.values())) {
        for (const { name } of painter.classes ?? []) wrap(document, painter, name);
      }
      return document;
    };
  }

  const toColor = (sample, c, alpha = 1) => new sample.constructor(c[0], c[1], c[2], c[3] * alpha);

  let shown = null; // { app, nets(), sheetPath() } of the schematic on screen
  let highlighted = null; // Set of net names, or null

  function schematic(app, project, files, root) {
    const classes = new NetClasses(project?.net_settings);
    // Tracing every net takes a moment on large projects, so do it when first needed.
    const nets = once(() => connect(files, project?.root ?? root, {
      variables: project?.text_variables, aliases: project?.bus_aliases, classes,
    }));

    // A sheet opened on its own is a root for KiCanvas, but not in the project.
    const sheetPath = () => {
      const path = app.project.active_page?.sheet_path ?? "";
      const { sheets } = nets();
      if (sheets.some((s) => s.path === path)) return path;
      const [, own, ...rest] = path.split("/");
      const opened = sheets.find((s) => s.file === (project?.opened ?? root))?.path;
      return own === undefined ? path : [opened, ...rest].join("/");
    };

    const keyOf = (name, item) => {
      if (name === "PinInstance") return `${item.parent?.uuid} ${item.number}`;
      if (name === "Property") return item.name === "Value" ? `${item.parent?.uuid} Value` : undefined;
      if (item.uuid || !item.at?.position) return item.uuid;
      return `@${item.at.position.x.toFixed(3)},${item.at.position.y.toFixed(3)}`; // a sheet pin
    };
    const hasColors = classes.hasColors;
    shown = { app, nets, sheetPath, classes }; // also after a failure, so that the panel can tell the reason
    if (hasColors || highlighted !== null) nets(); // fail here, not in the middle of painting

    hook(app.viewer, (document, painter, name) => {
      const keys = HIGHLIGHTED[name];
      if (!keys) return;
      let path; // the same for everything this painter draws
      const paint = painter.paint;
      painter.paint = function (layer, item, ...rest) {
        const key = hasColors || highlighted !== null ? keyOf(name, item) : undefined;
        const found = key && nets().items.get(`${(path ??= sheetPath())} ${key}`);
        const theme = document.theme;
        let color;
        if (found?.net && highlighted?.has(found.net)) color = theme.brightened;
        else if (found && WIRED[name]) {
          const own = found.color ?? classes.schematicColor(found.net);
          color = own && toColor(theme[keys[0]], own);
        }
        if (!color) return paint.call(this, layer, item, ...rest);
        document.theme = Object.create(theme, Object.fromEntries(keys.map((k) => [k, { value: color }])));
        try { return paint.call(this, layer, item, ...rest); } finally { document.theme = theme; }
      };
    });
    return hasColors || highlighted !== null;
  }

  function setHighlight(net) {
    highlight(net ? [net] : []);
  }

  /** Highlight nets on every sheet; none clears. */
  function highlight(nets) {
    if (!shown || (!nets.length && highlighted === null)) return;
    if (nets.length === highlighted?.size && nets.every((n) => highlighted.has(n))) return;
    if (nets.length) shown.nets(); // fail before anything is painted
    highlighted = nets.length ? new Set(nets) : null;
    shown.app.viewer.paint();
    shown.app.viewer.draw();
    globalThis.KicadClasses.changed(nets);
  }

  /** All nets of the project with their classes. */
  function trace() {
    const { items } = shown.nets();
    return { classes: shown.classes, nets: [...items.values()].map((i) => i.net).filter(Boolean) };
  }

  /** Bring a net into view, going to another sheet when it is not on this one. */
  function reveal(net) {
    const { items, sheets } = shown.nets();
    const { app } = shown;
    const on = (path) => [...items].filter(([k, i]) => i.net === net && k.startsWith(`${path} `)).map(([, i]) => i);
    const here = on(shown.sheetPath());
    if (here.length) {
      const { camera } = app.viewer.viewport, view = camera.bbox;
      const inside = (p) => p.x > view.x && p.x < view.x + view.w && p.y > view.y && p.y < view.y + view.h;
      if (here.some((i) => inside(i.a) || inside(i.b))) return;
      camera.center.set((here[0].a.x + here[0].b.x) / 2, (here[0].a.y + here[0].b.y) / 2);
      return app.viewer.draw();
    }
    const first = sheets.find((s) => on(s.path).length);
    const page = first && [...app.project.pages()].find((p) => p.sheet_path === first.path);
    if (page) app.project.set_active_page(page.project_path);
  }

  /** Highlight the net under a point of the schematic on screen; nothing there clears it. */
  function highlightAt(point, reach) {
    if (!shown) return;
    const path = shown.sheetPath();
    const { items, netAt } = shown.nets();
    let net = netAt(path, point, reach);
    // The body of a power symbol belongs to its net too.
    if (!net) {
      for (const layer of shown.app.viewer.layers.in_order()) {
        for (const [item, box] of layer.bboxes) {
          if (point.x < box.x || point.x > box.x + box.w || point.y < box.y || point.y > box.y + box.h) continue;
          if (item?.lib_symbol) net ??= items.get(`${path} ${item.uuid} Value`)?.net;
        }
      }
    }
    setHighlight(net || null);
  }

  function board(app, project) {
    const classes = new NetClasses(project.net_settings);
    const nameOf = (item) => {
      const net = item.net?.number ?? item.net;
      return net > 0 ? app.viewer.document.get_netname_by_number(net) : undefined;
    };
    hook(app.viewer, (document, painter, name) => {
      if (!COPPER.has(name)) return;
      const paint = painter.paint;
      painter.paint = function (layer, item, ...rest) {
        const net = COPPER_LAYER.test(layer.name) ? nameOf(item) : undefined;
        const color = net && classes.boardColor(net);
        if (!color) return paint.call(this, layer, item, ...rest);
        const own = layer.color;
        layer.color = toColor(own, color, own.a);
        try { return paint.call(this, layer, item, ...rest); } finally { layer.color = own; }
      };
    });
  }

  /**
   * Returns whether the viewer has to be painted again. `same` = the same file after a reload.
   * Colours never prevent a file from opening.
   */
  function install(app, project, files, same) {
    shown = null;
    if (!same) highlighted = null;
    globalThis.KicadClasses.changed(highlighted ?? []);
    try {
      if (app.localName === "kc-board-app") {
        if (project?.net_color_mode !== ALL_COPPER || !new NetClasses(project.net_settings).hasColors) return false;
        board(app, project);
        return true;
      }
      const source = project?.files ?? files;
      return schematic(app, project, new Map(source.map((f) => [f.name, f.text])), files[0].name);
    } catch (e) {
      highlighted = null;
      console.error("Net class colours are not available:", e);
      return false;
    }
  }

  globalThis.KicadColors = { hook, install, highlight, highlightAt, reveal, trace, clearHighlight: () => setHighlight(null) };
})();
