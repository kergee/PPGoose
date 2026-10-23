import { useStore } from "../store/useStore";
import { useState } from "react";
import { compressionCsv } from "../lib/csv";
import { needsCompression, settingsChanged } from "../lib/compressionQueue";
import { tauriApi } from "../lib/tauri";

function formatSize(bytes: number): string {
  if (bytes < 0) return `-${formatSize(-bytes)}`;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function StatsBar() {
  const [exporting, setExporting] = useState(false);
  const files = useStore((s) => s.files);
  const isCompressing = useStore((s) => s.isCompressing);
  const isRestoring = useStore((s) => s.isRestoring);
  const clearAll = useStore((s) => s.clearAll);
  const clearDone = useStore((s) => s.clearDone);
  const startCompression = useStore((s) => s.startCompression);

  const options = useStore((s) => s.options);
  const reruns = files.filter((f) => settingsChanged(f, options));
  const done = files.filter((f) => f.status === "done");
  const pending = files.filter((f) => needsCompression(f, options));
  const total = files.length;

  const totalOriginal = done.reduce((a, f) => a + (f.originalSize ?? 0), 0);
  const totalCompressed = done.reduce((a, f) => a + (f.compressedSize ?? 0), 0);
  const saved = totalOriginal - totalCompressed;
  const savedPct = totalOriginal > 0
    ? ((saved / totalOriginal) * 100).toFixed(1)
    : "0";

  if (total === 0) return null;

  return (
    <div className="flex items-center gap-4 px-4 py-3 rounded-xl bg-surface-1 border border-surface-3">
      {/* Stats */}
      <div className="flex items-center gap-6 flex-1">
        <Stat label="文件数" value={`${total}`} />
        {done.length > 0 && (
          <>
            <Stat label="已完成" value={`${done.length}`} accent />
            <Stat label="节省空间" value={formatSize(saved)} accent />
            <Stat label="压缩率" value={`${savedPct}%`} accent />
          </>
        )}
      </div>

      {/* Actions */}
      <div className="flex items-center gap-2">
        <button disabled={isCompressing || isRestoring || exporting}
          onClick={async () => {
            setExporting(true);
            try {
              const path = await tauriApi.exportCsv(compressionCsv(files));
              if (path) useStore.setState({ message: `报告已保存：${path}` });
            } catch (error) { useStore.setState({ message: `导出失败：${String(error)}` }); }
            finally { setExporting(false); }
          }}
          className="px-3 py-1.5 rounded-lg bg-surface-2 hover:bg-surface-3 text-neutral-400 text-sm disabled:opacity-40">
          {exporting ? "导出中…" : "导出 CSV"}
        </button>
        {pending.length > 0 && !isCompressing && !isRestoring && (
          <button
            onClick={startCompression}
            title={reruns.length > 0 ? "按当前设置重新处理；覆盖过原图的文件会先校验并恢复原图备份" : undefined}
            className="px-4 py-1.5 rounded-lg bg-goose-600 hover:bg-goose-500 text-white text-sm font-medium transition-colors"
          >
            {reruns.length > 0 ? "按新设置压缩" : "开始压缩"} ({pending.length})
          </button>
        )}
        {isCompressing && (
          <button disabled className="px-4 py-1.5 rounded-lg bg-goose-700/50 text-goose-300 text-sm font-medium cursor-wait">
            压缩中…
          </button>
        )}
        {done.length > 0 && !isCompressing && !isRestoring && (
          <button
            onClick={clearDone}
            className="px-3 py-1.5 rounded-lg bg-surface-2 hover:bg-surface-3 text-neutral-400 text-sm transition-colors"
          >
            清除已完成
          </button>
        )}
        <button
          disabled={isCompressing || isRestoring}
          onClick={clearAll}
          className="px-3 py-1.5 rounded-lg bg-surface-2 hover:bg-surface-3 text-neutral-400 text-sm transition-colors"
        >
          全部清除
        </button>
      </div>
    </div>
  );
}

function Stat({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className="flex flex-col">
      <span className="text-[10px] text-neutral-500 uppercase tracking-wide">{label}</span>
      <span className={`text-sm font-semibold tabular-nums ${accent ? "text-goose-400" : "text-neutral-200"}`}>
        {value}
      </span>
    </div>
  );
}
