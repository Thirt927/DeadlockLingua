# OPEN_QUESTIONS — DeadlockLingua UI 改造循环

> 规则：P0/P1 未解决会阻塞 completion gate；能自行裁决的就直接裁决并留痕，剩下的记在这里。P2 可留在终态。

## P0（已裁决）

- [x] **Q1 游戏内 /tr 面板的生效路径 —— 已裁决（2026-11-03，第 1 轮）**：
  - 结论：**本循环的全部工作（Web 页 + 游戏内面板）以 `F:/agents/deadlockfanyi/BabelTower-fork` 为项目根**：
    - `mod/panorama/`（chat.xml / hudchat.xml / scripts/lingua_chat.js）在本仓库内 ✓
    - Web 设置页 `core/settings_page.html`、桥 `core/bridge_server.js`（8791）也在此仓库 ✓
    - 部署产物：addons 目录下存在 `pak22_dir.vpk`（BabelTower mod 产物名，AGENTS.md §3 约定）✓
    - 桥自启动：`scripts/babel_bridge_autostart.vbs`（gitignore 的本机脚本）以自身所在仓库为根启动 `core/bridge_server.js`；本仓库有 `portable-node/node.exe` ✓
  - 旁支 `F:/agents/deadlockfanyi/lingua-refactor/lingua`（含 `BROOKS-SWEEP-REPORT.md`、无 portable-node）是**重构沙箱副本，不是本循环的生效路径**；RALPH.md 里"lingua 项目根"的措辞按 BabelTower-fork 解释。
  - 界面 B（游戏内面板）允许按 `mod/panorama` + `docs/ui/settings-mockups-v1.html` 优化稿实施，仍需 VPK 重建部署（游戏重启才生效，Q2）。

## P1（无）

（无）

## P2（不阻塞）

- [ ] Q2 **面板改动的实机验证**：游戏内面板改动需重建 VPK + 重启游戏（AGENTS.md §3），循环内不能代劳。报告中标注「需用户重启游戏实机验证」即可，属用户侧唯一动手点，不算 gate 阻塞项。
- [ ] Q3 `fallbackProviders` 的 keydot 选择器写死问题（design-brief §2.4）：随 Key 卡片改造一并重构即可，无需单独立项。（第 1 轮：secret 字段状态点已用 `keyState[prov]` 数据驱动；fallback 组 4 个 id 写死的选择器仍在，改动风险 > 收益，留 P2。）
- [ ] Q4 legacy 悬浮窗分组的视觉弱化程度：按 design-brief 审美裁决，报告中留一段说明。
- [x] Q5（第 103 轮结案 2026-11-03：bridge_server.js `settingsPageHtml()` 改 mtime 感知自动失效，页面改动浏览器 F5 即生效、无需重启桥；原「首次读后缓存到进程退出」行为已废弃） **桥的页面缓存**：`bridge_server.js` 首次读 `settings_page.html` 后缓存（`settingsPageCache`），改完页面要**重启桥**才在浏览器看到；部署说明/报告要注明。游戏内面板则是 VPK + 重启游戏。
- [ ] Q6 **面板尺寸的 AGENTS 笔记已过期（第 4 轮审计，2026-11-03，自行裁决）**：AGENTS.md「面板视觉规范」写 ESC=800×620 / /tr=600×480（10-26/10-27 用户确认值），但更晚的两条实机反馈驱动提交已改尺寸：v2.2.0（`26a3e13`，/tr 600×480→640×520，因 8.5~9px 中文被压糊）+ v2.2.1（`af8db71`，ESC 800×620/860×660 不一致→统一 840×600，因 660 在 720p 出屏）。**裁决：以 v2.2.1 现行尺寸为准（/tr 640×520、ESC 840×600），不回退**——它们比 AGENTS 笔记更晚且源自用户实机反馈；AGENTS.md 的旧尺寸描述由主题 4 报告说明。CSS 里 v86「800×620」块被 v2.2.1「关键属性重述」840×600 块（同选择器靠后）整条覆盖，是**死规则**，无功能影响，不动（引擎级联语义未证实，风险>收益）。
- [ ] Q7 **lingua 沙箱副本的 `core/settings_page.html` 是 491 行旧版（CRLF、无 Key 卡片）**：Q1 已裁决生效路径=BabelTower-fork（991 行新版）；lingua 目录下未跟踪的旧副本**不在本循环范围**，不需要同步，避免误改。
