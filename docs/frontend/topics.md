# 十二个月景 · T2 本机联调

2026-12-24。演示和个人月报已共用自然月主题、胶片和阅读控件。以下页面都可以离线打开，只含合成记录与随库插画。浏览器个人页使用内存模拟，刷新丢弃本次修改。无需登录。

## 从这里看

| 入口 | 建议操作 |
| --- | --- |
| [八九月演示](../../app/preview/index.html) | 进入八月，点右上角「五塔传声」选三月「再贪一层」，再选十一月「日落调频」。比较叠加和分栏。主角仍是《潮汐之外》，38 小时、16 项成就。九月默认「秋天往上落」，主角 19 小时、12 天，无成就栏。127 小时只计八、九月。 |
| [稀疏月份与跨年](../../app/.checks/manual/index.html#topics-fixture-only) | 点「我的报告」。2026 年三月只有手填足迹，八月 90 分钟，十一月明确 0 分钟。给三月换景后切到 2025 年三月再返回。只在 2026 年三月保留该次选择。 |
| [长标题与占比](../../app/.checks/manual/index.html#monthly-fixture-only) | 点「我的报告」，进入八月。选「日落调频」，切换完整、简版和纯画面，再退出看「查看全部」。保留 23.0001% 及统计区间，不换算时长。 |
| [空白临时档案](../../app/.checks/manual/index.html) | 点「我的报告」后补录任意合成年月。仅累计的记录留在生涯，不生成月页。 |

在主题面板用方向键、Home 和 End 定位，Enter 或空格确定，Esc 关闭。「恢复本月默认」只清除当前年月的选择。在完整或简版按左右键翻月，按 M 切换阅读状态。纯画面按 Esc 返回之前的状态。连续回顾会在选主题和触发「换台」时暂停。

「日落调频」支持切三个频道（路况台 FM 89.4、点歌台 FM 96.8、新闻台 FM 104.2），移动刻度指针而不对插画做全图色相旋转。一月默认已更新为《乐园照常营业》（兼容旧键 `snow-line`），并带「松开气球」触点；二月《谁在替我存档》带三句「按回车续写」触点。字幕坞固定在画框外的安全区域，窄窗（`≤ 900px`）顺文档流排在 16∶9 插画正下方，可跳过并自动收起。只有焦点还留在触点或字幕控件内时才回收至触发按钮。切换月份、主题或阅读状态会清除前一页的触点和字幕。

## 画面与玩家信息

- [注册表](../../app/src/topics.ts)按实际年月解析。[选择器](../../app/src/topics/picker.tsx)只在当前报告视图的内存中保存选择。演示、个人视图各自持有一份，切换视图或整库恢复时丢弃旧选择。A1 和 A2 胶片一直显示本月默认缩略图，手选只改变章节。
- [舞台](../../app/src/topics/stage.tsx)不接收游戏、标题、标签或玩家记录。正文、足迹、明细仍取自[月报证据](monthly-evidence.md)。[画框计算](../../app/src/topics/geometry.ts)以正文与底栏实际边界为准：宽窗叠加模式（如一月、二月、`0.375` 右界安全区）将 16∶9 主画幅完整适配于底栏上方并贴右柔光融边，避免压黑底部主体；十一月分栏在右侧完整容纳画面并在激活电台时动态预留下方字幕坞。窗口宽度至多 900 像素时改为上图下文排列，触点与字幕顺流落于插画下方而不回盖画面。纯画面等比居中。
- [本地月景表](../../app/src/media.ts)尚无正式文件。当前 12 景共用随库矢量占位与配色，静音，无审阅包和网络请求。只预读有记录的相邻章节中已绑定的静帧。文件不可用时回到占位。后续须按批准的稳定 ID 绑定，按正式画面重新标注留白、热区、遮挡及窄窗策略，另验静帧、解码、音轨、播放与降级。选择十月主题不会增加十月记录。

## 安静复跑

依赖已安装，在 `app/` 中依次运行。只重编隔离样例，不启动原生窗口。首次检出可按[前端说明](README.md#复跑)准备依赖。

```powershell
npm test
node --test ../docs/platforms/check.synthetic.mjs
npm run build
npm run test:topics
node scripts/check-ui.mjs
node scripts/check-manual.mjs
node scripts/check-monthly.mjs
node scripts/check-backup.mjs
cargo build --offline --locked --manifest-path src-tauri/Cargo.toml --example isolated -j 2
cargo test --offline --locked --manifest-path src-tauri/Cargo.toml -j 2 -- --test-threads=1
npm run test:outputs
```

`test:topics` 依次构建只读预览和内存测试页，运行[主题回归](../../app/scripts/check-topics.mjs)与[布局矩阵](../../app/scripts/check-topic-layout.mjs)。`test:outputs` 还需要已有的普通调试 EXE，仅读取文件检查。截图和构建产物都保存在本机忽略目录。

## 已验证与待验收

- 严格类型检查、64 项前端测试、14 项平台合成测试、2 项 Tauri 模拟宿主测试通过。桌面前端与只读预览各 20 个白名单文件，普通 EXE 及两份前端构建未发现隔离样本标记。普通窗口保留 7 条报告命令，声画试演只读演示。
- 静音、断网、独立临时配置的无头 Edge 通过。固定演示与个人各一份月报，分别切换 12 景，逐字比较正文与足迹。验证两套胶片、跨年手选与重置、零和未知、连续回顾、长标题、安全区、焦点回收、触摸避让、20 次快速翻月和减少动效。无远端请求或月景音视频请求。
- 选同一个十一月场景，在两个演示月份和三种阅读状态下，验证 12 种窗口共 72 组布局。包含 320×568 和 3440×1440。换台按钮可命中且避开报告，画内触点的中心投影偏差小于 1 CSS 像素。窄窗允许纵向滚动。
- 串行复跑只读演示、手填与撤销、六类合成月报以及 11 组备份状态。均通过。备份测试的存储、恢复和过期响应由浏览器内存模拟。
- [隔离调试程序](../../app/src-tauri/target/debug/examples/isolated.exe)已编译，未启动。普通 EXE 和 12 月 23 日的[独立声画体验](experience.md)未替换。默认入口和五种原生模式在未声明测试会话时均返回 2，未创建测试目录或打开窗口。待具备[隔离系统会话或获准时段](README.md#静默验收)后，再验 WebView2 实际页面、系统缩放、窗口键盘交互与 SQLite 回归。本轮没有实测候选媒体或正式声音。

无头合成截图可看[选择器](../../app/.checks/screens/topics-picker.png)、[典藏胶片](../../app/.checks/screens/topics-collector.png)、[三月叠加](../../app/.checks/screens/topics-personal-03.png)、[十一月分栏](../../app/.checks/screens/topics-personal-11.png)、[简版](../../app/.checks/screens/topics-short.png)、[纯画面](../../app/.checks/screens/topics-raw.png)和[窄窗换台](../../app/.checks/screens/topics-narrow.png)。
