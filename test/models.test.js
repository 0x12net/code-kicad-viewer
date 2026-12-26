"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const zlib = require("zlib");
const { candidates, expandHome, isPossible, projectFolder } = require("../models/find.js");
const { ModelLoader, sizeOf } = require("../models/load.js");

const CUBE = path.join(__dirname, "cube.step");
const places = { project: "/p", folders: ["/mine", "/kicad"] };
const unix = (files) => files.map((f) => f.replace(/\\/g, "/"));

function folder(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "models-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("models are searched in the folders of the setting only", () => {
  const of = (name) => unix(candidates(name, places));
  assert.deepEqual(of("${KICAD10_3DMODEL_DIR}/R.3dshapes/a.step"), ["/mine/R.3dshapes/a.step", "/kicad/R.3dshapes/a.step", "/mine/a.step", "/kicad/a.step"]);
  assert.deepEqual(of("${X12}/a.step"), ["/mine/a.step", "/kicad/a.step"]);
  assert.deepEqual(of("R.3dshapes\\a.step").slice(0, 2), ["/mine/R.3dshapes/a.step", "/kicad/R.3dshapes/a.step"]);
  assert.deepEqual(candidates("${X12}/a.step", { project: "/p", folders: [] }), []);
  // These name their place.
  assert.deepEqual(of("${KIPRJMOD}/lib/a.stp").slice(0, 2), ["/p/lib/a.stp", "/mine/lib/a.stp"]);
  assert.deepEqual(of("/other/R.3dshapes/a.step").slice(0, 2), ["/other/R.3dshapes/a.step", "/mine/R.3dshapes/a.step"]);
});

test("the default folders are those of KiCad, each for its system", () => {
  const { default: folders } = require("../package.json").contributes.configuration.properties["kicadViewer.modelFolders"];
  const on = (platform) => folders.filter((f) => isPossible(f, platform));
  assert.equal(on("linux").length, 4);
  assert.deepEqual(on("win32"), ["C:\\Program Files\\KiCad\\10.0\\share\\kicad\\3dmodels"]);
  for (const own of ["\\\\nas\\kicad", "//nas/kicad", "~/models", "~\\models", "D:/models"]) assert.ok(isPossible(own, "win32"), own);
  assert.ok(on("darwin").includes("/Applications/KiCad/KiCad.app/Contents/SharedSupport/3dmodels"));
  assert.equal(expandHome("~/m", "/home/$&"), "/home/$&/m");
});

test("for a VRML model the STEP file beside it is used", () => {
  assert.deepEqual(unix(candidates("${X12}/a.wrl", { folders: ["/x12"] })), ["/x12/a.step", "/x12/a.stp", "/x12/a.stpz"]);
});

test("a board cannot make the viewer open other computers or other kinds of files", () => {
  for (const name of ["/net/host/a.step", "/x/../net/host/a.step", "//host/share/a.step", "\\\\host\\share\\a.step", "http://host/a.step", "kicad-embed://a.step", "/etc/passwd", ""]) {
    assert.deepEqual(candidates(name, { ...places, folders: [] }), [], name);
  }
  assert.ok(!candidates("${KIPRJMOD}/../net/host/a.step", places).some((f) => f.startsWith("/net/")));
});

test("the project of a footprint is the nearest one above it", (t) => {
  const dir = folder(t), lib = path.join(dir, "lib.pretty");
  fs.mkdirSync(lib);
  assert.equal(projectFolder(path.join(lib, "a.kicad_mod")), lib);
  fs.writeFileSync(path.join(dir, "a.kicad_pro"), "{}");
  assert.equal(projectFolder(path.join(lib, "a.kicad_mod")), dir);
});

test("a STEP file becomes triangles, also when compressed, and is read once", async (t) => {
  const loader = new ModelLoader({ threads: 1 });
  t.after(() => loader.dispose());
  const dir = folder(t), packed = path.join(dir, "cube.stpz"), broken = path.join(dir, "broken.step");
  fs.writeFileSync(packed, zlib.gzipSync(fs.readFileSync(CUBE)));
  fs.writeFileSync(broken, "not a model");
  assert.equal(await loader.find([path.join(dir, "none.step"), dir]), undefined);
  const found = await loader.find([path.join(dir, "none.step"), CUBE]);
  const [mesh, again, other, failed] = await Promise.all([loader.read(found), loader.read(found),
    loader.find([packed]).then((f) => loader.read(f)), loader.find([broken]).then((f) => loader.read(f)).catch((e) => e)]);
  assert.equal(mesh, again);
  assert.equal(mesh.indices.length, 12 * 3);
  const xs = [...mesh.positions].filter((_, i) => i % 3 === 0);
  assert.equal(Math.max(...xs) - Math.min(...xs), 10);
  assert.equal(mesh.colors.length, mesh.positions.length / 3 * 4);
  assert.deepEqual(other.indices, mesh.indices);
  assert.match(failed.message, /Not a STEP file/);
});

test("a request that is given up does not fail another one for the same file", async (t) => {
  const loader = new ModelLoader({ threads: 1 });
  t.after(() => loader.dispose());
  const dir = folder(t), other = path.join(dir, "other.step");
  fs.copyFileSync(CUBE, other);
  const [first, second] = [await loader.find([CUBE]), await loader.find([other])];
  let wanted = true;
  const busy = loader.read(first); // takes the only thread
  const gone = loader.read(second, () => wanted), stays = loader.read(second, () => true);
  wanted = false;
  assert.equal((await stays).indices.length, 36);
  await Promise.all([busy, gone]);
});

test("a full cache forgets the oldest models only", async (t) => {
  const dir = folder(t), files = ["a", "b", "c"].map((n) => path.join(dir, `${n}.step`));
  for (const f of files) fs.copyFileSync(CUBE, f);
  const probe = new ModelLoader({ threads: 1 });
  const one = sizeOf(await probe.read(await probe.find([CUBE])));
  probe.dispose();
  const loader = new ModelLoader({ threads: 1, maxCache: 2 * one });
  t.after(() => loader.dispose());
  for (const f of files) await loader.read(await loader.find([f]));
  assert.deepEqual([...loader.cache.keys()].map((k) => path.basename(k.split("|")[0])), ["b.step", "c.step"]);
  assert.equal(loader.size, 2 * one);
});

test("closing the editor ends the work at once", async () => {
  const loader = new ModelLoader({ threads: 1 });
  const found = await loader.find([CUBE]);
  const running = assert.rejects(loader.read(found)), waiting = assert.rejects(loader.read({ ...found, key: "another" }));
  setTimeout(() => loader.dispose(), 30);
  await Promise.all([running, waiting]);
  assert.equal(loader.idle.length + loader.busy.size, 0);
});

test("a model that takes too long is given up, and what is not wanted is not read", async (t) => {
  const loader = new ModelLoader({ threads: 1, timeLimit: 1 });
  t.after(() => loader.dispose());
  const found = await loader.find([CUBE]);
  await assert.rejects(loader.read(found), /takes too long/);
  await assert.rejects(loader.read(found, () => false), /Not needed/);
  assert.equal(loader.free, 1);
});
