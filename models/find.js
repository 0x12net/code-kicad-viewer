// Where the 3D models of footprints are: in the folders of the setting kicadViewer.modelFolders.
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");

const STEP = /\.(step|stp|stpz|step\.gz|stp\.gz)$/i;
const VRML = /\.(wrl|wrz)$/i; // KiCad keeps a STEP file of the same name beside it

const list = (dir) => { try { return fs.readdirSync(dir); } catch { return []; } };

const expandHome = (folder, home = os.homedir()) => folder.replace(/^~(?=$|[\\/])/, () => home);

/** Whether a folder can be on this system at all: the default list has those of every system. */
function isPossible(folder, platform = process.platform) {
  if (platform === "win32") return !/^\/(?!\/)|\/share\/flatpak\//.test(folder);
  return !/^[a-z]:[\\/]/i.test(folder) && (platform === "darwin" || !folder.startsWith("/Applications/"));
}

/**
 * Files that may hold a model, the best first. A path that names its place, absolute or in the folder `project`,
 * is tried as it is. The variables of other paths are not looked up: what follows them is searched in `folders`.
 */
function candidates(name, { project, folders = [] }) {
  const file = name.replace(/\\/g, "/");
  // Boards are untrusted: a path of another computer would make Windows connect to it.
  if (file.startsWith("//") || /^[a-z][\w+.-]+:\/\//i.test(file)) return [];
  const names = STEP.test(file) ? [file] : VRML.test(file) ? ["step", "stp", "stpz"].map((e) => file.replace(VRML, `.${e}`)) : [];
  const elsewhere = /^\/(net|Network)\//i; // where an automounter connects to the computer named next
  const trusted = [project, ...folders].some((f) => f && elsewhere.test(f));
  return [...new Set(names.flatMap((n) => {
    const [, variable, inside] = /^\$[{(]([^})]+)[})]\/*(.*)$/.exec(n) ?? /^:([^:]+):\/*(.*)$/.exec(n) ?? [];
    const absolute = /^(\/|[a-z]:\/)/i.test(n);
    // What comes after the root of a library: "Resistor_SMD.3dshapes/R_0402.step".
    const rest = inside ?? (absolute ? /[^/]+\.3dshapes\/.*$/i.exec(n)?.[0] ?? path.posix.basename(n) : n);
    return [
      absolute && n,
      variable === "KIPRJMOD" && project && path.join(project, rest),
      ...folders.map((f) => path.join(f, rest)),
      ...folders.map((f) => path.join(f, path.posix.basename(n))),
    ].filter((f) => f && (trusted || !elsewhere.test(path.posix.normalize(f))));
  }))];
}

/** The folder of the project a file belongs to, ${KIPRJMOD} in KiCad: the nearest one with a .kicad_pro. */
function projectFolder(file) {
  const own = path.dirname(file);
  for (let dir = own, i = 0; i < 4; i++, dir = path.dirname(dir)) {
    if (list(dir).some((n) => n.endsWith(".kicad_pro"))) return dir;
  }
  return own;
}

module.exports = { candidates, expandHome, isPossible, projectFolder };
