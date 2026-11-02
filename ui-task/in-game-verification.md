# in-game-verification — 实机/证据台账（ui-task 收尾）

约定：逐条一行，注明 **Q 编号 + 证据路径**；IN_GAME = 需要重启游戏本体；Web 侧证据不算 IN_GAME。
状态值：DONE / BLOCKED(用户侧) / TRIGGERED(Q6 复核)。

## Q5 — 桥 /settings 新页面（Web 侧，不算 IN_GAME）
- 状态：**DONE**（2026-11-03 02:50:50 本机时间，goal 收尾步骤 2）
- 证据：`ui-task/evidence/q5_bridge_smoke.json`（UTF-8 BOM，机器可读）
  - 起桥：临时桥 pid 30052（bridgeMode=temporary；若桥已在跑则复用、不杀）
  - GET http://127.0.0.1:8791/settings → HTTP 200、含 form、46386 字节
  - live ui_check：**PASS 7 / FAIL 0**（全项，含「API 契约标记（/api/v1/config 与 /api/v1/test）」）
  - 杀桥（含 8792 bridge_https 子进程）：终止后 8791/8792 均 free，residual=[]
  - allGreen=true
- 复现脚本：`ui-task/scripts/q5_bridge_smoke.ps1`（一键：起桥 → /settings 冒烟 + ui_check 全项 → 杀桥清理 → 写证据 JSON；exit 0 = 全绿）
- 注：`bridge_server.js` 首次读 `settings_page.html` 即缓存（`settingsPageCache`），浏览器要看新页需**重启桥**（OPEN_QUESTIONS Q5）；本证据由全新临时桥取得。

## Q2 — 游戏 v2.3.0 面板实机验证（IN_GAME）
- 状态：**BLOCKED(用户侧)** —— 需重启 Deadlock 才生效（VPK + 重启游戏，AGENTS §3）。v2.3.0 的 VPK（427910B）已于 11-03 02:09 部署到 addons（commit d879ffc）。

### 用户操作清单
前置：Deadlock 在部署 VPK 后完全重启（带 `-condebug` 启动，console.log 只有带该参数才落盘）；8791 桥在跑（面板保存配置 / 显示桥状态需要）。
1. 进大厅或对局，在聊天输入框敲 `/tr` 回车（无指针时先按住 Tab）→ 出 `/tr` 面板：
   - 期望尺寸 **640×520**（`LCTChatMode` 紧凑版：顶部分段、紧凑行、隐藏右上 X、右下叉号 X）。取证点 **S1**：截图（记录屏幕分辨率/缩放比）。
   - 检查：右下 × 可点关闭；服务商区是**行式卡片**（`LCTOaiListCard`，每端点一行 + keydot）。
2. ESC 打开设置面板：
   - 期望尺寸 **840×600**，左导航 + 金色主题；页脚右下「**完成并关闭**」按钮。取证点 **S2**：截图。
   - 检查：点保存能发出 `op=ui`/`op=config`（bridge.log 可查，见下）。
3. 对照 `docs/ui/settings-mockups-v1.html` 逐项比对（界面 B 审计表见 `docs/ui/ui-redesign-report.md`）。

### 日志取证点（预置）
- `logs\bridge.log`（⚠️ **UTC 时间戳，北京时间 -8h**，先换算再对时段）：
  - 开面板：`settings toggle: open/close` + `settings: opened vis=.. saveBtn=.. inChat=..`
  - 保存：`BTIPC TRQ ... op=config` / `op=ui`
  - 桥状态：`settleOk` / `settleFail` 行
- `console.log`（游戏 -condebug）：`[LCT]` 结构化行；`cmd: ... -> toggle settings panel`
- `logs\chat\<matchId>.jsonl`：聊天日志落盘（验翻译/BTIPC 管线没被面板改动打断）

### 尺寸异常 → Q6 复核触发
若 S2 实测约 800×620（而非 840×600）：引擎 CSS 级联为「首个命中胜」，`mod/panorama/styles/lingua_chat.css` L1497-1498 的「关键属性重述」840×600 块被 L700-701 的 v86 800×620 块遮蔽（「后者胜」假设下 L700 块才是死规则）。此时：OPEN_QUESTIONS Q6 的 HYPOTHESIS 被证伪 → 把 L700 块并入 L1497 块（或删除 L700 的 width/height），重建 + 重新部署 + 复验。注：L1576 附近「保持 800×620 左导航」注释为 v2.2.1 之前的陈旧注释，ESC 基础面板现由 L1497 块控制。
