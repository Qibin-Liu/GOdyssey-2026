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
