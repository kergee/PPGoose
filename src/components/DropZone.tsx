import gooseLogo from "../assets/goose.svg";
import { useEffect, useState } from "react";
import { subscribeFileDrop } from "../lib/drop";
import { tauriApi } from "../lib/tauri";
import { useStore } from "../store/useStore";

export function DropZone() {
  const addPaths = useStore((s) => s.addPaths);
  const [isDragging, setIsDragging] = useState(false);
  useEffect(() => subscribeFileDrop(
    setIsDragging,
    (paths) => { void addPaths(paths); },
    (error) => useStore.setState({ message: `拖放初始化失败，请使用“选择文件”：${String(error)}` }),
  ), [addPaths]);

  const handlePickFiles = async (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      const paths = await tauriApi.pickFiles();
      if (paths.length) await addPaths(paths);
    } catch (error) { useStore.setState({ message: `选择文件失败：${String(error)}` }); }
  };

  const handlePickFolder = async (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      const paths = await tauriApi.pickFolders();
      if (paths.length) await addPaths(paths);
    } catch (error) { useStore.setState({ message: `选择文件夹失败：${String(error)}` }); }
  };

  return (
    <div
      className={`
        flex flex-col items-center justify-center gap-3
        w-full rounded-xl border-2 border-dashed
        transition-all duration-200 select-none
        ${isDragging
          ? "border-goose-500 bg-goose-500/10 scale-[1.01]"
          : "border-surface-3 bg-surface-1"
        }
      `}
      style={{ minHeight: 180 }}
    >
      <GooseIcon dragging={isDragging} />
      <div className="text-center">
        <p className="text-sm font-medium text-neutral-300">
          {isDragging ? "松手即可添加" : "将图片或文件夹拖到这里"}
        </p>
        <p className="text-xs text-neutral-500 mt-1">
          支持 PNG/APNG · JPG · GIF · WebP，自动递归子文件夹
        </p>
      </div>
      <div className="flex gap-2 mt-1">
        <button
          onClick={handlePickFiles}
          className="px-3 py-1.5 text-xs rounded-lg bg-surface-2 hover:bg-surface-3 text-neutral-300 hover:text-neutral-100 border border-surface-3 hover:border-goose-600 transition-all cursor-pointer"
        >
          选择文件
        </button>
        <button
          onClick={handlePickFolder}
          className="px-3 py-1.5 text-xs rounded-lg bg-surface-2 hover:bg-surface-3 text-neutral-300 hover:text-neutral-100 border border-surface-3 hover:border-goose-600 transition-all cursor-pointer"
        >
          选择文件夹
        </button>
      </div>
    </div>
  );
}

function GooseIcon({ dragging }: { dragging: boolean }) {
  return (
    <div className={`transition-transform duration-300 ${dragging ? "scale-110" : ""}`}>
      <img src={gooseLogo} width="64" height="64" alt="" className={dragging ? "" : "opacity-70"} />
    </div>
  );
}
