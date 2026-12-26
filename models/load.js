// Reads 3D models: a few threads at once, each file once.
"use strict";
const fs = require("fs/promises");
const os = require("os");
const path = require("path");
const zlib = require("zlib");
const { promisify } = require("util");
const { Worker } = require("worker_threads");

const gunzip = promisify(zlib.gunzip);
const MAX_FILE = 200e6, MAX_CACHE = 300e6; // bytes
const TIME_LIMIT_MS = 60000;
const IDLE_MS = 30000; // a thread takes some 100 MB, so it does not stay

const sizeOf = (mesh) => Object.values(mesh).reduce((sum, a) => sum + a.byteLength, 0);

class ModelLoader {
  constructor({ threads = Math.max(1, Math.min(3, os.cpus().length - 1)), timeLimit = TIME_LIMIT_MS, maxCache = MAX_CACHE } = {}) {
    this.free = threads;
    this.timeLimit = timeLimit;
    this.maxCache = maxCache;
    this.disposed = false;
    this.busy = new Set(); // workers
    this.waiting = []; // of a thread
    this.idle = []; // { worker, timer }
    this.cache = new Map(); // key -> { mesh: promise, bytes, callers }, the last used at the end
    this.size = 0;
  }

  /** The first of the files that exists: { file, key }, where the key changes with the file. */
  async find(files) {
    for (const file of files) {
      try {
        const stat = await fs.stat(file);
        if (stat.isFile()) return { file, size: stat.size, key: `${file}|${stat.mtimeMs}|${stat.size}` };
      } catch {
        // Not this one.
      }
    }
    return undefined;
  }

  /** Mesh of a file from find(). `wanted` is asked before the work starts; callers for the same file share it. */
  read({ file, key, size }, wanted = () => true) {
    let entry = this.cache.get(key);
    if (entry) {
      entry.callers.push(wanted);
      this.cache.delete(key);
    } else {
      entry = { callers: [wanted], bytes: 0 };
      entry.mesh = this.convert(file, size, () => entry.callers.some((f) => f())).then((mesh) => {
        entry.bytes = sizeOf(mesh);
        entry.callers = [];
        this.size += entry.bytes;
        this.trim(entry);
        return mesh;
      }, (e) => {
        this.cache.delete(key);
        throw e;
      });
    }
    this.cache.set(key, entry);
    return entry.mesh;
  }

  /** Forget the meshes not used for the longest time. */
  trim(newest) {
    for (const [key, entry] of this.cache) {
      if (this.size <= this.maxCache) return;
      if (entry === newest || !entry.bytes) continue; // still being read
      this.cache.delete(key);
      this.size -= entry.bytes;
    }
  }

  async convert(file, size, wanted) {
    if (!this.free) await new Promise((resolve) => this.waiting.push(resolve));
    else this.free--;
    try {
      if (this.disposed || !wanted()) throw new Error("Not needed any more");
      if (size > MAX_FILE) throw new Error("The file is too large");
      let bytes = await fs.readFile(file);
      if (bytes[0] === 0x1f && bytes[1] === 0x8b) bytes = await gunzip(bytes, { maxOutputLength: MAX_FILE });
      if (this.disposed) throw new Error("Not needed any more");
      return await this.run(bytes);
    } finally {
      const next = this.waiting.shift();
      if (next) next(); else this.free++;
    }
  }

  run(bytes) {
    const spare = this.idle.pop();
    clearTimeout(spare?.timer);
    const worker = spare?.worker ?? new Worker(path.join(__dirname, "worker.js"));
    worker.ref();
    this.busy.add(worker);
    return new Promise((resolve, reject) => {
      const finish = (keep, act) => {
        clearTimeout(timer);
        this.busy.delete(worker);
        for (const [event, listener] of Object.entries(listeners)) worker.off(event, listener);
        if (keep && !this.disposed) this.rest(worker); else { worker.on("error", () => {}); worker.terminate(); }
        act();
      };
      const fail = (e) => finish(false, () => reject(e));
      const listeners = {
        // After an error the library may be in any state.
        message: ({ mesh, error }) => (error ? fail(new Error(error)) : finish(true, () => resolve(mesh))),
        error: fail,
        exit: () => fail(new Error("The reader of models stopped")),
      };
      const timer = setTimeout(() => fail(new Error("Reading the model takes too long")), this.timeLimit);
      for (const [event, listener] of Object.entries(listeners)) worker.on(event, listener);
      worker.postMessage(new Uint8Array(bytes));
    });
  }

  rest(worker) {
    const entry = { worker, timer: setTimeout(() => {
      this.idle.splice(this.idle.indexOf(entry), 1);
      worker.terminate();
    }, IDLE_MS) };
    entry.timer.unref?.();
    worker.unref();
    this.idle.push(entry);
  }

  dispose() {
    this.disposed = true;
    for (const { worker, timer } of this.idle.splice(0)) { clearTimeout(timer); worker.terminate(); }
    for (const worker of this.busy) worker.terminate(); // its reader fails, and so do those that wait
    this.cache.clear();
    this.size = 0;
  }
}

module.exports = { ModelLoader, sizeOf };
