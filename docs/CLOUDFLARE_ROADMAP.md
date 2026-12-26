# GOdyssey 网页分享与朋友自助生成路线

2026-12-26 · 技术探索。已在本机用合成报告模拟 HTTPS 访问。未创建站点、部署、上传、开通计费或连接玩家账号。

## 朋友看到的两个入口

**看我的 2026**　朋友打开年报链接，直接看到日晷、12 个月的胶片与可选声音。真实报告只出现有记录的月份。手机优先用胶片进入，听音乐要主动点按。推荐首轮只邀请指定朋友，首次访问需要邮箱验证码。若要点开即看、允许转发，则单独选用可公开版本。

**生成我的报告**　从独立空白页面开始，在自己的浏览器里手填或选取已验证的文件。只使用自己的输入，可以清空或导出到本机。连接账号须等对应平台的授权范围、地区和数据使用条件通过验证后逐个开放。发布结果永远是单独动作。

| 阶段 | 实现 | 通过条件 |
| --- | --- | --- |
| 0 · 本机验证 | 复用现有只读编译入口与合成数据，模拟 HTTPS。 | 同源静态加载、12 章、双母版、手机窄窗、无账号入口和默认静音均通过。 |
| 1 · 邀请预演 | 单一 Cloudflare Workers Static Assets 站点。独立域名或受保护的测试域，先发合成版。 | 经项目主人同意后才可开站。未获邀、已撤权与直开资源均被拒绝，在电脑和手机各完成一次真实访问。 |
| 2 · 发布我的年报 | 桌面端新增只读派生导出和发布前预览，生成独立分享版本。 | 逐字段选定、核验可见内容，再对上传对象、受众与期限单独确认。能回退上一版并停用旧链接。 |
| 3 · 朋友自助 | 独立的制作页，浏览器本机处理，复用证据模型、统计与舞台。 | 两个用户隔离、清空、断网生成、误导入取消与零数据上传通过。 |
| 4 · 官方连接 | 已验证可用的官方能力逐项接入。 | 授权范围明确、撤销可验证、无需玩家 Key、数据流与留存合规。仅登录成功不得标记为同步成功。 |

## 网站与发布边界

优先采用 [Workers Static Assets](https://developers.cloudflare.com/workers/static-assets/)。首个站点只需要静态内容，不需数据库或账号服务。工程用独立的本机输出目录，等批准后再按 [Direct Upload](https://developers.cloudflare.com/workers/static-assets/direct-upload/) 发布经核对的产物。不要连接整个本地工作目录或上传 Windows 包。当前合成版 50 个文件，约 16.62 MiB，最大单件是 4.40 MiB 的十月视频。对照 [Workers 限制](https://developers.cloudflare.com/workers/platform/limits/)，每个静态文件上限 25 MiB。后续新增大媒体先压缩，跨限再评估私有对象存储。

- **受邀站点**使用独立主机名，整个主机及其子路径由 [Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/) 默认拒绝，只允许列出的邮箱配合[一次性验证码](https://developers.cloudflare.com/cloudflare-one/identity/one-time-pin/)。朋友邮箱和访问请求会经过服务商，这个验证只控制谁能看年报。若需要无登录访问，先确认可以向任何拿到链接的人公开。隐藏网址、随机路径、禁止索引都不能代替授权。
- **所有副入口**必须关闭或等价保护。用自定义域时分别核对 [workers.dev](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/) 和[版本预览地址](https://developers.cloudflare.com/workers/configuration/previews/)，包括配置改动后产生的新版本。测试首页、直接打开脚本和媒体、过期会话与旧版本。若用 Worker 代码鉴权，须对受保护路径配置[先执行 Worker](https://developers.cloudflare.com/workers/static-assets/routing/worker-script/)，默认静态命中可能绕过脚本。
- **响应策略**在[静态响应头](https://developers.cloudflare.com/workers/static-assets/headers/)限制脚本、字体、图片和媒体同源，禁第三方分析、外发连接、表单和嵌套。模拟策略见[验证脚本](../app/scripts/check-web-share.mjs)，样式保留现有行内布局。受邀报告及包含其内容的脚本使用 [Cache-Control: private, no-store](https://developers.cloudflare.com/cache/concepts/cache-control/)，核对无覆盖缓存规则。自定义 Worker 响应单独设头。撤回时停止路由、撤销访问、移除旧发布物、验证历史地址和缓存。已被他人保存的内容无法召回。
- **媒体兼容**按[官方限制和计费说明](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/)，静态资源遇 Range 仍可能整件返回 200。Edge 已用两种响应验证。iPhone Safari 需要实机验收。若某端不能播，优先给完整静帧与无声可读版本，再评估仅为媒体路径增加 206 分段 Worker。执行 Worker 脚本、Access 用户数等按实际账户另行核对，未经确认不开通付费。

## 从私人档案得到可分享内容

只读预览当前[直接打包合成夹具](../app/src/preview.tsx)，[演示统计](../app/src/report.ts)还会拒绝个人快照。真实发布需新增版本化的展示数据和独立渲染入口，沿用舞台与视觉组件。禁止将原始库替换进演示夹具、通过改模式标记通过校验，或只用 CSS 隐藏敏感数据。

1. 在桌面离线选择年份、要公开的月份、作品名和指标。默认去除账号与设备标识、原始导出、来源 ID、时间戳、日历日期、个人备注、文件名路径、Key 和会话信息。故事句仅从获选字段重建。隐藏作品后重新聚合标题、总计和排名，防止通过差额推断。
2. 用白名单从选定记录生成仅供展示的年度数据。只含版本、展示年份、汇总、月号、可展示作品与指标、获批 Topic ID。已知零保留，未知隐藏，部分时长仍标小计，占比不换算小时。引用受控媒体 ID，严禁可执行标记与任意资源地址。
3. 在本机打开与发布物使用同一入口的预览，列出最终网页能读到的全部字段、目录清单和摘要。检查 HTML、JS、JSON、隐藏文本、分享卡片与浏览器标题，测试植入的私密标记均不得存在。出现未知字段、符号链接或额外文件则停止。即使受邀展示，服务器与获邀者都能取得所发布的内容，必须由本人逐次授权。
4. 首版一份年报一个受控站点，给朋友一个稳定地址。需要多份报告或不同观众时拆分权限，确保浏览器不会加载其他人的报告。分享与制作分开部署，制作入口不接收分享者数据或身份。

## 朋友在浏览器制作

网页不能直接调用桌面的 Tauri 命令或本机 SQLite。先复用纯 TypeScript 归一化、证据排序与界面，在浏览器实现本机会话适配器。导入分为解析、预览、明确采纳。未移植的校验不予放行，可考虑将确定性的 Rust 校验抽出编译到 Wasm，再对照桌面合成向量。默认只用内存，导出与清空可控。确有跨次浏览需求，再提供明确选择的本机 IndexedDB 存储与删除入口。

制作页不附加广告和分析脚本。载入时先下载统一素材，避免按游戏、月份或用户偏好请求专属路径。开始导入后应能断网完成。用两份带唯一标记的合成输入验证网络、错误日志、URL、刷新、撤回、重复导入及不同用户隔离。只读站可放一个不携带任何报告参数的「生成我的报告」链接，制作页不继承访问者的分享内容。

**四平台路线**详见[授权与历史能力核查](platforms/WEB_LINKING.md)。Steam [OpenID](https://partner.steamgames.com/doc/features/auth#website)只验证身份，[读取游戏库](https://partner.steamgames.com/doc/webapi/IPlayerService#GetOwnedGames)另需 Key。PSN 优先核验地区适用的[官方 Excel](https://www.playstation.com/zh-hant-hk/support/account/data-request/)。Xbox 与 Nintendo 先保留有明确依据的手填。若官方授权流程必须让运营端接触玩家数据或长期保存凭据，先提供新的数据流、撤销方式、费用和留存说明供本人决定，现有本机方案保持可用。

## 本机验收

在 app 目录执行以下命令。仅生成合成演示并在离线无头 Edge 内拦截响应，不启动 HTTP 服务或连接 Cloudflare。

```powershell
node scripts/build.mjs preview
node scripts/check-web-share.mjs
node scripts/check-web-share.mjs --byte-ranges
```

两次都实际观测到日晷进入和返回、双向翻页、典藏胶片展开和收回、全年 12 章、390 × 844 窄屏、十月无声循环视频。未触发第三方请求、自动有声播放或存储写入。实站权限、网络性能、移动 Safari、真实分享导出和网页生成器仍待验收。
