# 从年度石门进入月景

2026-12-25 · A1 默认日晷 `deb4a95` · 门心交互与石刻 `b929814`

[15 秒交互演示](../../app/.checks/art-renders/portal-in-action.mp4) · [三月悬停前后](../../app/.checks/art-renders/portal-hover.jpg) · [离线审片](../../app/.checks/gate-art/index.html) · [项目交接](../../ANTIGRAVITY_HANDOFF.md)

## 正式阅读器

在沉浸总览悬停胶片或按左右键，对应自然月的石刻会亮起。十二枚图案沿原画里的石带逐枚放置，顺着石缝调整角度和宽度。凹刻的轮廓随石面明暗变化，选中时亮起金边与一缕指向门心的光。二月是打字机，六月是望远镜，八月是五塔。刻印只表示日历，个人报告仍只列有证据的月份。给三月手选十月的雨景，石刻仍停在三月，点击进入三月。

门内平时保留原画的天光、云和海面，远景约每 7.6 秒明暗起伏一次。指针移入门洞，近雾淡出，月景在 780 毫秒内显现。移开约 920 毫秒回到雾中。单击立即开始穿门，镜头沿门心推进，840 毫秒内切到章节，文字原位淡入。按 Esc 回到选中的月份。用 Tab 聚焦门心同样能看清，按 Enter 或空格进入。开启减少动效时直接切换。

[日晷构图与门心按钮](../../app/src/experience/dial.tsx)共用 1376 × 768 的母版坐标。[光雾样式](../../app/src/experience/dial.css)让椭圆命中区随背景等比裁切，按钮独立于对辅助技术隐藏的插画。[转场逻辑](../../app/src/experience/threshold.ts)沿用原有阅读器。典藏、生涯和宽度不超过 600 像素时隐藏门心按钮。宽度不超过 900 像素或缺少视图过渡支持时沿用胶片转场。普通构建继续排除 `src/review/` 与对比控件。

## 审片与协作

静音演示为 1280 × 720、25 fps，取自离线合成页面，指针为操作示意。可对照[上一版](../../app/.checks/art-renders/sundial-mist.mp4)与[初稿](../../app/.checks/art-renders/sundial-before-after.jpg)。[独立审片页](../../app/.checks/gate-art/index.html)保留日晷初稿、日晷、原版胶片和潮汐。设备流畅度仍需真机验收。

OpenCode 内置 Google AI Ultra plan 的 Gemini 4 Neon High 给出石刻阴影和沿环排布建议。前端、艺术总监与主工程用合成页面复核图形、焦点与命中范围。只发送抽象场景描述，未切换付费渠道。日晷已选定，[Antigravity 复核单](ANTIGRAVITY_REVIEW_QUEUE.md)仅检查逆光、阴影、海雾中的辨识度。尚未收到领取回执。

## 本地复验

在 `app` 下运行以下命令，使用现有依赖与本机 Edge。前两条核对独立审片页，后两条核对只读演示。页面与样片留在本机忽略目录。

```powershell
node scripts/build-gate-art.mjs
node scripts/check-gate-art.mjs
node scripts/build.mjs preview
node scripts/check-portal.mjs
```

在仓库根目录运行 `./tools/check-quiet.ps1 -UI`。重建 Windows Release 后运行 `./tools/check-quiet.ps1 -ReleaseUI`，核对内嵌文件和合成快照。

- 960 × 600、1280 × 720、2560 × 1080 的门心中心偏差在 0.01 像素以内。外接矩形四角不误触。键盘、减少动效、典藏和 390 像素窄窗均通过。
- 日晷、潮汐各 12 章进入和返回通过。另测快速返回、原版、典藏、窄窗、关闭动效和禁用视图过渡时的胶片回退。
- 49 项平台样例、144 项前端单测及八组无头界面测试通过。发行版内嵌 44 个前端文件与全年演示快照匹配。合成个人报告按三、八、十一月点亮刻印，门心可进入三月。 十二章按实时时钟连播 108.9 秒，期间没有新增宿主请求。片尾返回保留十二月。
- 组装和解压后各通过 12 项便携包检查。未打开原生窗口或接触玩家数据，未修改资产清单或旧体验程序。
