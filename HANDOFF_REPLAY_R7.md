# GOdyssey 2026 · Replay R7 交接

2026-12-31 · GitHub `main` · 从 [Replay R6](HANDOFF_REPLAY_R6.md) 的 `632ebfe` 继续。应用、打包器与样片来自 `a1561f5`、`78b6f30`、`d71f4b0`。后续 `d02fdad`、`8c5a152`、`23b3e5d` 和 `d06d0e9` 扩充打包、视频和跨年检查，没有更改应用内容。本轮使用正式资产和虚构档案，未请求真实账号或读取玩家资料。

## 今天可以怎么分享

| 用途 | 取哪个文件 | 打开方式 |
| --- | --- | --- |
| 让朋友自己做一份 | [朋友版 ZIP](app/.checks/GOdyssey-2026-Friends-R7.zip) | 下载后转发原包。解压后用桌面 Chrome 或 Edge 打开 `GOdyssey-2026.html`，点「生成我的报告」。 |
| 在手机上看看效果 | [30 秒竖屏 MP4](app/.checks/GOdyssey-2026-Friends-R7/GOdyssey-2026-Demo.mp4) 或 [三个月的竖图](app/.checks/GOdyssey-2026-Friends-R7-Demo.png) | 可以单独发送。两份样例展示同一个虚构示例的一、七、十二月。 |
| 想要原尺寸月景 | [完整离线浏览器版](app/.checks/GOdyssey-2026-Replay-R7-Browser.zip) | 完整解压，保留 `media`。用 `index.html` 看合成全年，`studio.html` 自己制作。 |
| 在 Windows 本机长期记录 | [普通版](app/.checks/GOdyssey-2026-Replay-R7.zip) 或 [独立个人版](app/.checks/GOdyssey-2026-Replay-R7-Personal.zip) | 分别解压到新的可写目录。普通版带合成演示，独立个人版直接进空白档案。两个版本均待原生签收。 |

以上链接指向出包工作区。GitHub 保存源码和说明，下载后请转发**文件本身**。朋友版 ZIP 里有 HTML、MP4、`README.txt` 和 `SHA256SUMS.txt` 四个文件。竖图和[七帧静音网页回放](app/.checks/GOdyssey-2026-Friends-R7-Replay.html)是另行导出的样例。维护者专用的 [Cloudflare 双站包](app/.checks/GOdyssey-Cloudflare-R7.zip)未部署。

## 制作与隐私

1. **先看演示**　单文件打开后是 12 个月、29 款作品的合成回顾。点「生成我的报告」会进入空白工作台。点「载入虚构示例」可以试验一次完整导出。
2. **公开前核对**　从[分享我的年度回顾](docs/PLAYER_QUICKSTART.md#分享我的年度回顾)进入「范围与年鉴」，检查月份、平台、作品与指标。「精选瞬间」可以再选一至三个月。精选竖图、HTML 回放和 MP4 默认隐藏作品名。年度长图、离线年鉴和脱敏 JSON 仍会显示公开作品名。无法归入四个平台的自定义来源不进入分享。
3. **选成品**　竖图为 1080 × 1920。支持 WebCodecs H.264 的环境可以生成 720 × 1280、24 帧每秒、30 秒的静音 MP4。生成时能取消。编码器不可用时可保存静音网页回放。支持系统文件分享时，只交给系统一个选中的成品，发送对象由用户决定。
4. **保留原稿**　网页不自动存档，离开前下载私人工程，确认已保存再关闭。私人工程和桌面迁移文件未加密，均只留本人设备。不要转发用过的目录或另存的工作台页面。

## 网页和样例文件指纹

| 文件 | 字节 | SHA-256 |
| --- | ---: | --- |
| 朋友版 ZIP | 22,079,280 | `4ee1451924e2d5d356beab434c341cee0aed5f34cf236a2dccda9754ea94e23f` |
| [单文件应用](app/.checks/GOdyssey-2026-Friends-R7/GOdyssey-2026.html) | 19,105,347 | `479ac4cb7872cd3bbba11a50782ef41c7308f5cb014406b61c98865b3a840dc2` |
| MP4 样片 | 8,395,563 | `daf6b5ae422bab3bbf171350df8f4c89a5b77900eae2a8482ac7a2f2a8276dbd` |
| PNG 竖图 | 3,451,775 | `f20614f0e057e07dbf00adf337b802aae67c83233bf232eca5dfdbc1827922f9` |
| HTML 回放 | 3,087,477 | `a80c350efb2470912ec97efa6d504ddf66ec350c11520a90554af9ccf97950fb` |
| 完整离线浏览器版 ZIP | 65,100,036 | `faccde686fa4d686c58473991de491d9540479018ee87ce6dc34c23dd6367dd9` |
| Cloudflare 双站 ZIP | 56,475,705 | `6757197977fe2d806bed89f569be029f663d0bfa493d656e43499bde9342e7d8` |

[五包统一校验清单](app/.checks/GOdyssey-2026-Replay-R7-All.sha256)与每个 ZIP 同目录。在该目录可执行 `sha256sum -c GOdyssey-2026-Replay-R7-All.sha256`，或在 PowerShell 用 `Get-FileHash -Algorithm SHA256 .\GOdyssey-2026-Friends-R7.zip` 对照上表。指纹只对应这次构建，编码器、浏览器和字体版本都会影响成片。

## Windows x64 文件指纹

| 文件 | 字节 | SHA-256 |
| --- | ---: | --- |
| 普通版 ZIP | 42,923,190 | `263016859b00c078d067072acbc07d572b70fe6b55927a754a3ebaa8ea33cd2a` |
| [普通版 EXE](app/.checks/Play-Replay-R7/GOdyssey-2026-Replay-R7/GOdyssey.exe) | 56,470,016 | `9341db9a9c4a53d246ade77f3e2576e71c03f4f6b7c6876f0e41c4beba292434` |
| 独立个人版 ZIP | 42,914,222 | `70ea1bc22a0ebdd9910cf827884f4c9787643a3de85ae32f6e14da1ceacc5ac5` |
| [独立个人版 EXE](app/.checks/Play-Replay-R7-Personal/GOdyssey-2026-Replay-R7-Personal/GOdyssey.exe) | 56,404,992 | `5857a509cb8016d0465ac4525f3a2e68b4b8f3e5278ba51ce00d767ce992e39e` |

两个版本的 `WebView2Loader.dll` 均为 `86545b66cdb0603bc26b626fb9ad610cb6e71f28d468f5ea66df23b03dda96d5`。另有 [Windows ZIP 校验清单](app/.checks/GOdyssey-2026-Replay-R7-SHA256SUMS.txt)。本轮在 Linux 上用 Rust 1.100.1 和 MinGW 交叉构建 `x86_64-pc-windows-gnu`，未签名。请保留同级加载器与空的 `GOdyssey-Data`，不要只取 EXE。

## 验收记录

- **单文件**　重新构建并逐字节比对，读回压缩包、CSP 哈希和四项文件。单文件包含 58 张 WebP、17 条 AAC、一段静音视频、字体及许可。十一张月景缩到 1440 × 810，十月交互底板保留原尺寸。用断网浏览器测过 320、390、959、960 和 1280 像素宽度、回顾与空白工作台切换、工程保存与重开、导入、撤回、清空和导出。未观察到外发请求或 CSP 违规。
- **跨年**　把隔离浏览器的上海时间从 2026 年 12 月 31 日 23:59:59 模拟到次日 00:00:01。空白工作台的新记录默认选 2027 年 1 月。补入 2026 年 12 月 61 分钟、2027 年 1 月 20 分钟，切换分享年份后核对两个年度的竖图、文件名和 JSON，未混入另一年或私人备注。
- **分享**　从只读示例导出随包 MP4，独立解码 720 帧。抽查 8 幅画面，与预览相比最大平均通道差为 4.41 / 255。验证了取消、Esc、重新生成、模拟系统分享与下载文件一致、编码不可用时保留 HTML。另行导出的 PNG 与预览画布一致，只含图像数据块。桌面模拟另存时先取消，再模拟写入空间不足，确认写入中止后仍可重试保存同一个视频。
- **完整离线浏览器版**　读回 100 个文件，逐字节比对独立构建，复验两页互跳、媒体、导入、七种导出、后退清空与隔离。另从此版本生成 MP4，解码抽查 8 幅，最大平均通道差 4.44 / 255。
- **打包保护**　[朋友版打包测试](tools/asset-pipeline/stage-friends-release.test.mjs)的四项检查通过。目录里多出的合成私有文件未进入 ZIP。已有压缩包或目录、越界名称、目录链接、验收失败与空白样片均会阻止出包。
- **Windows**　两个 ZIP 分别解压，核对 82 个内嵌前端文件、演示边界、x64 程序、加载器、指纹与空目录。两包各通过 12 项检查，打包及目录保护测试 16 项通过。
- **内嵌前端**　从普通版 EXE 读回页面，在断网模拟宿主中开了一份虚构档案。分享范围保留八月的 90 分钟和十一月的 0 分钟，跳过来源不明的三月。抽查导出视频 6 幅，最大平均通道差 3.93 / 255。另从演示自动播放到终章，一轮用时 109.8 秒，返回后保留十二月。
- **交互与可访问性**　全年 12 个月景共核对 864 次布局，覆盖正文、底牌、触点与固定栏。检查了窄屏键盘、低动效模式、快速翻月、视频与音轨释放、备份恢复、私密手记和 57 年合成档案。浏览器使用临时配置，断网静音，无系统窗口。
- **本地档案**　Rust 工作区常规测试 360 项通过。另运行两项容量回归，验证了 4,383 条按日手填和 2,000 款作品跨 144 个月的读取、更新与重开。未运行会改写文档样本的生成器。
- **前端和站点**　应用 337 项、网页 67 项测试通过，类型检查和 `workerd` 媒体测试通过。两站各 100 个静态文件，复核分段媒体读取、隐私响应头、清空与往返。两个独立构建的预部署包一致，解压还原的两份 Worker 和 200 个站点文件与验收目录逐字节一致，官方 `cf` 预演通过。
- **网页裁剪**　同月录入两款合成游戏，一款 12 小时 30 分钟，另一款 5 小时。将第二款改名并隐藏之后，三张回放画幅都显示 1 款游戏、12 小时 30 分钟。核对 MP4、取消、模拟系统分享和下载，独立解码抽查 4 幅，最大平均通道差 5.27 / 255。

## 从源码复验

在依赖与 Git LFS 正式资产已就绪的独立测试环境，从仓库根目录执行。桌面发行验证需要[本轮普通版的构建产物](docs/WINDOWS_DELIVERY.md#2-重新组装时只用新目录)。视频检查需要 ffmpeg、ffprobe 和支持 H.264 编码的浏览器。省略 `-Movie` 即可在没有编码器的机器上检查其余流程。

```powershell
node --test --test-concurrency=1 tools/asset-pipeline/stage-friends-release.test.mjs tools/asset-pipeline/stage-windows-release.test.mjs tools/asset-pipeline/check-release-bundle.test.mjs
pwsh -NoProfile -NonInteractive -File tools/check-quiet.ps1 -Backend -UI -Journey -ReleaseUI -Movie
node --test --test-concurrency=1 'web/tests/*.test.ts' 'web/tests/*.test.mjs'
workerd test web/tests/media-worker.capnp
```

[单文件组装脚本](tools/stage-friends-release.ps1)使用新目录，将通过重建核对的页面、工作台输出的视频、指引和清单写入 ZIP。另见[打包命令与受管环境选项](docs/CLOUDFLARE_DEPLOY.md#单文件朋友版)。对合成的完整浏览器包或双站构建，可在 `check-browser.mjs` 或 `check-web-sites.mjs` 的检查命令后加 `--video` 进行视频复验。

## 后续签收

- **直接打开文件**　受管浏览器在加载 `file:` 前返回 `ERR_BLOCKED_BY_ADMINISTRATOR`。上述离线检查使用受控内存响应，未变更管理设置。请在允许本地网页的独立设备按[单文件检查](docs/CLOUDFLARE_DEPLOY.md#单文件朋友版)和[完整浏览器版检查](docs/CLOUDFLARE_DEPLOY.md#离线浏览器版)运行，不加内存选项。
- **Windows**　按[异机验收](docs/WINDOWS_DELIVERY.md)分别检查两个包。真实程序启动、WebView2 编码器和系统文件窗口尚未在 Windows 实机签收。曾在 Wine 出现的[Windows 目标问题](HANDOFF_REPLAY_R6.md#windows-目标与格式检查)仍按待签收处理。本轮未更改原生业务代码。真实平台请求或玩家档案操作仍需单独同意。
- **Cloudflare**　当前环境无法访问部署 API，未绑定部署授权。没有新生产 Version ID，未改流量。[Gemini 交接](HANDOFF_2026_12_31.md)中的编号为历史记录。维护者可使用[既有两个 Worker 的发布流程](docs/CLOUDFLARE_DEPLOY.md#3-更新已有的-workersdev-合成双站)先预演，再部署并核对两站实际流量。不要把部署凭据贴到聊天或仓库。
- **PSN**　沿用[仅核对表结构](docs/PLAYER_QUICKSTART.md#只看-psn-表结构)的最小验证。保留年度证据，不按奖杯时间反推游玩时长。原始工作簿只留在本人设备。

主会话以持久模式完成集成，未能独立核实 GPT-6.3 Astra 与 Fast 速度配置。没有可核实的 OpenCode 专属额度入口，未切换付费 API。
