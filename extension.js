"use strict";
const vscode = require("vscode");
const fs = require("fs/promises");
const path = require("path");
const crypto = require("crypto");
const { sheetFiles, readParents } = require("./media/convert.js");
const { decode } = require("./media/csv.js");
const { candidates, expandHome, isPossible, projectFolder } = require("./models/find.js");
const { ModelLoader, sizeOf } = require("./models/load.js");

const VIEW_TYPE = "kicadViewer.view";
const TABLE_TYPE = "kicadViewer.table";
const RELOAD_DELAY_MS = 300;
const MODEL_FOLDERS = "modelFolders"; // of the setting kicadViewer.modelFolders
const MAX_MODELS_SIZE = 800e6; // bytes of triangles for one board

class Provider {
  constructor(context, loader) {
    this.isTable = !loader; // CSV rather than a KiCad file
    this.loader = loader; // of 3D models
    this.media = vscode.Uri.joinPath(context.extensionUri, "media");
  }

  openCustomDocument(uri) {
    return { uri, dispose() {} };
  }

  async resolveCustomEditor(document, panel) {
    const { webview } = panel;
    let watchers = new Map();
    let timer;
    let generation = 0;

    const send = async () => {
      const current = ++generation;
      try {
        if (this.isTable) {
          watch([document.uri]);
          const table = decode(await vscode.workspace.fs.readFile(document.uri));
          if (current === generation) await webview.postMessage({ type: "table", ...table });
          return;
        }
        const { files, uris, project } = await collect(document.uri);
        if (current !== generation) return;
        watch(uris);
        await webview.postMessage({ type: "files", files, project });
      } catch (e) {
        if (current === generation) {
          await webview.postMessage({ type: "error", message: String(e?.message ?? e) });
        }
      }
    };

    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(send, RELOAD_DELAY_MS);
    };

    // Watch exactly the files on screen: the document, its sub-sheets and project settings.
    const watch = (uris) => {
      const next = new Map();
      for (const uri of uris) {
        const key = uri.toString();
        let watcher = watchers.get(key);
        if (!watcher) {
          const name = path.posix.basename(uri.path).replace(/[[\]{}*?]/g, "[$&]");
          watcher = vscode.workspace.createFileSystemWatcher(
            new vscode.RelativePattern(vscode.Uri.joinPath(uri, ".."), name));
          watcher.onDidChange(schedule);
          watcher.onDidCreate(schedule);
        }
        watchers.delete(key);
        next.set(key, watcher);
      }
      for (const old of watchers.values()) old.dispose();
      watchers = next;
    };

    let listing = 0; // a folder on a slow network must not bring back an older list
    const sendFolders = async () => {
      if (!this.loader) return;
      const own = ++listing;
      const folders = await Promise.all(modelFolders().map(async (folder) => (
        { folder, exists: await fs.stat(expandHome(folder.trim())).then((s) => s.isDirectory(), () => false) })));
      if (own === listing) webview.postMessage({ type: "model-folders", folders });
    };
    let request = 0; // of 3D models; a new one replaces the one before
    const messages = webview.onDidReceiveMessage((m) => {
      if (m?.type === "ready") { send(); sendFolders(); }
      if (m?.type === "models") {
        const own = ++request;
        sendModels(this.loader, document.uri, m, webview, () => own === request);
      }
      if (m?.type === "models-stop") request++;
      if (m?.type === "choose-models") chooseModelFolder();
      if (m?.type === "remove-models") storeModelFolders(modelFolders().filter((f) => f !== m.folder));
    });
    const settings = vscode.workspace.onDidChangeConfiguration((e) => {
      if (!this.loader || !e.affectsConfiguration(`kicadViewer.${MODEL_FOLDERS}`)) return;
      sendFolders();
      webview.postMessage({ type: "models-changed" });
    });
    panel.onDidDispose(() => {
      generation++;
      request++;
      listing++;
      settings.dispose();
      clearTimeout(timer);
      for (const w of watchers.values()) w.dispose();
      watchers.clear();
      messages.dispose();
    });

    webview.options = { enableScripts: true, localResourceRoots: [this.media] };
    webview.html = html(webview, this.media, this.isTable ? TABLE_PAGE : VIEWER_PAGE);
  }
}

const read = async (uri) => new TextDecoder().decode(await vscode.workspace.fs.readFile(uri));

/** Read a schematic and every sub-sheet it refers to; names are relative to `base`. */
async function readSheets(base, root) {
  const files = [{ name: root, text: await read(vscode.Uri.joinPath(base, root)) }];
  const uris = [vscode.Uri.joinPath(base, root)];
  const seen = new Set([root]);
  for (let i = 0; i < files.length; i++) {
    const dir = path.posix.dirname(files[i].name);
    for (const sheet of sheetFiles(files[i].text)) {
      const name = path.posix.join(dir, sheet.replace(/\\/g, "/"));
      if (!name.endsWith(".kicad_sch") || seen.has(name)) continue;
      seen.add(name);
      const sub = vscode.Uri.joinPath(base, name);
      uris.push(sub); // watched even when missing, so it appears once created
      try {
        files.push({ name, text: await read(sub) });
      } catch {
        // A missing sheet must not prevent the rest from opening.
      }
    }
  }
  return { files, uris };
}

/** Read a symbol library and the files with the parents of its symbols. */
async function readLibrary(base, uri) {
  const files = [{ name: path.posix.basename(uri.path), text: await read(uri) }];
  const uris = [uri];
  try {
    files.push(...await readParents(files[0].text, async (name) => {
      const parent = vscode.Uri.joinPath(base, name);
      uris.push(parent); // watched even when missing, so it appears once created
      try { return await read(parent); } catch { return undefined; }
    }));
  } catch {
    // An incomplete file: the viewer tells the reason.
  }
  return { files, uris };
}

/** Read what is needed to show the document. */
async function collect(uri) {
  const base = vscode.Uri.joinPath(uri, "..");
  const root = path.posix.basename(uri.path);
  const isSchematic = root.endsWith(".kicad_sch");
  if (root.endsWith(".kicad_sym")) return readLibrary(base, uri);
  const { files, uris } = isSchematic ? await readSheets(base, root)
    : { files: [{ name: root, text: await read(uri) }], uris: [uri] };
  if (!isSchematic && !root.endsWith(".kicad_pcb")) return { files, uris };

  let project;
  try {
    project = await readProject(base, root, isSchematic);
  } catch {
    // Net class colours are an extra: the file opens without them.
  }
  const watched = new Map([...uris, ...(project?.uris ?? [])].map((u) => [u.toString(), u]));
  return { files, uris: [...watched.values()], project: project?.data };
}

/** Find the project of a file: the one with its name, else the only one here or in a parent folder. */
async function readProject(base, root, isSchematic) {
  const levels = isSchematic ? 3 : 1; // sub-sheets may live in sub-folders of the project
  let opened = root;
  for (let dir = base, i = 0; i < levels; i++) {
    const names = (await vscode.workspace.fs.readDirectory(dir)).map(([n]) => n).filter((n) => n.endsWith(".kicad_pro"));
    const own = opened.replace(/\.[^.]+$/, ".kicad_pro");
    const name = names.includes(own) ? own : names.length === 1 ? names[0] : undefined;
    if (name) return readSettings(dir, name, opened, isSchematic);
    opened = `${path.posix.basename(dir.path)}/${opened}`;
    dir = vscode.Uri.joinPath(dir, "..");
  }
  return undefined;
}

async function readSettings(dir, name, opened, isSchematic) {
  const stem = name.slice(0, -".kicad_pro".length);
  const uris = [vscode.Uri.joinPath(dir, name)];
  const settings = JSON.parse(await read(uris[0]));
  const data = {
    net_settings: settings.net_settings,
    text_variables: settings.text_variables,
    bus_aliases: settings.schematic?.bus_aliases,
    bom_settings: settings.schematic?.bom_settings,
    bom_presets: settings.schematic?.bom_presets,
  };
  if (!isSchematic) {
    uris.push(vscode.Uri.joinPath(dir, `${stem}.kicad_prl`));
    try {
      data.net_color_mode = JSON.parse(await read(uris[1])).board?.net_color_mode;
    } catch {
      // No local settings yet: KiCad then colours the ratsnest only.
    }
    return { data, uris };
  }
  // Net names depend on the whole hierarchy, so a sub-sheet needs the sheets above it.
  if (opened !== `${stem}.kicad_sch`) {
    try {
      const sheets = await readSheets(dir, `${stem}.kicad_sch`);
      if (sheets.files.some((f) => f.name === opened)) {
        Object.assign(data, { files: sheets.files, root: `${stem}.kicad_sch`, opened });
        uris.push(...sheets.uris);
      }
    } catch {
      // The root schematic is missing: treat the opened sheet as the root.
    }
  }
  return { data, uris };
}

/** The setting, whatever the user has written there. */
const modelFolders = () => [vscode.workspace.getConfiguration("kicadViewer").get(MODEL_FOLDERS)].flat()
  .filter((f) => typeof f === "string" && f.trim() && isPossible(f.trim()));

/**
 * Answer a request for 3D models: { names, key, mesh } or { names, error } for each file, or { names, missing }.
 * The mesh is left out when the viewer has it, `known` lists the keys.
 */
async function sendModels(loader, uri, { id, names, known }, webview, isCurrent) {
  const post = (message) => (isCurrent() ? webview.postMessage({ type: "model", id, ...message }) : undefined);
  try {
    const places = {
      project: uri.scheme === "file" ? projectFolder(uri.fsPath) : undefined,
      folders: modelFolders().map((f) => expandHome(f.trim())),
    };
    // A board may name one file in many ways.
    const files = new Map(), missing = [];
    await Promise.all(names.map(async (name) => {
      const found = await loader.find(candidates(name, places));
      if (!found) missing.push(name);
      else if (files.has(found.key)) files.get(found.key).names.push(name);
      else files.set(found.key, { found, names: [name] });
    }));
    if (missing.length) await post({ names: missing, missing: true });
    let left = MAX_MODELS_SIZE;
    await Promise.all([...files.values()].map(async ({ found, names: same }) => {
      const { key } = found;
      try {
        if (known.includes(key)) return await post({ names: same, key });
        const mesh = await loader.read(found, () => isCurrent() && left > 0);
        left -= sizeOf(mesh);
        if (left < 0) throw new Error("There are too many models");
        await post({ names: same, key, mesh });
      } catch (e) {
        await post({ names: same, error: left > 0 ? String(e?.message ?? e) : "There are too many models" });
      }
    }));
  } catch (e) {
    await post({ names, error: String(e?.message ?? e) });
  }
}

/** Code keeps them in the settings of the user. */
async function storeModelFolders(folders) {
  try {
    await vscode.workspace.getConfiguration("kicadViewer").update(MODEL_FOLDERS, folders, vscode.ConfigurationTarget.Global);
  } catch (e) {
    vscode.window.showErrorMessage(`The folders of 3D models could not be stored in the settings: ${e?.message ?? e}`);
  }
}

async function chooseModelFolder() {
  const [folder] = await vscode.window.showOpenDialog({
    canSelectFiles: false, canSelectFolders: true, openLabel: "Use Folder", title: "Folder with 3D models",
  }) ?? [];
  const folders = modelFolders();
  if (folder && !folders.includes(folder.fsPath)) await storeModelFolders([...folders, folder.fsPath]);
}

/** Pages of the two editors. Scripts run in this order; KiCanvas is a module, so it comes after all of them. */
const VIEWER_PAGE = {
  style: "viewer.css",
  csp: (source) => `; font-src ${source}; img-src ${source} data: blob:`,
  scripts: ["common.js", "convert.js", "board-view.js", "board-net.js", "panel.js", "objects.js", "symbols.js", "origin.js", "bom.js", "bom-panel.js",
    "controls.js", "themes.js", "nets.js", "classes.js", "colors.js", "scene3d.js", "view3d.js", "viewer.js", "kicanvas.js"],
  body: `<aside id="side" hidden><input id="search" type="search" placeholder="Search symbols"><div id="list" role="listbox" tabindex="0"></div></aside>
<div id="stage"></div>
<div id="message">Loading…</div>`,
};
const TABLE_PAGE = {
  style: "csv.css",
  csp: () => "",
  scripts: ["common.js", "convert.js", "bom.js", "csv.js", "csv-view.js"],
  body: `<div id="message">Loading…</div>
<div id="scroll"><div id="grid"><div id="head"></div><div id="body"><div id="lines"></div></div><div id="marker" hidden></div></div></div>
<div id="bar"><input id="filter" type="search" placeholder="Filter rows"><select id="delimiter" title="Delimiter"></select><span id="status"></span></div>`,
};

function html(webview, media, page) {
  const nonce = crypto.randomBytes(16).toString("hex");
  const url = (f) => webview.asWebviewUri(vscode.Uri.joinPath(media, f));
  const csp = `default-src 'none'; script-src 'nonce-${nonce}'; style-src ${webview.cspSource} 'unsafe-inline'${page.csp(webview.cspSource)}`;
  const scripts = page.scripts.map((f) => `<script nonce="${nonce}"${f === "kicanvas.js" ? ' type="module"' : ""} src="${url(f)}"></script>`);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<link rel="stylesheet" href="${url(page.style)}">
</head>
<body>
${page.body}
${scripts.join("\n")}
</body>
</html>`;
}

exports.activate = (context) => {
  const loader = new ModelLoader();
  context.subscriptions.push(loader);
  context.subscriptions.push(vscode.window.registerCustomEditorProvider(
    VIEW_TYPE, new Provider(context, loader),
    { webviewOptions: { retainContextWhenHidden: true }, supportsMultipleEditorsPerDocument: true }));
  context.subscriptions.push(vscode.window.registerCustomEditorProvider(
    TABLE_TYPE, new Provider(context),
    { webviewOptions: { retainContextWhenHidden: true }, supportsMultipleEditorsPerDocument: true }));
};
