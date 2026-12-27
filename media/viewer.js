"use strict";
(() => {
  const vscode = acquireVsCodeApi();
  const convert = globalThis.KicadConvert;
  const $ = (id) => document.getElementById(id);
  const stage = $("stage"), message = $("message"), side = $("side"), search = $("search"), list = $("list");

  let current = null; // { embed, app, key }
  let pending = null;
  let symbols = null; // of the opened file, name -> source
  let library = null; // the same and their parents from other files
  let selected = vscode.getState()?.symbol;

  const say = (text) => { message.textContent = text ?? ""; message.hidden = !text; };
  const fail = (e) => {
    pending?.remove();
    pending = null;
    if (symbols && !current) side.hidden = false; // another symbol can still be chosen
    say(`Cannot display this file.\n${e?.message ?? e}`);
  };

  const findApp = (embed) =>
    [...(embed.shadowRoot?.querySelectorAll("kc-board-app, kc-schematic-app") ?? [])][0];
  const frame = () => new Promise((r) => setTimeout(r, 16));

  async function until(check, embed) {
    for (;;) {
      if (embed !== pending) return undefined; // replaced or failed
      const value = check();
      if (value) return value;
      await frame();
    }
  }

  /** Painting again, for example in another theme, makes new layers: carry over what is hidden or highlighted. */
  function keepLayers(viewer) {
    const paint = viewer.paint;
    let painted = viewer.document;
    viewer.paint = function () {
      // Read it first: painting empties the old set of layers.
      const before = this.document !== painted ? [] : [...(this.layers?.in_order() ?? [])]
        .map(({ name, visible, highlighted }) => ({ name, visible, highlighted }));
      paint.call(this);
      painted = this.document;
      for (const layer of before) {
        const now = this.layers.by_name(layer.name);
        if (!now) continue;
        now.highlighted = layer.highlighted;
        // Other names with a colon are derived layers that follow the real ones.
        if (!layer.name.startsWith(":") || layer.name === ":DrawingSheet") now.visible = layer.visible;
      }
      if (before.length) this.paint_selected();
    };
  }

  /** Draw documents; `view` frames a part of the sheet and hides the sheet border, `origins` are marked. */
  async function show(files, { view, origins, key, project }) {
    pending?.remove();
    const isSchematic = files[0].name.endsWith(".kicad_sch");
    globalThis.KicadClasses.prepare(project, key);
    globalThis.KicadBom.prepare(!view && isSchematic ? files : null, project, key);
    const embed = document.createElement("kicanvas-embed");
    embed.className = "pending";
    embed.setAttribute("controls", "full");
    embed.setAttribute("controlslist", "nodownload nooverlay");
    for (const { name, text } of files) {
      const source = document.createElement("kicanvas-source");
      source.setAttribute("name", name);
      source.textContent = text;
      embed.append(source);
    }
    pending = embed;
    stage.append(embed);

    const app = await until(() => findApp(embed), embed);
    const loadedPage = (page) => {
      const v = app.viewer;
      return v?.document && v.document === page?.document && v.viewport?.width;
    };
    if (!app || !(await until(() => app.project?.active_page && loadedPage(app.project.active_page), embed))) return;
    await app.viewer.loaded;
    // A single symbol has no nets.
    const repaint = [
      globalThis.KicadBoardView.install(app), // first, so that net class colours apply to it
      globalThis.KicadObjects.install(app),
      view && isSchematic && globalThis.KicadSymbols.install(app),
      !view && globalThis.KicadColors.install(app, project, files, current?.key === key),
      !view && globalThis.KicadPanel.install(app),
    ].some(Boolean);

    // After a save, stay on the same sheet and at the same place.
    const keep = current?.key === key ? current.app : null;
    const pagePath = keep?.project.active_page?.project_path;
    if (pagePath && pagePath !== app.project.active_page.project_path && app.project.page_by_path(pagePath)) {
      app.project.set_active_page(pagePath);
      const page = app.project.page_by_path(pagePath);
      if (!(await until(() => loadedPage(page), embed))) return;
    }
    let focused; // in the list, before it was hidden
    if (view && isSchematic) {
      const inUse = !current && !side.hidden; // no symbol could be shown so far
      if (inUse) {
        focused = document.activeElement;
        side.hidden = true; // it moves into the side bar, so frame the symbol without it
      }
      globalThis.KicadSymbols.arrange(app, current?.app, globalThis.KicadSymbols.firstPanel(symbols.size, inUse));
    } else if (view) globalThis.KicadSymbols.openPanel(app, current?.app);
    await frame();
    await frame();
    if (embed !== pending) return;

    const { viewer } = app;
    keepLayers(viewer);
    globalThis.KicadBoardNet.install(app, Boolean(keep));
    if (origins) globalThis.KicadOrigin.install(app, origins); // last, to be on top of a highlighted net
    if (repaint) viewer.paint();
    const camera = viewer.viewport.camera;
    if (view) {
      const sheet = viewer.layers.by_name(":DrawingSheet");
      if (sheet) sheet.visible = false;
      const box = camera.bbox;
      Object.assign(box, view);
      camera.bbox = box;
      const bounds = camera.bbox;
      Object.assign(bounds, view);
      viewer.viewport.bounds = bounds;
    } else if (viewer.document.edge_cuts_bbox?.w > 0) {
      viewer.zoom_to_board();
    }
    if (keep) {
      for (const layer of viewer.layers.in_order()) {
        const before = keep.viewer.layers.by_name(layer.name);
        // Names with a colon are derived layers that follow the real ones.
        if (before && !layer.name.startsWith(":")) layer.visible = before.visible;
      }
      const old = keep.viewer.viewport.camera;
      camera.center.set(old.center.x, old.center.y);
      camera.zoom = old.zoom;
      if (old.flipped !== camera.flipped) viewer.flip_view(); // texts have to turn as well
    }
    viewer.draw();
    const old = current?.embed;
    current = { embed, app, key };
    pending = null;
    embed.classList.remove("pending");
    // While the old one is still there: the list keeps its focus and place.
    if (view && isSchematic) globalThis.KicadSymbols.attach(app, side, focused);
    old?.remove();
    // The place of a symbol or footprint shown alone means nothing.
    if (view) globalThis.KicadPanel.attachSingle(app);
    else globalThis.KicadPanel.attach(app);
    globalThis.KicadPanel.attachFlip(app);
    globalThis.KicadObjects.attach(app);
    globalThis.KicadBom.attach(app);
    globalThis.KicadControls.attach({ app, view, same: Boolean(keep) });
    globalThis.KicadView3d.attach(app, key, view);
    say();
    document.body.dataset.shown = key;
  }

  function renderList() {
    const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
    const names = [...symbols.keys()].filter((n) => words.every((w) => n.toLowerCase().includes(w)));
    list.replaceChildren(...names.map((name) => {
      const row = document.createElement("div");
      row.textContent = row.title = name;
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", String(name === selected));
      return row;
    }));
  }

  function select(name) {
    selected = name;
    vscode.setState({ symbol: name });
    for (const row of list.children) {
      const on = row.textContent === name;
      row.setAttribute("aria-selected", String(on));
      if (on) row.scrollIntoView({ block: "nearest" });
    }
    const { text, view, origins } = convert.wrapSymbol(library, name);
    return show([{ name: "symbol.kicad_sch", text }], { view, origins, key: `symbol:${name}` });
  }

  function open(files, project) {
    const { name, text } = files[0];
    const ext = name.slice(name.lastIndexOf(".") + 1);
    if (ext === "kicad_sym") {
      const own = convert.indexSymbols(text);
      library = new Map([...files.slice(1).flatMap((f) => [...convert.indexSymbols(f.text)]), ...own]);
      symbols = own;
      if (!symbols.has(selected)) selected = symbols.keys().next().value;
      renderList();
      if (selected === undefined) return say("This library has no symbols.");
      return select(selected);
    }
    if (ext === "kicad_mod") {
      const board = convert.wrapFootprint(text);
      return show([{ name: "footprint.kicad_pcb", text: board.text }], { view: board.view, origins: board.origins, key: name });
    }
    const adapt = ext === "kicad_pcb" ? convert.adaptBoard : convert.adaptSchematic;
    return show(files.map((f) => ({ name: f.name, text: adapt(convert.checkComplete(f.text)) })), { key: name, project });
  }

  globalThis.KicadView3d.connect((message) => vscode.postMessage(message));

  const guard = async (fn) => { try { await fn(); } catch (e) { fail(e); } };

  search.addEventListener("input", renderList);
  list.addEventListener("click", (e) => {
    if (e.target.parentElement === list) guard(() => select(e.target.textContent));
  });
  list.addEventListener("keydown", (e) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const rows = [...list.children];
    const next = rows[rows.findIndex((r) => r.textContent === selected) + step];
    if (next) guard(() => select(next.textContent));
  });

  // KiCanvas parses asynchronously and reports a bad file only as an unhandled rejection.
  window.addEventListener("unhandledrejection", (e) => { if (pending) fail(e.reason); });
  window.addEventListener("message", ({ data }) => {
    if (data?.type === "files") guard(() => open(data.files, data.project));
    if (data?.type === "error") fail(data.message);
    globalThis.KicadView3d.receive(data);
  });
  window.addEventListener("load", () => vscode.postMessage({ type: "ready" }));
})();
