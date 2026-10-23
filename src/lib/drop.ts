import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";

/** Clean up even when React unmounts before native registration resolves. */
export function subscribeFileDrop(
  onDragging: (dragging: boolean) => void,
  onPaths: (paths: string[]) => void,
  onError: (error: unknown) => void,
): () => void {
  let disposed = false;
  let unlisten: (() => void) | undefined;
  try {
    getCurrentWebviewWindow().onDragDropEvent(({ payload }) => {
      if (disposed) return;
      onDragging(payload.type === "enter" || payload.type === "over");
      if (payload.type === "drop" && payload.paths.length) onPaths(payload.paths);
    }).then((stop) => {
      if (disposed) stop();
      else unlisten = stop;
    }).catch((error) => { if (!disposed) onError(error); });
  } catch (error) { onError(error); }
  return () => { disposed = true; unlisten?.(); };
}
