# GOdyssey 2026 — Cloudflare 网页部署与朋友分享指南

分享站「看我的 2026」和制作台「生成我的报告」各自使用一个 Cloudflare Worker。两站均由 Workers Static Assets 提供静态资源，使用官方 `cf` 命令行工具部署。默认构建和隐私检查在本机完成，只有显式发布才会更新线上版本。

---

**Replay R7**　[本轮验收和文件指纹](../HANDOFF_REPLAY_R7.md)记录合成版构建和官方 `cf` 预演。当前云环境无法连接部署 API，也没有绑定部署授权，尚未更新生产。上次取得的线上版本见[原始交接](../HANDOFF_2026_12_31.md)。构建、打包和预演都不会更改现有 Worker。

Studio 支持同一玩家四平台分批导入，确认后保留其他作品及年份。[浏览器专用入口](../web/src/studio-host.ts)在构建时排除桌面诊断、备份和换机组件。Steam 回顾可取消或重选，个人 Key 与授权入口只在桌面提供。PSN 支持单独核对表结构。虚构示例只读，开始自己的报告时会回到空白工作台。导入后可以查看回执和撤回本页最近一批，继续修改或导入后失效。

**离开前选对文件**　「保存工程」下载可继续编辑的 `godyssey-private-project.v1.json`（最大 16 MiB）。含日期、备注和私人手记，未加密，请勿提交、部署或发给朋友。「打开工程」会先检查并预览，确认后替换本页记录。「导出脱敏分享」可生成公开的 `share.v1`，不用于恢复。系统分享只在浏览器支持且用户主动操作时交出当前竖图或 MP4。

Studio 不自动保存。切换标签页不会清空，离开或刷新会清空当前页面，浏览器后退也不会恢复上一份档案。站内离开前可以先下载工程。关闭页面时系统提示受浏览器限制，下载后请自行核对文件是否保存成功。

## 单文件朋友版

只想让朋友体验时，转发原始 [朋友版 ZIP](../app/.checks/GOdyssey-2026-Friends-R7.zip) 或其中的 `GOdyssey-2026.html`。压缩包里的 MP4 来自工作台的只读虚构示例，便于在手机上直接观看。桌面浏览器打开 HTML 先展示合成全年，点「生成我的报告」就能从空白开始。刷新或离开会清空本页。请勿把已填写的页面另存为网页再发送。

构建使用 Node.js 24、前端依赖、完整的 Git LFS 正式资产和支持 WebP、H.264、AAC 的 FFmpeg。以下脚本不会更改站点，也不接收个人报告。请给每次构建取一个新名字。

```powershell
[void][IO.Directory]::CreateDirectory('./app/.checks')
$file = "./app/.checks/friends-$([guid]::NewGuid().ToString('N')).html"
node ./web/scripts/prepare-friends.mjs $file
node ./web/scripts/check-friends.mjs $file
```

若要同时生成 ZIP、简明用法、校验清单与样片，使用下方命令即可，无需先手动生成 HTML。需要 PowerShell 7.5 或更新版本、ffprobe 和支持 WebCodecs H.264 编码的 Edge。包名与同名文件夹都在 `app/.checks`，只会新建。脚本从空白重新构建，对单文件做逐字节复核，再通过只读示例生成样片并用 FFmpeg 对照预览。

```powershell
pwsh -NoProfile -NonInteractive -File ./tools/stage-friends-release.ps1 -Name GOdyssey-2026-Friends-Test
```

受管测试机禁用 `file:` 时，单独检查可加 `--memory`，打包可加 `-Memory`。内存模式只响应单个文档，浏览器断网，不监听端口。此模式不能签收真实双击。支持编码的测试机可给单独检查命令加 `--video`，同时检查取消、保存和模拟系统分享。遇到不支持的设备，应用本身仍允许导出竖图与静音 HTML 回放。

## 离线浏览器版

只想在自己的电脑上打开年报、填记录或导出分享，可以使用[离线浏览器包](../app/.checks/GOdyssey-2026-Replay-R7-Browser.zip)。请完整解压，在桌面浏览器打开 `index.html` 或 `studio.html`，保留同级 `media` 目录。工程未加密，另存到私人目录。不要将该包上传到 Worker。

用仓库的 Node.js 24、前端依赖、FFmpeg 和完整的 Git LFS 正式资产，从根目录指定一个尚不存在的目标目录。第二条检查命令需要可无头运行的浏览器。

```powershell
node ./web/scripts/prepare-browser.mjs ./app/.checks/GOdyssey-Browser
node ./web/scripts/check-browser.mjs ./app/.checks/GOdyssey-Browser
```

[离线构建器](../web/scripts/prepare-browser.mjs)只生成合成示例和空白工作台，不接收个人报告。两页使用同一份正式媒体。每页的脚本与样式按内容计算 CSP 摘要，`connect-src 'none'` 禁止发起数据连接。图片和音视频只允许同源或本机文件，绘图素材与字体可内嵌。为避免不同本地文件来源影响画布导出，精选绘图模块直接使用内嵌的 12 张正式月景和 12 张缩略图。

[验收脚本](../web/scripts/check-browser.mjs)先在内存独立构建并逐文件比对，再从 `file:` 地址打开合成包。只用刚构建或刚解压的目录验收。检查包含离线导入、窄屏、工程保存与重开、六种分享导出、返回时清空、内容安全策略和外部请求。要再检查第七种成品 MP4，可在检查命令末尾加 `--video`，需要 ffprobe、FFmpeg 和支持 H.264 编码的浏览器。若隔离机禁止本地文件，请保留现有安全设置。可在检查命令的目录参数后加 `--memory`，使用独立的断网测试地址和内存响应。它不会启动服务器或改写 HTML、资源及 CSP。该模式只验收产物与交互，不能代替 `file:` 双击签收。

## 1. 架构与安全隐私边界

| 站点 | 部署配置 | 构建产物目录 | 核心职责与隐私边界 |
| :--- | :--- | :--- | :--- |
| **分享站（看我的 2026）** | `web/deploy/share/cloudflare.config.ts`<br>Worker: `godyssey-2026-share` | `web/dist/share/`<br>（100 个白名单文件） | 仅包含经过 `share.v1` 白名单校验与**「先裁剪、后重聚合」**后的年度/月度摘要。零账号 ID、零精确日历日（`YYYY-MM-DD`）、零时间戳、零个人备注、零本机路径。编译期物理剔除全部手填/导入模块。 |
| **制作站（生成我的报告）** | `web/deploy/studio/cloudflare.config.ts`<br>Worker: `godyssey-2026-studio` | `web/dist/studio/`<br>（100 个白名单文件） | 朋友在自己的浏览器标签页内存中手动补录或离线导入四平台文件（Steam Replay MHTML/HTML/JSON、PSN Gameplay `.xlsx`/`.csv`、Xbox、Switch），通过 `connect-src 'none'` 限制上传，不建数据库或自动落盘。支持主动下载私人工程、清空内存与导出脱敏文件。 |

### 关键安全与媒体能力
- **浏览器音视频兼容**
  - 静态 HTML / JS / CSS / WebP / WOFF2 由 Workers Static Assets 直接提供（配合 `_headers` 施加严格 CSP `style-src 'self'; connect-src 'none'`）。
  - `/media/*.mp4`、`/media/*.m4a`、`/media/*.ogg` 经 `runWorkerFirst` 进入 `web/worker/media-range-worker.mjs`，为单段范围请求返回 `206 Partial Content`。已知长度时按需读取并释放余下的流，`If-Range` 与当前版本不符时传回完整文件。
  - 不支持 Opus 但支持 AAC 时，网页可使用 `+faststart` AAC-LC（`.m4a`）原声与拼刀短采样后备解码。
- **关闭副入口**　自定义域名默认使用的两份 `cloudflare.config.ts` 均显式配置 `workersDev: false` 与 `previewUrls: false`，防止绕过自定义域名或 Cloudflare Access 访问控制。第三节专供现有的公开 `workers.dev` 双站，单独启用 `workersDev`，继续关闭版本预览。
- **边缘日志**　已开启 `observability.enabled: true` 与 `observability.traces.enabled: true`。边缘仍可处理页面和媒体请求的标准网络元数据，制作台不会把填入的记录作为业务请求发送。

---

## 2. 发布前本机一键构建与静默验收

### 方案 A：使用合成演示数据预演完整双站
```powershell
pwsh -NoProfile -File ./tools/check-web-quiet.ps1
```

### 方案 B：导出你本人的 2026 脱敏分享年报并构建双站
1. **方式一（可视化勾选裁剪）**　在 R7 桌面版或 Studio 的年度总览选择「分享我的年度回顾」，也可用 Studio 顶部的「导出脱敏分享」。核对年份、平台、作品、月份和指标。在预览中确认不含私人内容后，下载 `godyssey-share-2026.v1.json`。只需发给朋友离线阅读时，可以直接导出网页、长图、星盘纪念章、竖版 PNG、30 秒静音 HTML 回放或 MP4。构建双站使用以下命令。
   ```powershell
   node ./tools/export-web-share.mjs `
     --from-share-json D:\path\to\godyssey-share-2026.v1.json `
     --badge "2026 年度分享" `
     --studio-path "https://studio.example.org/" `
     --share-home-path "https://2026.example.org/"
   ```
   若挂载在同一域名的 `/share/` 与 `/studio/`，保留默认的 `--studio-path "../studio/"` 与 `--share-home-path "../share/"` 即可。跨域跳转请填写不带参数、锚点的 HTTPS 地址。已有的 `share.v1` 不能再按原始证据重算，混用隐藏选项将停止构建。要更改公开范围，请重新导出。

2. **方式二（命令行直接从本机 JSON 裁剪导出）**：
   ```powershell
   node ./tools/export-web-share.mjs `
     --year 2026 `
     --snapshot D:\path\to\snapshot.json `
     --manual D:\path\to\manual-list.json `
     --platforms steam,psn,xbox,nintendo `
     --exclude-title "不想公开的某款游戏" `
     --badge "我的 2026" `
     --save-json ./app/.checks/my-share-2026.v1.json
   ```
   可用 `--months 2026-01,2026-03` 限定月份。用 `--no-duration`、`--no-days`、`--no-unlocks`、`--no-shares` 或 `--no-breakdown` 隐藏对应指标。`--save-json` 仅创建新文件。导出器会检查公开清单、备注、常见路径和标识，请再亲自核对可见的作品名称及徽标文字。

3. **构建后离线核对**　已有的脱敏报告可按实际公开的月份和作品验收。把最后一个参数换成对应的脱敏 JSON。
   ```powershell
   node ./web/scripts/check-web-sites.mjs --report ./app/.checks/my-share-2026.v1.json
   ```
   这条命令逐字节比对静态文件与待发布包，并打开每个公开月份核对作品和时长是否展示。浏览器仅在本机内存中访问模拟地址。无参数的全年灯光、配乐和 Studio 联调仅用于默认合成演示。运行 `check-web-quiet.ps1` 会重建默认合成双站，不能拿它替代个人版构建后的检查。

**保留当前待发布版本**　独立试做时，给导出命令和检查命令加相同的 `--out-dir ./app/.checks/web-try`。静态站和两份预构建包分别写在该目录的 `share/`、`studio/` 与 `deploy/` 下，不改写默认的 `web/deploy/`。构建器在替换前核对两站和预构建目录。发现额外文件、目录链接或缺损时，请保留原目录，换新位置构建。

---

## 3. 更新已有的 workers.dev 合成双站

仅用于已经启用 `workers.dev` 且关闭版本预览的 `godyssey-2026-studio` 和 `godyssey-2026-share`。两站默认入口按正式 Worker 名称和当前站点的同一子域互跳，不复制当前 URL 中的参数或片段。显式设置的 HTTPS 路径仍优先。使用自定义域名或个人内容时请按下一节单独构建，避免把个人分享替换为合成演示。

**在构建机准备发布包**　使用项目的 Node.js 24、前端依赖、FFmpeg、静音无头浏览器和官方 `cf`，指定一个尚不存在的输出目录。

```powershell
node ./web/scripts/prepare-workers.mjs ./app/.checks/GOdyssey-Cloudflare-Test
```

命令从合成演示全新构建，重新生成 17 条 AAC 后备音轨，先在断网浏览器中模拟两站往返，再预演两个 Worker。它不读取默认输出目录或个人分享文件。转到另一台发布机时完整复制输出目录即可。发布包仅交给维护者，不能当作静态目录整体上传。

**在发布机上线**　需要 Node.js 22.19 或更新版本和已登录的官方 `cf`。在解压目录运行 `cf auth whoami` 核对目标账户。Windows 双击 `Publish.cmd` 会执行下方的 `--deploy` 命令。无参数只预演，`--verify` 只核对线上状态。

```powershell
node ./publish-workers.mjs
node ./publish-workers.mjs --deploy
node ./publish-workers.mjs --verify
```

脚本先逐文件校验 SHA-256，再核对两个 Worker 的名称、现有子域和流量。遇到灰度分流、预览入口已开放、两站子域不同或发布前版本发生变化就停止。先部署 Studio，核对接收全部流量的新版本、首页、脚本、样式、隐私响应头和 OGG、M4A、MP4 的前 64 字节，再更新分享站。边缘切换期间只重试读取。两站分开部署，中断后请查看输出中的旧版本和新版本，按需在控制台恢复。脚本不会自动回滚或强制覆盖。

**只验收浏览器交互**　用 `--out-dir` 指向已有的双站构建目录。自定义域名可以同时传入 `--share-url` 和 `--studio-url`。这两个地址只用于内存模拟，不会发起外网请求。检查命令加 `--video` 时，还会在合成工作台中隐藏一款作品，核对剩余时长并独立解码 MP4。可用 2026-12-27 或更新的 Cloudflare `workerd` 额外检查原生定长流。

```powershell
node ./web/scripts/check-web-sites.mjs --out-dir ./app/.checks/web-try --share-url https://share.example.org/ --studio-url https://studio.example.org/
workerd test ./web/tests/media-worker.capnp
```

## 4. 自定义域名、初次配置或手动部署（使用官方 `cf` CLI）

> 本仓库遵循 Cloudflare 新工程规范，统一使用 `cf` CLI 与 `cloudflare.config.ts`，不创建 `wrangler.*` 配置文件。

### 第一步：安装并登录 `cf` CLI（首次一次即可）
```powershell
npm install --global cf
cf --version
cf auth login
cf auth whoami
```

### 第二步：先做 `--prebuilt --dry-run` 预检，再部署两个独立 Worker
`tools/export-web-share.mjs` 构建时已同步在 `web/deploy/studio/.cloudflare/output/v1` 与 `web/deploy/share/.cloudflare/output/v1` 生成符合 Cloudflare Build Output Specification v1 的预编译产物（若选择免费 `*.workers.dev` 免买域名模式，导出时加 `--workers-dev` 即可）：
```powershell
# 1. 部署「生成我的报告」纯前端自助工作台
Push-Location .\web\deploy\studio
cf deploy --prebuilt --dry-run
cf deploy --prebuilt
Pop-Location

# 2. 部署「看我的 2026」脱敏年报分享站
Push-Location .\web\deploy\share
cf deploy --prebuilt --dry-run
cf deploy --prebuilt
Pop-Location
```

### 第三步：绑定自定义域名与（可选）Cloudflare Access 朋友受邀保护
1. 在 Cloudflare Dashboard -> **Workers & Pages** 中，分别为：
   - `godyssey-2026-share` 绑定分享域名（如 `2026.example.com` 或路由 `example.com/share/*`）
   - `godyssey-2026-studio` 绑定制作台域名（如 `studio.example.com` 或路由 `example.com/studio/*`）
2. **访问范围建议**：
   - **公开分享给所有朋友**：直接发送自定义域名链接（已内置 `X-Robots-Tag: noindex, noarchive, nosnippet` 与 `Cache-Control: private, no-store`，避免搜索引擎收录）。
   - **仅限受邀好友凭邮箱一次性验证码（OTP）查看**：在 Cloudflare Zero Trust -> **Access -> Applications** 为 `2026.example.com` 新建 Self-hosted 应用，添加 Allow 规则填入朋友邮箱列表（无需朋友注册密码，输入邮箱收验证码即可进入）；`studio.example.com` 可保持公开供朋友随时制作自己的报告。

---

## 5. 上线核对与回滚

- **上线核对**：
  1. 用电脑浏览器与手机 Safari 打开分享链接，确认右上角音符开启后 12 个月配乐流畅播放、十月雨夜视频与拼刀互动正常、点击**「生成我的报告」**跳转 URL 不带任何查询参数。
  2. 自定义域名模式需核对默认 `*.workers.dev` 地址已关闭。使用免费子域时核对两个正式地址已开放。两种模式均需确认版本预览地址关闭。
- **回滚**　分别核对两个 Worker 的 `Deployments` 记录。使用 Cloudflare 控制台将出问题的 Worker 切回部署前记录的版本，随后重新核对页面和媒体。不要删除 Worker 来回滚。
