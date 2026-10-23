import type { CompressOptions, FileItem } from "../types";

// Explicit defaults make equivalent partial/native options compare equally.
export function optionsKey(o: CompressOptions): string {
  return JSON.stringify([
    o.quality, o.outputMode, o.outputMode === "custom" ? o.customDir ?? "" : "",
    o.suffix ?? "", o.convertWebpTo ?? null, o.convertApngToGif ?? false,
    o.gifStrategy ?? "balanced", o.smartQuality ?? false, o.pngStrategy ?? "detail",
    o.jpegStrategy ?? "balanced", o.targetSizeKb ?? null, o.maxEdge ?? null,
    o.allowResize ?? false, o.qualityFloor ?? 40,
  ]);
}

export function settingsChanged(file: FileItem, options: CompressOptions): boolean {
  return file.status === "done" && !!file.optionsUsed && optionsKey(file.optionsUsed) !== optionsKey(options);
}

export function needsCompression(file: FileItem, options: CompressOptions): boolean {
  return file.status === "pending" || file.status === "error" || settingsChanged(file, options);
}
