# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

PPGoose is a cross-platform desktop image compressor (Tauri 2 + React/TypeScript frontend + Rust backend). All compression runs locally. Input formats: PNG/APNG, JPEG, GIF and static WebP. AVIF is output-only (WebP → AVIF conversion via ravif) because no portable AVIF decoder is available — image's `avif-native` feature needs system dav1d. UI text is in Chinese.

## Commands

```bash
npm install            # install frontend deps
npm run tauri dev      # run the app in dev mode (starts Vite + compiles Rust)
npm run tauri build    # build release bundles (output: src-tauri/target/release/bundle/)
npm run build          # typecheck (tsc) + build frontend only
```

Rust-only checks (faster than a full tauri dev cycle):

```bash
cargo check --manifest-path src-tauri/Cargo.toml --locked
cargo test --manifest-path src-tauri/Cargo.toml --locked
cargo test --manifest-path crates/Cargo.toml --locked
cargo test --manifest-path crates/Cargo.toml --locked flat_art
```

No linters are configured. Building requires a C compiler (mozjpeg and libwebp compile bundled C sources); on Windows that means Visual C++ Build Tools.

## Architecture

The app is split across an IPC boundary. Data shapes must stay in sync on both sides — Rust structs use `#[serde(rename_all = "camelCase")]`, so the TypeScript types are camelCase:

- **Rust commands**: `src-tauri/src/lib.rs` registers desktop commands, including `export_csv`, the shell commands from `shell.rs`, and the file operations (`scan_paths`, `compress_file`, `compress_batch`, `pick_files`, `pick_folder`, `pick_folders`, `list_history`, `restore_file`, `get_data_directory`, `get_preview`) in `run()`.
- **TS bindings**: `src/lib/tauri.ts` wraps each command with `invoke()`; `src/types/index.ts` mirrors the Rust types (`CompressOptions`, `CompressResult`, `ProgressEvent`). Adding a command or changing an option requires touching lib.rs, tauri.ts, and types/index.ts together.
- **State**: `src/store/useStore.ts` (Zustand) holds the file list, options, and compression flow. Components in `src/components/` are thin views over this store.

### Compression flow

1. Frontend sends dropped/picked paths to `scan_paths`, which recursively walks folders and returns supported image files with sizes (`FileMeta`), deduplicated across the batch.
2. `startCompression` in the store subscribes to the `compress://progress` Tauri event, then invokes `compress_batch` with `[(id, path)]` pairs.
3. `compress_batch` runs the rayon batch inside `spawn_blocking` (keep it off the async runtime); each file emits one `ProgressEvent` (result or error) keyed by the frontend-generated file id.

### Compression engine (`crates/ppgoose-core/src/`)

The Tauri adapter in `src-tauri/src/compress/mod.rs` re-exports the same Rust library used by `crates/ppgoose-cli`. See [the shared core notes](AGENTS.md#compression-engine-cratesppgoose-coresrc) for codec details and [the CMS guide](docs/CMS-独立压缩核心.txt) for the JSON protocol.

- `lib.rs` validates formats and dispatches encoding. `target.rs` handles quality searches and resizing. `apng.rs` converts APNG to GIF when requested. `gif/repack.rs` optimizes individual frames.
- Automatic quality depends on output format and strategy. Same-format outputs keep the original bytes when there is no size saving and no resizing.
- `file_io.rs` commits staged files atomically. `storage.rs` verifies backups and current output hashes on restore. Desktop output defaults to overwrite, JSON CLI output to a subfolder.
- Check the desktop extension list, Windows associations and core format detection together when adding inputs.

### Build notes

- `ravif` is built with `default-features = false` to avoid a NASM dependency (slower AVIF encoding; see `crates/ppgoose-core/Cargo.toml`).
- Release profile is heavily size-optimized (LTO, `opt-level = "s"`), so release builds are slow. Do NOT add `panic = "abort"`: mozjpeg reports errors via panics and `jpeg.rs` relies on `catch_unwind`.
- `.github/workflows/release.yml` builds installers for macOS/Windows/Linux on tag push.
