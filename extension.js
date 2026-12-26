"use strict";
const vscode = require("vscode");
const path = require("path");
const crypto = require("crypto");
const { sheetFiles } = require("./media/convert.js");
const { decode } = require("./media/csv.js");

const VIEW_TYPE = "kicadViewer.view";
const TABLE_TYPE = "kicadViewer.table";
const RELOAD_DELAY_MS = 300;

class Provider {
  constructor(context, isTable = false) {
    this.isTable = isTable; // CSV rather than a KiCad file
    this.media = vscode.Uri.joinPath(context.extensionUri, "media");
  }

  openCustomDocument(uri) {
    return { uri, dispose() {} };
  }

  async resolveCustomEditor(document, panel) {
    const { webview } = panel;
    const disposables = [];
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

    disposables.push(webview.onDidReceiveMessage((m) => {
      if (m?.type === "ready") send();
    }));
    panel.onDidDispose(() => {
      generation++;
      clearTimeout(timer);
      for (const w of watchers.values()) w.dispose();
      watchers.clear();
      for (const d of disposables) d.dispose();
    });

    webview.options = { enableScripts: true, localResourceRoots: [this.media] };
    webview.html = (this.isTable ? tableHtml : html)(webview, this.media);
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

/** Read what is needed to show the document. */
async function collect(uri) {
  const base = vscode.Uri.joinPath(uri, "..");
  const root = path.posix.basename(uri.path);
  const isSchematic = root.endsWith(".kicad_sch");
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

function html(webview, media) {
  const nonce = crypto.randomBytes(16).toString("hex");
  const url = (f) => webview.asWebviewUri(vscode.Uri.joinPath(media, f));
  const csp = [
    "default-src 'none'",
    `script-src 'nonce-${nonce}'`,
    `style-src ${webview.cspSource} 'unsafe-inline'`,
    `font-src ${webview.cspSource}`,
    `img-src ${webview.cspSource} data: blob:`,
  ].join("; ");
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<link rel="stylesheet" href="${url("viewer.css")}">
</head>
<body>
<aside id="side" hidden><input id="search" type="search" placeholder="Search symbols"><div id="list" role="listbox" tabindex="0"></div></aside>
<div id="stage"></div>
<div id="message">Loading…</div>
<script nonce="${nonce}" src="${url("convert.js")}"></script>
<script nonce="${nonce}" src="${url("board-view.js")}"></script>
<script nonce="${nonce}" src="${url("board-net.js")}"></script>
<script nonce="${nonce}" src="${url("panel.js")}"></script>
<script nonce="${nonce}" src="${url("bom.js")}"></script>
<script nonce="${nonce}" src="${url("bom-panel.js")}"></script>
<script nonce="${nonce}" src="${url("controls.js")}"></script>
<script nonce="${nonce}" src="${url("themes.js")}"></script>
<script nonce="${nonce}" src="${url("nets.js")}"></script>
<script nonce="${nonce}" src="${url("classes.js")}"></script>
<script nonce="${nonce}" src="${url("colors.js")}"></script>
<script nonce="${nonce}" src="${url("viewer.js")}"></script>
<script nonce="${nonce}" type="module" src="${url("kicanvas.js")}"></script>
</body>
</html>`;
}

function tableHtml(webview, media) {
  const nonce = crypto.randomBytes(16).toString("hex");
  const url = (f) => webview.asWebviewUri(vscode.Uri.joinPath(media, f));
  const csp = `default-src 'none'; script-src 'nonce-${nonce}'; style-src ${webview.cspSource} 'unsafe-inline'`;
  const scripts = ["convert.js", "bom.js", "csv.js", "csv-view.js"].map((f) => `<script nonce="${nonce}" src="${url(f)}"></script>`);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<link rel="stylesheet" href="${url("csv.css")}">
</head>
<body>
<div id="message">Loading…</div>
<div id="scroll"><div id="grid"><div id="head"></div><div id="body"><div id="lines"></div></div><div id="marker" hidden></div></div></div>
<div id="bar"><input id="filter" type="search" placeholder="Filter rows"><select id="delimiter" title="Delimiter"></select><span id="status"></span></div>
${scripts.join("\n")}
</body>
</html>`;
}

exports.activate = (context) => {
  context.subscriptions.push(vscode.window.registerCustomEditorProvider(
    VIEW_TYPE, new Provider(context),
    { webviewOptions: { retainContextWhenHidden: true }, supportsMultipleEditorsPerDocument: true }));
  context.subscriptions.push(vscode.window.registerCustomEditorProvider(
    TABLE_TYPE, new Provider(context, true),
    { webviewOptions: { retainContextWhenHidden: true }, supportsMultipleEditorsPerDocument: true }));
};
exports._test = { Provider };
