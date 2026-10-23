import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const root = fileURLToPath(new URL("../", import.meta.url));
const source = path.join(root, "src/assets/goose.svg");
const target = path.join(root, "src-tauri/icons");
const temporaryRoot = path.resolve(os.tmpdir());
const work = fs.mkdtempSync(path.join(temporaryRoot, "ppgoose-icons-"));
const generate = (output, extra = []) => {
  const result = spawnSync(process.execPath, [path.join(root, "node_modules/@tauri-apps/cli/tauri.js"),
    "icon", source, "--output", output, ...extra], { cwd: root, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error("Icon generation failed");
};
try {
  const all = path.join(work, "all");
  const preview = path.join(work, "preview");
  generate(all);
  generate(preview, ["--png", "512"]);
  for (const name of ["32x32.png", "128x128.png", "128x128@2x.png", "icon.ico", "icon.icns"])
    fs.copyFileSync(path.join(all, name), path.join(target, name));
  fs.copyFileSync(path.join(all, "icon.icns"), path.join(target, "128x128.icns"));
  fs.copyFileSync(path.join(preview, "512x512.png"), path.join(target, "512x512.png"));
  fs.copyFileSync(source, path.join(target, "ppgoose.svg"));
  console.log("Desktop icons updated from src/assets/goose.svg");
} finally {
  // Only remove the unique temporary directory created by this invocation.
  if (path.dirname(path.resolve(work)) !== temporaryRoot || !path.basename(work).startsWith("ppgoose-icons-"))
    throw new Error("Unexpected icon temporary directory");
  fs.rmSync(work, { recursive: true, force: true });
}
