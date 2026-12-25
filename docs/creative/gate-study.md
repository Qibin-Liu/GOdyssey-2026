# 从年度石门进入月景

2026-12-25 · 用户选定日晷为 A1 默认 · 已接入普通版 `deb4a95`

[新版静音预览](../../app/.checks/art-renders/sundial-mist.mp4) · [三月初稿与新版对比](../../app/.checks/art-renders/sundial-before-after.jpg) · [离线切换对比](../../app/.checks/gate-art/index.html) · [项目交接](../../ANTIGRAVITY_HANDOFF.md)

## 正式阅读器

在沉浸总览悬停胶片或按左右键，石环亮起对应自然月。十二枚刻印只表示日历，个人报告仍只列有证据的月份。门内显示当前选用的题材。给三月手选十月的雨景，位置仍是三月。

用户认为初稿的月景太实。新版让原画中的天光、云和海面穿透月景，边缘渐隐。远景清晰度与雾的遮挡感约 7.6 秒起伏一次。近雾和远景以不同速度移动，门沿只留下几段细光。点击进入时沿门心推进，月景在 840 毫秒的过渡中逐渐清晰，文字原位淡入。按 Esc 回到选中的月份。

[日晷构图](../../app/src/experience/dial.tsx)、[光雾与过渡样式](../../app/src/experience/dial.css)和[导航逻辑](../../app/src/experience/threshold.ts)共用本机已有资源。典藏、宽度不超过 900 像素或缺少视图过渡支持时沿用胶片。系统或用户减少动效时静止展示。普通构建继续排除 `src/review/` 和对比控件。

## 审片与协作

[独立对比页](../../app/.checks/gate-art/index.html)可以切换「日晷初稿」与「日晷」看同一月份。原版胶片与潮汐也保留在此页。[早期对比片](../../app/.checks/art-renders/gate-comparison.mp4)记录了初稿和潮汐。新版预览为 1280 × 720、25 fps、无音轨，从离线预览的实际浏览器动画逐帧采样，可比较雾的浓度和穿门节奏。设备流畅度仍需真机验收。

OpenCode 内置 Google AI Ultra plan 的 Gemini 4 Neon High 提出日晷刻印，复审时提供了分层薄雾与断续光弧建议。只发送抽象场景描述。早期 Carbon High 任务两次超时后由主工程完成潮汐。未切换付费渠道。用户已选定日晷，原定 Antigravity 二选一任务撤下，本轮未启动该会话。

## 本地复验

在 `app` 下运行以下命令，使用现有依赖与本机 Edge。第一条命令重建独立审片页。样片及页面均留在本机忽略目录。

```powershell
node scripts/build-gate-art.mjs
node scripts/check-gate-art.mjs
```

在仓库根目录使用 `./tools/check-quiet.ps1 -UI`。重建 Windows Release 后使用 `./tools/check-quiet.ps1 -ReleaseUI`，核对实际内嵌的文件与合成快照。

- 日晷、潮汐各 12 章进入和返回通过。另测快速返回、原版、典藏、窄窗、关闭动效和禁用视图过渡时的胶片回退。
- 平台 49 项、前端 142 项及七组无头界面测试通过。Release 的 44 个前端文件与全年演示快照匹配，独立合成个人报告按三、八、十一月点亮刻印。连续回顾 108.9 秒，片尾返回保留十二月。
- 组装和解压后各通过 12 项便携包检查。未打开原生窗口或接触玩家数据，未修改资产清单或旧体验程序。
