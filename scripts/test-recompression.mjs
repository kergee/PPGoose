import assert from "node:assert/strict";
import fs from "node:fs";
import ts from "typescript";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const load = (path, imports) => {
  const source = fs.readFileSync(new URL(path, import.meta.url), "utf8");
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const exports = {};
  new Function("require", "exports", code)((id) => imports[id] ?? require(id), exports);
  return exports;
};
const queue = load("../src/lib/compressionQueue.ts", {});
let calls = [], restoreFailure = false, batchFailure = false, listenFailure = false, handler;
const api = {
  restoreFile: async (id) => { calls.push(["restore", id]); if (restoreFailure) throw new Error("hash changed"); },
  compressBatch: async (ids, options) => {
    calls.push(["batch", ids, { ...options }]);
    // The store must refuse option changes while a batch is in flight.
    store.getState().updateOptions({ quality: 12 });
    assert.equal(store.getState().options.quality, options.quality);
    if (batchFailure) throw new Error("batch unavailable");
    const events = ids.map(([fileId, path]) => ({ fileId, elapsedMs: 25, result: {
      inputPath: path, outputPath: path + ".new.gif", originalSize: 1000, compressedSize: 400,
      recordId: "new-" + fileId, overwritten: false, resized: false, width: 10, height: 10, keptOriginal: false,
    } }));
    // Unrelated and duplicate notifications must not corrupt completed rows.
    handler?.({ payload: { fileId: "unselected", elapsedMs: 1, error: "wrong batch" } });
    events.forEach((payload) => handler?.({ payload }));
    return events;
  },
};
const { useStore: store } = load("../src/store/useStore.ts", {
  "../lib/tauri": { tauriApi: api },
  "../lib/compressionQueue": queue,
  "@tauri-apps/api/event": { listen: async (_, callback) => {
    calls.push(["listen"]); if (listenFailure) throw new Error("listen unavailable");
    handler = callback; return () => { calls.push(["unlisten"]); handler = undefined; };
  } },
});
const initial = { ...store.getState().options };
const row = (extra = {}) => ({ id: "a", path: "C:/source.gif", name: "source.gif", ext: "gif",
  originalSize: 1000, compressedSize: 700, outputPath: "C:/old-result.gif", status: "done",
  optionsUsed: { ...initial }, elapsedMs: 10, recordId: "old-a", overwritten: false, ...extra });
const reset = (files) => {
  calls = []; restoreFailure = batchFailure = listenFailure = false; handler = undefined;
  store.setState({ files, options: { ...initial }, isCompressing: false, isRestoring: false, message: "" });
};

// Equivalent settings and switching back must not unnecessarily enqueue work.
reset([row()]);
store.getState().updateOptions({ gifStrategy: "balanced" });
assert.equal(queue.needsCompression(store.getState().files[0], store.getState().options), false);
store.getState().updateOptions({ gifStrategy: "compact" });
assert.equal(queue.needsCompression(store.getState().files[0], store.getState().options), true);
assert.equal(store.getState().files[0].status, "done");
assert.equal(store.getState().files[0].optionsUsed.gifStrategy, "balanced");
assert.equal(calls.length, 0); // Changing settings alone writes nothing.
store.getState().updateOptions({ gifStrategy: "balanced" });
assert.equal(queue.needsCompression(store.getState().files[0], store.getState().options), false);
await store.getState().startCompression();
assert.equal(calls.length, 0);

// Mixed queue: rerun changed completed files + pending/errors, retain IDs and
// use original input paths, not previous output paths. Same-setting done stays.
reset([row(), row({ id: "p", status: "pending" }), row({ id: "e", status: "error" }),
  row({ id: "unselected", optionsUsed: { ...initial, gifStrategy: "compact" } })]);
store.getState().updateOptions({ gifStrategy: "compact" });
await store.getState().startCompression();
const batch = calls.find(([kind]) => kind === "batch");
assert.deepEqual(batch[1], [["a", "C:/source.gif"], ["p", "C:/source.gif"], ["e", "C:/source.gif"]]);
assert.equal(batch[2].gifStrategy, "compact");
assert.equal(calls.some(([kind]) => kind === "restore"), false);
assert.equal(store.getState().files[0].optionsUsed.gifStrategy, "compact");
assert.equal(store.getState().files[0].compressedSize, 400);
assert.equal(store.getState().files[3].compressedSize, 700);
assert.equal(store.getState().isCompressing, false);

// An overwrite must restore its verified original before applying new options.
reset([row({ overwritten: true })]);
store.getState().updateOptions({ gifStrategy: "compact" });
await store.getState().startCompression();
assert.deepEqual(calls.map(([kind]) => kind), ["listen", "restore", "batch", "unlisten"]);
assert.equal(calls[1][1], "old-a");
assert.equal(store.getState().files[0].retrySourceRecordId, undefined);

// A failed restore blocks only that file and keeps the token for a safe retry.
reset([row({ overwritten: true }), row({ id: "p", status: "pending" })]);
restoreFailure = true;
store.getState().updateOptions({ gifStrategy: "compact" });
await store.getState().startCompression();
assert.equal(store.getState().files[0].status, "error");
assert.equal(store.getState().files[0].retrySourceRecordId, "old-a");
assert.equal(store.getState().files[0].compressedSize, undefined);
assert.match(store.getState().files[0].error, /hash changed/);
assert.deepEqual(calls.find(([kind]) => kind === "batch")[1], [["p", "C:/source.gif"]]);
restoreFailure = false; calls = [];
await store.getState().startCompression();
assert.equal(calls.find(([kind]) => kind === "restore")[1], "old-a");
assert.equal(store.getState().files[0].status, "done");

// Listener failure must not restore/write files; original token survives retry.
reset([row({ overwritten: true })]);
listenFailure = true;
store.getState().updateOptions({ gifStrategy: "compact" });
await store.getState().startCompression();
assert.deepEqual(calls.map(([kind]) => kind), ["listen"]);
assert.equal(store.getState().files[0].retrySourceRecordId, "old-a");
listenFailure = false;
await store.getState().startCompression();
assert.equal(store.getState().files[0].status, "done");

// Once restore succeeds, a batch failure must not try to restore that old
// record again. It retries from the already-restored original input path.
reset([row({ overwritten: true })]);
batchFailure = true;
store.getState().updateOptions({ gifStrategy: "compact" });
await store.getState().startCompression();
assert.equal(store.getState().files[0].status, "error");
assert.equal(store.getState().files[0].retrySourceRecordId, undefined);
batchFailure = false; calls = [];
await store.getState().startCompression();
assert.equal(calls.some(([kind]) => kind === "restore"), false);
assert.equal(store.getState().files[0].status, "done");

// Manual recovery from History also clears a retained retry token.
reset([row({ status: "error", recordId: undefined, retrySourceRecordId: "old-a" })]);
await store.getState().restoreFile("old-a");
assert.equal(store.getState().files[0].status, "pending");
assert.equal(store.getState().files[0].retrySourceRecordId, undefined);
console.log("Recompression checks passed: changed settings, queue selection, original paths, verified restore, failure isolation and retries.");
