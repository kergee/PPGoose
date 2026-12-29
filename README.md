<p align="center">
  <img src="src/assets/goose.svg" width="112" alt="PPGoose 白鹅图标" />
</p>
<h1 align="center">PPGoose</h1>
<p align="center">免费开源 · 纯本地处理 · 跨平台图片压缩</p>

**当前源码版本：0.2.1。** 支持 PNG/APNG、JPEG、GIF 和静态 WebP，提供压缩、格式转换、目标大小与备份恢复。实际收益取决于图片内容；已足够小的同格式文件可能保留原字节。

[使用说明](docs/使用说明-0.2.1.txt) · [版本更新](docs/更新记录-0.2.1.txt) · [CMS 独立核心](docs/CMS-独立压缩核心.txt) · [正式发布](https://github.com/kergee/PPGoose/releases) · [Actions 构建](https://github.com/kergee/PPGoose/actions/workflows/core.yml)

## 下载与运行

- 正式安装包在 **Releases**；请核对版本号，历史版本不包含后续源码功能。
- 在 **Actions → 成功的运行 → Artifacts** 查找对应提交的验证版。Windows 下载 `ppgoose-windows-desktop`，解压运行 `ppgoose.exe`。其他三个产物是独立压缩 CLI。若产物已过期，可按下文从源码构建。
- Actions 构建成功不等于已经发布 Release。版本标签触发安装包工作流，先生成发布草稿。
- 更新前完全退出旧程序。PPGoose 使用单实例，旧进程仍运行时，打开新 EXE 可能仍显示旧界面。0.2.1 的界面和文件筛选器均支持 APNG。

## 功能

| 功能 | 说明 |
|---|---|
| PNG / APNG | PNG 细节、均衡、像素无损策略；APNG 默认无损优化，保护动画与 16 位 PNG |
| APNG → GIF | 识别 `.apng` 和动画 `.png`，输出独立 GIF，原文件保留；静态 PNG 不受开关影响 |
| GIF 策略 | 细节、均衡、体积优先；比较适用的无损差帧与 gifski 候选，保护帧数、延时和循环 |
| JPEG 策略 | 均衡、细节、紧凑；渐进式编码，灰度保持单通道，修正 EXIF 方向 |
| 静态 WebP | 无损来源保持无损 RGBA；支持转换为 PNG、JPEG 或 AVIF |
| 智能质量 | JPEG/WebP 自动质量时，可用 DSSIM 指标搜索质量；不能保证每张图片都肉眼无差别 |
| 目标大小 | KB 上限、质量下限、最长边与可选缩尺寸；搜索未达目标则报错，不写超限输出 |
| 批量导入 | 拖放、文件选择、文件夹递归、Windows 右键添加；错误和重复文件显示提示 |
| 换策略重压 | 保留上次结果，切换设置后直接“按新设置压缩”，无需清空队列 |
| 输出保护 | 覆盖自动备份、另存同名编号、临时文件同步后原子提交 |
| 对比与恢复 | 左右滑块、尺寸显示、原图 100%；动画预览比较首帧，覆盖备份重启后可恢复 |
| CSV 报告 | BOM UTF-8，包含每次任务的实际参数、耗时、输出路径和错误 |
| CMS 复用 | 无 Tauri 依赖的 Rust 核心与 JSON CLI，和桌面端共用编码实现 |

AVIF 当前仅输出，不支持输入；动画 WebP 暂不支持，避免丢失动画帧。

## 常用操作

### 图片压缩

1. 拖入图片或文件夹，也可点击“选择文件”。
2. 打开设置，选择质量、相应格式策略和输出位置。
3. 点击“开始压缩”；完成后可对比、导出 CSV，覆盖任务可恢复原图。

默认输出方式为覆盖，覆盖前自动备份。希望比较多种策略时，可选 `compressed/` 子文件夹或自定义目录。

### APNG 转 GIF 与 GIF 压缩

开启 **APNG 动画转 GIF 并压缩**，再选择独立的 **GIF / APNG 转 GIF 压缩策略**：

| 策略 | 自动质量 | 取向 |
|---|---:|---|
| 细节优先 | 90 | 较高编码质量，输出可能更大 |
| 均衡 | 80 | 默认折中 |
| 体积优先 | 60 | 允许更多画质损失，争取更小体积 |

手动质量非 0 时优先使用手动值；目标大小模式会继续搜索。PNG/JPEG 的策略和静态 WebP 的转换选项不影响 GIF。

GIF 编码后会再按帧比较实际字节数，尝试缩短局部调色板、调整 LZW 字典重置时机，以及复用上一帧已显示的像素。这一步借鉴了 [Supergif](https://github.com/jordanful/supergif) 的思路，会增加编码时间。均衡和细节优先的自动档只复用完全同色的像素。体积优先的自动档允许每个 RGB 通道最多相差 5 级（满量程 255），细微变化可能被略过。手动质量或目标大小搜索使用实际编码质量，质量 77 及以上只复用同色，低于 77 时容差逐步增至最多 8 级。这个限制只针对新增的复用步骤，gifski 本身仍可能产生量化损失。

**为什么不同策略有时大小一样？** 同格式、未缩尺寸的候选若没有更小，程序保留原文件；不同参数也可能得到同一候选。体积并不是画质相同的证据。

GIF 每帧最多 256 色，只支持二值透明度。APNG 半透明按 alpha 128 阈值转换；累计时间轴取整至 10 ms，每帧至少 10 ms。转换可能增大体积，超快动画也可能变慢。超出 GIF 尺寸、单帧延时或循环次数范围时会失败。关闭转换开关时，APNG 保持无损优化。

### 切换设置后重新压缩

修改策略、质量、目标大小或输出设置后，完成行会提示“设置已变更，可重新压缩”，按钮变为 **按新设置压缩**。旧结果和 CSV 的实际配置保留到开始新任务；切回上次配置则不重复入队。

重压使用原输入路径。曾覆盖原图的任务先校验备份与当前输出，再恢复原图后重新编码，避免对上次的有损结果反复编码。校验失败仅跳过对应文件；恢复后编码失败时，输入处保留已恢复的原图，可再次重试。

### Windows 右键入口

在设置中开启 Windows 右键入口，右击图片或文件夹选择“添加到 PPGoose”。Windows 11 可能位于“显示更多选项”。入口只加入队列，不自动压缩；旧入口若尚未关联 `.apng`，关闭后重新开启即可。移动 EXE 后重新开启入口，删除便携版前先关闭。

## 压缩实现与边界

| 格式 | 引擎与主要处理 |
|---|---|
| PNG | imagequant 调色板量化 + oxipng 无损优化，多候选择小；APNG 和 16 位 PNG 常规压缩走无损路径 |
| JPEG | mozjpeg；细节/紧凑策略使用 4:4:4 和上游量化表 3，ICC 配置随输出保留 |
| GIF | 比较原图、差帧与 gifski 候选，再逐帧试算调色板、前帧复用和 LZW 编码成本。保留帧数、延时、循环次数 |
| WebP | libwebp；无损来源保持精确 RGBA，静态 WebP 保留 ICC |
| AVIF | ravif，仅作为输出；当前路径无法保留/转换 ICC，因此拒绝携带 ICC 的来源 |

1 KB 按 1024 字节计算。默认保持尺寸，只有显式最长边或允许自动缩小才调整；无损 PNG 和未转换的 APNG 不缩小。WebP 转 PNG 不缩尺寸时保留解码像素，JPEG 使用白底合成透明区域。

Windows 数据目录通常为 `%APPDATA%\com.ppgoose.app`，以“备份与恢复”中显示的路径为准。请在退出程序后一起备份 `history.json` 和 `backups/`。历史记录包含实际文件路径，换电脑或盘符后请先核对路径。`previews/` 是对比缓存。恢复后备份继续保留。压缩设置和队列当前只保存在本次会话中。

## 独立核心 / CMS

- `crates/ppgoose-core`：Rust `compress_bytes` 内存接口，无文件写入；文件接口支持持久备份与恢复。
- `crates/ppgoose-cli`：一次进程处理一个 UTF-8 JSON 请求，适合 Python、Java、PHP 和 .NET 子进程调用。
- [CMS 接入说明](docs/CMS-独立压缩核心.txt) 和 [Python 示例](examples/cms_compress.py) 提供参数、协议及错误处理约定。

## 开发与验证

桌面端要求 Rust 1.90+、Node.js 22 和 C 编译器；独立核心要求 Rust 1.89+。Windows 使用 Visual C++ Build Tools；macOS 需要 Xcode Command Line Tools；Linux 构建依赖见 [Release 工作流](.github/workflows/release.yml)。

```powershell
git clone https://github.com/kergee/PPGoose.git
cd PPGoose
npm ci
npm run tauri dev
```

```powershell
npm run build
npm run test:csv
npm run test:recompression
npm run test:import
cargo test --manifest-path crates/Cargo.toml --locked
cargo test --manifest-path src-tauri/Cargo.toml --locked
npm run tauri build
```

独立 CLI 构建：

```powershell
cargo build --manifest-path crates/Cargo.toml --release -p ppgoose-cli --locked
```

在 Windows 上，只构建桌面 EXE 可运行 `npm run tauri build -- --no-bundle`，生成 `src-tauri/target/release/ppgoose.exe`。独立 CLI 默认生成在 `crates/target/release/ppgoose-cli.exe`。完整安装包输出到 `src-tauri/target/release/bundle/`。

`core.yml` 在 Windows/macOS/Linux 测试核心并构建 CLI，另外在 Windows 检查前端、桌面测试及 EXE 构建。构建检查不能代替实际设备上的完整体验验证。

图标源文件为 [goose.svg](src/assets/goose.svg)，应用内复用同一文件；桌面 PNG/ICO/ICNS 使用 Tauri 图标工具生成，执行 `npm run icons` 可更新。

## 路线图

- [x] AVIF 输出、静态 WebP 格式转换
- [x] APNG 无损优化与 GIF 转换
- [x] GIF 独立策略、切换设置后重新压缩
- [x] 原子写入、覆盖备份与重启恢复
- [x] 目标大小、对比预览、CSV 报告
- [x] Windows 图片/文件夹右键入口
- [ ] AVIF 输入解码
- [ ] 动画 WebP
- [ ] 浅色模式
- [ ] macOS 快捷入口

## 开源协议

MIT License
