import assert from "node:assert/strict";
import fs from "node:fs";
import ts from "typescript";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const load = (path, imports) => {
  const code = ts.transpileModule(fs.readFileSync(new URL(path, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const exports = {};
  new Function("require", "exports", code)((id) => imports[id] ?? require(id), exports);
  return exports;
};
let receive, resolve, reject, stopped = 0, dragging = [], paths = [], errors = [];
const { subscribeFileDrop } = load("../src/lib/drop.ts", {
  "@tauri-apps/api/webviewWindow": { getCurrentWebviewWindow: () => ({ onDragDropEvent: (fn) => {
    receive = fn; return new Promise((yes, no) => { resolve = yes; reject = no; });
  } }) },
});
const attach = () => subscribeFileDrop((x) => dragging.push(x), (x) => paths.push(x), (e) => errors.push(String(e)));
let stop = attach();
receive({ payload: { type: "enter" } });
receive({ payload: { type: "drop", paths: ["C:/中文/动画.apng", "C:/图.gif"] } });
assert.deepEqual(dragging, [true, false]);
assert.deepEqual(paths, [["C:/中文/动画.apng", "C:/图.gif"]]);
stop(); resolve(() => stopped++); await Promise.resolve();
assert.equal(stopped, 1); // StrictMode's first mount cannot leak a listener.
receive({ payload: { type: "drop", paths: ["late.apng"] } });
assert.equal(paths.length, 1);
stop = attach(); resolve(() => stopped++); await Promise.resolve(); stop();
assert.equal(stopped, 2);
stop = attach(); reject(new Error("event denied")); await new Promise((yes) => setImmediate(yes));
assert.match(errors[0], /event denied/); stop();

const queue = load("../src/lib/compressionQueue.ts", {});
let scanResult = { files: [{ path: "C:/中文/动画.apng", size: 123 }] }, scanError;
const { useStore: store } = load("../src/store/useStore.ts", {
  "../lib/compressionQueue": queue,
  "../lib/tauri": { tauriApi: { scanPaths: async () => { if (scanError) throw scanError; return scanResult; } } },
  "@tauri-apps/api/event": { listen: async () => () => {} },
});
await store.getState().addPaths(["C:/中文/动画.apng"]);
assert.equal(store.getState().files[0].ext, "apng");
assert.equal(store.getState().files[0].status, "pending");
await store.getState().addPaths(["C:/中文/动画.apng"]);
assert.equal(store.getState().files.length, 1);
assert.match(store.getState().message, /已在队列/);
scanResult = { files: [] };
await store.getState().addPaths(["x.avif"]);
assert.match(store.getState().message, /未找到/);
scanError = new Error("scan unavailable");
await store.getState().addPaths(["x.apng"]);
assert.match(store.getState().message, /scan unavailable/);
assert.equal(store.getState().files.length, 1);
console.log("File import checks passed: APNG paths, drop events, teardown, listener/scan errors and deduplication.");
