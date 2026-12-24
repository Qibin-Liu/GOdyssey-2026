# 墨雨 v01 本地媒体联调

《比雨快一刀》有三个未选构图和一段声画试演。**本轮正式资产为 0，不能发布。** 艺术总监负责选片及听感确认，资产工程负责检测和技术清单，前端负责渲染、交互与回退。

## 复跑

在项目根目录执行。开发机已用 Node.js 24.14.0、FFmpeg 和 FFprobe 9.1 验证，两个媒体命令须在 PATH 中。无需安装 npm 依赖、联网、账号或生成模型。

```powershell
node tools/asset-pipeline/check.mjs
node tools/asset-pipeline/check.mjs --verify
node --test tools/asset-pipeline/check.test.mjs
```

- 第一条读取指定素材，生成[检测报告](../../assets_review/pipeline-check/report.json)、缩略图和[审阅清单](../../manifests/ink-rain.review.json)。已存在且内容相同的文件不重写。
- 第二条在内存中复算并逐字节比对产物，不改文件。不同编码器版本可能产生不同的缩略图，升级后先核对再重建。
- 第三条在工具目录内创建并清理独立的合成样本。涵盖缺文件、SHA-256 不符、字节数错误、相对越界、绝对路径、UNC、URL、重复构图、冒用正式 ID、尺寸、时长、响度、过期输出和失败后撤回预览。

退出码 `0` 表示审阅检查通过，`1` 表示输入或媒体检查失败，`2` 表示调用、写入或产物一致性检查失败。非零时停止接入，先查 `failures` 或终端错误码。正常生成模式遇到输入失败会输出 `failed` 和空审阅列表。旧缩略图即使仍在磁盘也不应被扫描加载。处理原件或清单的错误后再跑第一条命令。

## 前端读取约定

**发行环境**只读取 [manifests/assets.json](../../manifests/assets.json)。本工具没有发布命令，也不会填充或改写此文件。当前完整内容如下。

```json
{ "schemaVersion": 1, "scope": "release", "assets": [] }
```

**本地审阅**使用独立的 `manifests/ink-rain.review.json`。仅当 `schemaVersion === 1`、`scope === "review"`、`status === "passed"` 且 `releaseEligible === false` 时显示候选。以下节选只展示 A 的字段结构，B、C 同级，没有默认入选项。

```json
{
  "schemaVersion": 1,
  "taskId": "ink-rain.hero.v01",
  "scope": "review",
  "status": "passed",
  "releaseEligible": false,
  "candidates": [
    {
      "id": "theme.ink-rain.background.a",
      "src": "assets_review/ink-rain-v01/A.webp",
      "width": 2560,
      "height": 1440,
      "thumbnail": "assets_review/pipeline-check/thumbs/A-209200f4fce0.webp"
    }
  ],
  "auditionOnly": [
    {
      "id": "review.ink-rain-v01.audition",
      "src": "assets_review/ink-rain-v01/audition.mp3",
      "seconds": 90
    }
  ]
}
```

`src` 和 `thumbnail` 均为项目根目录相对路径。开发期若由本地静态服务提供清单，使用 `new URL(item.src, new URL("../", manifestURL))` 解析，`manifestURL` 为清单的完整 URL。缩略图路径从清单取，不拼接哈希。审阅失败或资产缺失时使用占位图和静音。发行环境不得回查审阅目录或把原片目录暴露给播放器。

三张图沿用原 ID 的 `.a`、`.b`、`.c` 后缀。`audition.mp3` 在来源中没有独立 ID，故单独赋予审阅 ID。该文件含预混交互音效，只能试听。预留 `theme.ink-rain.background`、`theme.ink-rain.thumbnail`、`theme.ink-rain.bgm`、`theme.ink-rain.loop`，均未绑定文件。

## 本轮检测结果

| 项目 | 结果 | 字节 |
| --- | --- | ---: |
| 候选 WebP × 3 | 每张 2560 × 1440 | 3,675,076 |
| 试演 MP3 | 90 秒，48 kHz 双声道，−22.9 LUFS，−6.4 dBTP | 2,521,429 |
| 对应 JPEG × 3 | 每张 2720 × 1530 | 9,527,441 |
| 音乐源 MP3 | 87.744 秒，48 kHz 双声道，−14.5 LUFS，+0.7 dBTP | 2,227,958 |
| 新 WebP 缩略图 × 3 | 每张 384 × 216，保持 16∶9 | 48,792 |

审阅输入 6,196,505 字节，原片 11,755,399 字节，合计 17,951,904 字节。只统计上述 8 个媒体输入，缩略图另计。清单、HTML、其他视图、分轨 OGG 及拟音 WAV 不在本轮验证范围。原有试听页的声轨 ID 不代表发行批准。

输入以 `assets_review/ink-rain-v01/candidates.json`、`assets_raw/ink-rain/hero/v01/jobs.json` 和 `assets_raw/ink-rain/music/v01/job.json` 为参照。限定构图及文件名，不拼接清单提供的任意路径，拒绝符号链接和目录联接。每项先核对 SHA-256 与字节数，再检查编码和规格。JPEG 哈希还交叉核对候选清单的原片摘要。

音频时长用 FFprobe 测量，FFmpeg 对完整音轨执行 EBU R128 与真峰值分析，不改变音量。时长容差 0.05 秒，综合响度和真峰值容差各 0.2，分别按 LUFS、dBTP 计算。两份音频各自与对应记录比对。音乐原片真峰值超过 0 dBTP，记为一项警告，定稿前复核峰值余量与听感。

**尚缺**动态循环视频和无损音乐母带。源 MP3 内嵌的 JPEG 只是封面，已有拟音 WAV 也不能替代音乐母带。正式入选仍需构图决定、试听与循环验收、使用条件复核及独立的人工定稿步骤。

---

## 2026 全年十二月景与十月 v07 只读体检（A1）

全年 12 个月定稿候选（`assets_review/year-2026-base-v11/candidates.json`）与十月第七版「清锋」（`docs/creative/ink-rain/selection.json`）可通过独立只读体检脚本离线核验，不改动 `manifests/assets.json`：

```powershell
node tools/asset-pipeline/audit-2026.mjs
node tools/asset-pipeline/audit-2026.mjs --verify
node --test tools/asset-pipeline/audit-2026.test.mjs
```

- **本机核验结果（2026-12-24）**：12 个月静帧及原片、十月 `B-plate.webp`、8 秒静音循环 `rain-loop.mp4`（1920 × 1080 H.264，无音轨）及五条 48 kHz 双声道 OGG 分轨全部通过 SHA-256、字节长度与 FFprobe 编解码校验（`failures: 0`，`manifests/assets.json` 仍为空列表）。
- **原片分辨率分级**：`03`、`10`、`11`、`12` 共 **4 个月**具备 `≥ 2560 × 1440`（2K+）母片；`01`、`02`、`04`、`05`、`06`、`07`、`08`、`09` 共 **8 个月**当前本机仅存 `1600 × 900` Flow 图库 WebP 副本（记为 `GALLERY_1600X900_ONLY` 提示，批准正式发行前需确认直接采用 1600 × 900 或补导 2K 原片）。
- **150 MiB 发行软预算测算**：当前 12 章静帧 + 12 张 384 × 216 缩略图 + 十月 v07 完整动图与五轨音频合计约 **13.43 MiB（14,081,245 字节）**；若其余 11 章全部补齐同规格静音循环与 OGG 音轨，全年媒体预估约 **97.36 MiB（102,093,213 字节）**，低于 **150 MiB（157,286,400 字节）** 软上限。

---

## 2026 正式媒体晋升与一键回滚管线（promote-2026）

`tools/asset-pipeline/promote-2026.mjs` 负责将通过审核的 2026 全年静帧与十月 v07 声画候选映射为正式稳定资产 ID 并晋升至 `public/assets/` 与 `manifests/assets.json`。**默认以只读 `--dry-run` 模式运行，未获用户明确发行批准前严禁写入正式目录或正式清单。**

### 用法

在项目根目录执行（依赖 PATH 中的 Node.js 24+、FFmpeg 与 FFprobe，无需联网或外部 npm 包）：

```powershell
# 1. 默认只读演练（控制台输出草案与差异报告，不写任何正式目录）
node tools/asset-pipeline/promote-2026.mjs
node tools/asset-pipeline/promote-2026.mjs --dry-run --out-dir "$env:TEMP\godyssey-promote-dryrun"

# 2. 仅在 12 个月均达到 2K+ 且获用户明确批准发行后执行正式晋升
#    写盘前自动生成可回滚快照（默认位于 assets_review/pipeline-check/snapshots/），
#    可选加 --sync-app-public 同步镜像至 app/public/assets/
node tools/asset-pipeline/promote-2026.mjs --apply --approved-by-user --approval-ref "<批准记录编号>"

# 3. 一键原子回滚并复验哈希（默认回滚最新快照，也可指定 --snapshot <快照ID或snapshot.json路径>）
node tools/asset-pipeline/promote-2026.mjs --rollback
node tools/asset-pipeline/promote-2026.mjs --rollback --snapshot "<snapshotId>"

# 4. 运行纯合成临时目录单测（不触碰真实 manifests/assets.json 或 public/assets/）
node --test tools/asset-pipeline/promote-2026.test.mjs
```

### 校验门禁与稳定 ID 映射

1. **双候选清单联动读取**：同时读取 `assets_review/year-2026-base-v11/candidates.json` 与 `assets_review/ink-rain-v07/candidates.json`（可通过 `--gallery-manifest` / `--ink-rain-manifest` 指定新版本相对路径，拒绝符号链接、绝对路径与 `..` 越界），交叉核对十月 `B.webp` 哈希一致，排除 `audition.mp3`、`duel.mp4`、`compare.wav`、`A/C` 备选等仅审阅文件。
2. **2K 尺寸与流规格门槛**：
   - 12 个自然月原片与十月 `B-plate.webp` 必须为 16∶9 且达到 `≥ 2560 × 1440`（不达标触发 `MASTER_BELOW_2K` 阻塞）；发行静帧统一输出无 EXIF/XMP 元数据的 `2560 × 1440` WebP，并生成 `384 × 216` WebP 缩略图。
   - 十月循环视频（`rain-loop.mp4`）必须为 `1920 × 1080`、8 秒（±0.1s）、H.264 单视频流且 **0 音轨**（否则触发 `LOOP_MUST_BE_SILENT_SINGLE_VIDEO`）。
   - 十月五条 OGG 音轨（`score`/`rain`/`draw`/`clash`/`drop`）必须为 `OggS` 容器、Opus/Vorbis 单音频流、**48 kHz**、双声道且无视频流。
3. **稳定资产 ID 映射（对齐 `app/src/topics.ts`）**：
   - 自然月 `01`–`12` 分别映射为 `theme.<topicId>.background` 与 `theme.<topicId>.thumbnail`（`arcadia-open`、`auto-save`、`one-more-floor`、`lunar-studio`、`snow-turn`、`seventh-window`、`full-sail`、`five-towers`、`autumn-rise`、`ink-rain`、`sunset-radio`、`twelve-chimes`），落盘路径 `public/assets/themes/<topicId>/{background,thumbnail}.webp`。
   - 十月扩展资产：`B-plate.webp` → `theme.ink-rain.plate`；候选 `theme.ink-rain.motion.b`（`rain-loop.mp4`）→ `theme.ink-rain.loop`（`loop.mp4`）；五条音轨 → `theme.ink-rain.bgm`（`bgm.ogg`）及 `theme.ink-rain.sfx.{rain,draw,clash,drop}`（`sfx-*.ogg`）。严禁候选版本号后缀或 `assets_review/`、`assets_raw/` 路径进入 `manifests/assets.json`。
4. **150 MiB 总包体预算**：汇总全部 31 项正式资产实际字节数，超过 `157,286,400` 字节（150 MiB，可用 `--budget-bytes` 覆盖）触发 `BUDGET_EXCEEDED` 并阻断晋升。
5. **原子写盘与回滚保障**：
   - `--apply` 缺少 `--approved-by-user` 立即返回退出码 `2`（`APPROVAL_REQUIRED`）；存在任何门禁失败返回退出码 `1` 且零写盘。
   - 写盘前先完整备份原有 `manifests/assets.json` 与托管目录下的全部既有正式文件，并立即复验备份 SHA-256；正式文件逐个以临时文件原子重命名落盘并复验哈希，最后原子替换 `manifests/assets.json`。若写盘中途发生异常，自动触发回滚恢复写前状态。
   - `--rollback` 先复验快照备份文件 SHA-256（备份被篡改即以 `SNAPSHOT_INTEGRITY_FAILED` 中止），再按「先恢复旧文件 → 再原子恢复 `manifests/assets.json` → 后清理本次新增文件与空目录」顺序回滚，最后全量复验恢复后的清单与文件哈希，支持多版本链式回退。

- **当前只读演练结果（2026-12-25）**：在当前工作区执行默认 `--dry-run`，`03`/`10`/`11`/`12` 四月及十月 v07 动图与五轨 OGG 全部通过校验；`01`/`02`/`04`/`05`/`06`/`07`/`08`/`09` 八个月按预期触发 `MASTER_BELOW_2K` 阻塞（`status: "blocked"`，`readyForApply: false`，退出码 `1`）。31 项草案资产合计 **14.19 MiB（14,878,646 字节）**，占 150 MiB 软预算 9.46%，`manifests/assets.json` 与正式资产目录保持未修改。
- **退出码**：`0` 表示演练就绪 / 晋升成功 / 回滚成功；`1` 表示媒体规格、2K 门槛、哈希或预算门禁未通过；`2` 表示参数错误、缺少 `--approved-by-user`、路径越界或快照完整性异常。

---

## Windows 候选包净机白名单体检（check-release-bundle）

`tools/check-release-bundle.ps1` 面向任意待发行的 Windows 构建候选目录执行离线只读体检，在打包或移交异机验收前输出明确的 12 项 `PASS / FAIL` 清单。

### 用法

```powershell
# 标准终端 PASS/FAIL 清单输出（PowerShell 7.5+）
pwsh -NoProfile -File ./tools/check-release-bundle.ps1 -BundleDir <候选包目录>

# 自定义体积阈值并输出结构化 JSON / 保存报告到外部临时文件
pwsh -NoProfile -File ./tools/check-release-bundle.ps1 <候选包目录> `
  -MaxMediaBytes 157286400 `
  -MaxTotalBytes 262144000 `
  -Json `
  -ReportPath "$env:TEMP\bundle-check-report.json"

# 运行纯合成候选包自动化单测（不触碰真实档案或工作区）
node --test tools/asset-pipeline/check-release-bundle.test.mjs
```

### 12 项拦截规则

| 检查 ID | 拦截内容与通过条件 |
| --- | --- |
| `BUNDLE_NON_EMPTY` | 候选目录必须存在、非空且内部不含符号链接或目录联接（ReparsePoint），防止越界扫描或打包主机文件。 |
| `NO_SQLITE_OR_BACKUP` | 拦截 `*.sqlite3*`、`*.sqlite*`、`*.db`、`*.godyssey-backup*`、`.godyssey-*.part*` 以及含 `SQLite format 3\0` 魔数头的改名文件。 |
| `NO_PLAYER_PROFILES` | 拦截 `profiles/`、`user-data/`、`local-tools/` 目录及 `manual_backup.exe`、`GOdyssey-Experience.exe`、`manual-backup-fixtures.json`、`desktop-fixtures.json`、`player-snapshot.json`。 |
| `NO_ENV_OR_KEY_FILES` | 拦截 `.env` / `.env.*`、`*.pem`/`*.key`/`*.p12`/`*.pfx`/`*.jks`/`*.kdbx`/`*.npmrc`、`id_rsa*`/`id_ed25519*` 及 `credentials.*`/`secrets.*`/`tokens.*` 等凭据文件。 |
| `NO_SUSPECTED_SECRETS` | 扫描文本文件与 `.exe`/`.dll`（同时检查 UTF-8 与 UTF-16LE）中的私钥块、Google/OpenAI/GitHub/AWS 密钥、Steam Web API Key、PSN NPSSO / Cookie 及 Bearer 凭据；命中后仅报路径与规则名，**绝不回显明文密钥**。 |
| `NO_GIT_LFS_POINTERS` | 逐文件检查文件头，拦截所有以 `version https://git-lfs.github.com/spec/v1` 开头的未拉取 Git LFS 指针占位文件（以及可执行文件中的嵌入式指针文本）。 |
| `NO_RAW_OR_REVIEW_DIRS` | 拦截 `assets_raw/`、`assets_review/`、`.checks/`、`pipeline-check/` 目录残留及包内对这些路径的引用。 |
| `NO_REVIEW_MODULES` | 拦截 `src/review/`、`review/{preview,sound,drawing}.js`、`ink-rain.review.json`、`candidates.json` 以及文本/二进制中残留的 `localReview`、`inkDrawing`、`ink-rain.hero.v`、`墨雨试演`、`B-plate.webp`、`rain-loop.mp4`、`fixture-only`、`isolated-test-data`、`__archiveHarness` 等试演与测试夹具标记。 |
| `WHITELIST_CLEANLINESS` | 拦截 `.git/`、`node_modules/`、`target/`、`tools/`、`tests/` 等开发目录，并强制所有文件处于净机运行白名单内（允许 `.exe`/`.dll`/`.msi`/`.ico`/`.html`/`.js`/`.css`/`.json`/`.svg`/`.woff2`/`.webp`/`.mp4`/`.ogg`/`.txt` 及 `LICENSE`/`NOTICE`/`THIRD_PARTY_NOTICES`，自动拒绝 `.pdb`/`.log`/`.map`/`.ts`/`.rs`/`.py`/`.ps1`/`.wav`/`.mp3`/`.jpg`/`.zip` 等）。 |
| `RELEASE_MANIFEST_INTEGRITY` | 若候选包内存在独立 `manifests/assets.json`（或 `resources/manifests/assets.json`），强制校验 `schemaVersion === 1`、`scope === "release"`、`releaseEligible !== false`、稳定资产 ID 合法且每项引用的文件存在、字节数及 SHA-256 一致。 |
| `MEDIA_BUDGET` | 全部媒体文件总字节数不得超过 `-MaxMediaBytes`（默认 `157,286,400` 字节 = **150 MiB**）。 |
| `TOTAL_BUDGET` | 候选包总字节数不得超过 `-MaxTotalBytes`（默认 `262,144,000` 字节 = **250 MiB**）。 |

- **退出码**：`0` 表示 12/12 全部 `PASS`；`1` 表示存在至少一项 `FAIL`（禁止发行）；`2` 表示目录不存在、路径非法或 `ReportPath` 位于候选目录内部。
- **本机实测记录（2026-12-25）**：
  - `app/dist`（20 文件，0.81 MiB）与 `app/preview`（20 文件，0.76 MiB）均通过 `12/12 PASS`（退出码 `0`）。
  - `app/experience`（含本机墨雨试演模块）按预期在 `NO_REVIEW_MODULES` 拦截 15 项并输出 `FAIL`（退出码 `1`）。
