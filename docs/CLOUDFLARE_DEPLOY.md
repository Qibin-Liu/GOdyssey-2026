# GOdyssey 2026 — Cloudflare 网页部署与朋友分享指南

本工程采用 **Cloudflare Workers + Workers Static Assets** 与官方 **`cf` CLI（`cloudflare.config.ts`）** 独立双站点架构，同时满足**「看我的 2026（个人脱敏分享年报）」**与**「生成我的报告（朋友自助纯前端制作站）」**两大场景，且默认在本机完成全部离线构建与隐私金丝雀审计，**不会自动触发云端发布**。

---

## 1. 架构与安全隐私边界

| 站点 | 部署配置 | 构建产物目录 | 核心职责与隐私边界 |
| :--- | :--- | :--- | :--- |
| **分享站（看我的 2026）** | `web/deploy/share/cloudflare.config.ts`<br>Worker: `godyssey-2026-share` | `web/dist/share/`<br>（100 个白名单文件） | 仅包含经过 `share.v1` 白名单校验与**「先裁剪、后重聚合」**后的年度/月度摘要。零账号 ID、零精确日历日（`YYYY-MM-DD`）、零时间戳、零个人备注、零本机路径。编译期物理剔除全部手填/导入模块。 |
| **制作站（生成我的报告）** | `web/deploy/studio/cloudflare.config.ts`<br>Worker: `godyssey-2026-studio` | `web/dist/studio/`<br>（100 个白名单文件） | 朋友在自己的浏览器标签页内存中手动补录或离线导入四平台文件（Steam Replay HTML/JSON、PSN Gameplay `.xlsx`/`.csv`、Xbox、Switch），**`connect-src 'none'` 零上传、零数据库、零本地持久化**，支持一键清空内存与导出脱敏 JSON。 |

### 关键安全与媒体能力
- **全浏览器音视频兼容（含 iPhone / iPad / macOS Safari）**：
  - 静态 HTML / JS / CSS / WebP / WOFF2 由 Workers Static Assets 边缘零开销直出（配合 `_headers` 施加严格 CSP `style-src 'self'; connect-src 'none'`）。
  - `/media/*.mp4`、`/media/*.m4a`、`/media/*.ogg` 经 `runWorkerFirst` 进入 `web/worker/media-range-worker.mjs`，提供符合 RFC 9110 的 `206 Partial Content` 字节范围流式响应。
  - Safari / iOS 自动探测并无感切换至无元数据 `+faststart` AAC-LC（`.m4a`）原声与拼刀短采样后备解码。
- **关闭副入口**：两份 `cloudflare.config.ts` 均显式配置 `workersDev: false` 与 `previewUrls: false`，防止绕过自定义域名或 Cloudflare Access 访问控制。
- **可观测性就绪**：已按生产最佳实践开启 `observability.enabled: true` 与 `observability.traces.enabled: true`（仅记录边缘状态码与耗时，不含玩家业务载荷）。

---

## 2. 发布前本机一键构建与静默验收

### 方案 A：使用合成演示数据预演完整双站
```powershell
pwsh -NoProfile -File ./tools/check-web-quiet.ps1
```

### 方案 B：导出你本人的 2026 脱敏分享年报并构建双站
1. **方式一（可视化勾选裁剪）**：在桌面版导出或打开自助工作台录入/导入记录后，点击顶部**「导出脱敏分享」**，自由勾选要公开的统计维度或隐藏特定游戏，下载 `godyssey-share-2026.v1.json`，然后执行：
   ```powershell
   node ./tools/export-web-share.mjs `
     --from-share-json D:\path\to\godyssey-share-2026.v1.json `
     --badge "2026 年度分享" `
     --studio-path "https://studio.你的域名.com/" `
     --share-home-path "https://2026.你的域名.com/"
   ```
   *(注：若挂载在同一域名子路径如 `/share/` 与 `/studio/`，保留默认的 `--studio-path "../studio/"` 与 `--share-home-path "../share/"` 即可，无需改动 `connect-src 'none'`。)*

2. **方式二（命令行直接从本机 JSON 裁剪导出）**：
   ```powershell
   node ./tools/export-web-share.mjs `
     --year 2026 `
     --snapshot D:\path\to\snapshot.json `
     --manual D:\path\to\manual-list.json `
     --exclude-title "不想公开的某款游戏" `
     --badge "Andy 的 2026" `
     --save-json ./app/.checks/my-share-2026.v1.json
   ```
   导出器会自动执行 `assertNoPrivacyCanaries` 金丝雀扫描（拦截任何路径、SteamID64、SQLite 文件名、精确日期、时间戳及被隐藏标题/私人备注）。

3. **构建后复跑无头浏览器离线验收**：
   ```powershell
   node ./web/scripts/check-web-sites.mjs
   ```

---

## 3. 明晚正式部署到 Cloudflare 步骤（使用官方 `cf` CLI）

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

## 4. 上线后 30 秒冒烟核对与快速回滚

- **上线核对**：
  1. 用电脑浏览器与手机 Safari 打开分享链接，确认右上角音符开启后 12 个月配乐流畅播放、十月雨夜视频与拼刀互动正常、点击**「生成我的报告」**跳转 URL 不带任何查询参数。
  2. 确认默认 `*.workers.dev` 地址处于关闭不可达状态（`workersDev: false`）。
- **一键下线或回滚**：
  - 回滚至上一版本：在 `web/deploy/share` 下运行 `cf workers versions list` 查看历史版本并回切，或重新导出后 `cf deploy`。
  - 立即撤下分享站：`cf workers delete godyssey-2026-share --force`（或先用 `--dry-run` 预览）。
