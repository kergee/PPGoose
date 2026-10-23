import { create } from "zustand";
import { CompressOptions, FileItem, FileMeta, ProgressEvent } from "../types";
import { tauriApi } from "../lib/tauri";
import { needsCompression } from "../lib/compressionQueue";
import { listen } from "@tauri-apps/api/event";

// Simple uuid fallback (avoid extra dep)
let _counter = 0;
const genId = () => `${Date.now()}-${++_counter}`;

interface Store {
  files: FileItem[];
  options: CompressOptions;
  isCompressing: boolean;
  isRestoring: boolean;

  // Actions
  addPaths: (paths: string[]) => Promise<void>;
  startCompression: () => Promise<void>;
  clearAll: () => void;
  clearDone: () => void;
  updateOptions: (patch: Partial<CompressOptions>) => void;
  removeFile: (id: string) => void;
  restoreFile: (recordId: string) => Promise<void>;
  message: string;
}

export const useStore = create<Store>((set, get) => ({
  files: [],
  options: {
    quality: 0,
    outputMode: "overwrite",
    customDir: undefined,
    suffix: undefined,
    convertWebpTo: null,
    convertApngToGif: false,
    gifStrategy: "balanced",
    smartQuality: false,
    pngStrategy: "detail",
    jpegStrategy: "balanced",
    allowResize: false,
    qualityFloor: 40,
  },
  isCompressing: false,
  isRestoring: false,
  message: "",
  restoreFile: async (recordId) => {
    if (get().isCompressing || get().isRestoring) throw new Error("请等待当前操作完成");
    set({isRestoring:true,message:""});
    try { await tauriApi.restoreFile(recordId); }
    catch (error) { set({message:String(error)}); throw error; }
    finally { set({isRestoring:false}); }
    set((s) => ({message:"原图已恢复",files:s.files.map((f)=>(f.recordId===recordId || f.retrySourceRecordId===recordId) ? {
      ...f,status:"pending",compressedSize:undefined,outputPath:undefined,recordId:undefined,overwritten:false,warning:undefined,error:undefined,resized:undefined,width:undefined,height:undefined,targetSize:undefined,keptOriginal:undefined,elapsedMs:undefined,optionsUsed:undefined,retrySourceRecordId:undefined,
    }:f)}));
  },

  addPaths: async (paths) => {
    let scanned: FileMeta[];
    try { scanned = (await tauriApi.scanPaths(paths)).files; }
    catch (error) { set({ message: `添加文件失败：${String(error)}` }); return; }
    if (scanned.length === 0) {
      set({ message: "未找到可添加的图片：支持 PNG/APNG、JPG、GIF、WebP，请确认文件存在且可读取" });
      return;
    }

    // Dedupe against files already in the list AND within this batch
    const seen = new Set(get().files.map((f) => f.path));
    const newItems: FileItem[] = [];
    for (const meta of scanned) {
      if (seen.has(meta.path)) continue;
      seen.add(meta.path);
      const parts = meta.path.replace(/\\/g, "/").split("/");
      const name = parts[parts.length - 1];
      const ext = name.split(".").pop()?.toLowerCase() ?? "";
      newItems.push({
        id: genId(),
        path: meta.path,
        name,
        ext,
        originalSize: meta.size,
        status: "pending",
      });
    }

    if (newItems.length === 0) { set({ message: "文件已在队列中；更改策略后可直接按新设置压缩" }); return; }
    set((s) => ({ files: [...s.files, ...newItems], message: "" }));
  },

  startCompression: async () => {
    if (get().isCompressing || get().isRestoring) return;
    const { files } = get();
    const options = { ...get().options };
    const pending = files.filter((f) => needsCompression(f, options));
    const selected = new Set(pending.map((f) => f.id));
    if (pending.length === 0) return;

    set({ isCompressing: true, message:"" });

    // Retain the backup token across restore/subscription failures. Clear stale
    // result fields so an unsuccessful rerun cannot export last run's output.
    set((s) => ({
      files: s.files.map((f) => selected.has(f.id) ? {
        ...f, status: "compressing", error: undefined, optionsUsed: options,
        retrySourceRecordId: f.retrySourceRecordId ?? (f.overwritten ? f.recordId : undefined),
        elapsedMs: undefined, compressedSize: undefined, outputPath: undefined,
        recordId: undefined, overwritten: false, warning: undefined, resized: undefined,
        width: undefined, height: undefined, targetSize: undefined, keptOriginal: undefined,
      } : f),
    }));

    // Subscribe to progress events BEFORE starting batch
    let unlisten: (() => void) | undefined;
    const receive = (payload: ProgressEvent) => {
      set((s) => ({files:s.files.map((f) => {
        if(f.id!==payload.fileId || !selected.has(f.id) || f.status!=="compressing")return f;
        if(payload.result) {const r=payload.result;return {...f,status:"done",originalSize:r.originalSize,compressedSize:r.compressedSize,outputPath:r.outputPath,
          elapsedMs:payload.elapsedMs,recordId:r.recordId,overwritten:r.overwritten,warning:r.warning??undefined,resized:r.resized,width:r.width,height:r.height,targetSize:r.targetSize??undefined,keptOriginal:r.keptOriginal};}
        return {...f,status:"error",error:payload.error,elapsedMs:payload.elapsedMs};
      })}));
    };
    try {
    unlisten = await listen<ProgressEvent>(
      "compress://progress",
      ({payload})=>receive(payload)
    );

      const fileIds: [string, string][] = [];
      for (const file of pending) {
        const backup = file.retrySourceRecordId ?? (file.overwritten ? file.recordId : undefined);
        if (backup) {
          try {
            // Native restore verifies backup/current output hashes; a changed
            // source fails here and must never be silently re-compressed.
            await tauriApi.restoreFile(backup);
            set((s) => ({ files: s.files.map((f) => f.id === file.id
              ? { ...f, retrySourceRecordId: undefined } : f) }));
          } catch (error) {
            receive({ fileId: file.id, elapsedMs: 0, error: `恢复原图后才能重新压缩：${String(error)}` });
            continue;
          }
        }
        fileIds.push([file.id, file.path]);
      }
      if (fileIds.length > 0) {
        const results = await tauriApi.compressBatch(fileIds, options);
        results.forEach(receive);
      }
    } catch (error) {
      set((s)=>({message:String(error),files:s.files.map((f)=>f.status==="compressing" ? {...f,status:"error",error:String(error)}:f)}));
    } finally {
      unlisten?.();
      set({ isCompressing: false });
    }
  },

  clearAll: () => {if(!get().isCompressing && !get().isRestoring)set({ files: [] });},
  clearDone: () => { if (!get().isCompressing && !get().isRestoring)
    set((s) => ({ files: s.files.filter((f) => f.status !== "done") })); },
  removeFile: (id) =>
    {if(!get().isCompressing && !get().isRestoring)set((s) => ({ files: s.files.filter((f) => f.id !== id) }));},
  updateOptions: (patch) => { if (!get().isCompressing && !get().isRestoring)
    set((s) => ({ options: { ...s.options, ...patch } })); },
}));
