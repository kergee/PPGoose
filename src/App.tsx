import gooseLogo from "./assets/goose.svg";
import packageInfo from "../package.json";
import { DropZone } from "./components/DropZone";
import { FileList } from "./components/FileList";
import { StatsBar } from "./components/StatsBar";
import { Settings } from "./components/Settings";
import { useStore } from "./store/useStore";
import { useEffect, useState } from "react";
import { subscribeLaunchPaths } from "./lib/launch";
import { History } from "./components/History";

export default function App() {
  useEffect(subscribeLaunchPaths, []);
  const fileCount = useStore((s) => s.files.length);
  const message = useStore((s) => s.message);
  const [historyOpen, setHistoryOpen] = useState(false);

  return (
    <div className="flex flex-col h-screen bg-surface-0 text-neutral-200 select-none overflow-hidden">
      {/* Titlebar */}
      <header
        className="flex items-center justify-between px-4 h-11 border-b border-surface-2 shrink-0"
        data-tauri-drag-region
      >
        <div className="flex items-center gap-2" data-tauri-drag-region>
          <img src={gooseLogo} width="24" height="24" alt="" />
          <span className="text-sm font-semibold text-neutral-100">PPGoose</span>
          <span className="text-xs text-neutral-600 font-mono">v{packageInfo.version}</span>
        </div>

        <div className="flex items-center gap-2">
          <button onClick={() => setHistoryOpen(true)} className="px-2 py-1 text-xs text-neutral-400 hover:text-neutral-200">备份与恢复</button>
          <Settings />
        </div>
      </header>

      {/* Main content */}
      <main className="flex flex-col flex-1 gap-3 p-4 overflow-hidden">
        {/* Drop zone — shrinks when files are present */}
        <div className={`shrink-0 transition-all duration-300 ${fileCount > 0 ? "h-48" : "flex-1"}`}>
          <DropZone />
        </div>

        {/* File list */}
        {fileCount > 0 && <FileList />}

        {/* Stats & action bar */}
        <StatsBar />
        {message && <p role="status" className="text-xs text-neutral-400 select-text">{message}</p>}
      </main>
      {historyOpen && <History onClose={() => setHistoryOpen(false)} />}
    </div>
  );
}
