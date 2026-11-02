# RALPH_PROGRESS — DeadlockLingua UI 改造循环

> 每轮结束追加一节（做了什么 / 验证了什么 / 下一步 / 已知风险）。4096 字符上限，写满就压缩旧条目。


## 第 3 轮（主题 2 Web 全局 UX，2026-11-03，commit 9b837c2）
做了什么：
- `core/settings_page.html`：dirty 指示（全表单快照+顶栏 `#dirtyChip`+操作条高亮）、beforeunload 变脏才警告、逐字段就地校验（Base URL http(s)/port/超时/驻留/字号边界）保存前拦截、保存状态三分（已保存/保存失败可重试/保存已拦截）；修 hadProv 时机 bug。
- `ui-task/scripts/ui_check.js` 加「全局 UX 锚点」验收项（现 7 项）；新增 `ui-task/scripts/smoke_settings.js` 无浏览器冒烟 8 项（假数据）锁行为。
- `docs/OPTIMIZATION_LOG.md` 第百轮条目（主题 1+2 合并记账）。
验证：tests 16/0+9/0+11/0；ui_check PASS 7/FAIL 0（/settings 冒烟 200）；smoke PASS 8/0。

## 第 4 轮（主题 3 游戏内 /tr 面板审计 + VPK 重建部署，2026-11-03，commit d879ffc）
做了什么：
- 审计 `mod/panorama/layout/chat.xml` + `styles/lingua_chat.css` 对 `docs/ui/settings-mockups-v1.html` 优化稿：左导航/金色/轨道开关/分段/服务商卡片/页脚右下角关闭（ESC 版「完成并关闭」、/tr 版右下叉号 X）全部在位；/tr 紧凑版 LCTChatMode=顶部分段+紧凑行+隐藏右上 X，也全部在位。主题 3 的**结构落地在 10-26~11-01 实机迭代中已完成**（第 86/87 版 + v2.2.0/v2.2.1 + v2.3.0），本轮无代码改动。
- 发现部署滞后：addons 里 `pak22_dir.vpk` 停在 11-01（v2.2.1，432066B），而 v2.3.0（多端点服务商行式 LCTOaiListCard）源码 11-02 改了 mod/ 但**只编译了 dist/pak01 未部署**。本轮已 `build.ps1`（7 文件全 ok）→ 改名 `dist/pak22_dir.vpk` → 部署到 addons（427910B，11-03 02:09）。addons 无旧 pak01_dir.vpk（符合 AGENTS §3）。
- OPEN_QUESTIONS 新增 Q6（AGENTS 面板尺寸笔记已过期：现行 /tr 640×520 + ESC 840×600 是 v2.2.0/v2.2.1 实机反馈驱动值，比 AGENTS 的 600×480/800×620 更晚，裁决维持现值不回退；CSS 里 v86 800×620 块被后段 840×600 块整条覆盖=死规则，不动）+ Q7（lingua 沙箱里未跟踪的旧 settings_page.html 不在范围，不同步）。
验证：
- `node --check lingua_chat.js` OK；`scripts/lingua_chat_simtest.js` PASS 70/0；build.ps1 7/7 ok；VPK 已部署（dist 与 addons 同 427910B）。
- tests 16/0+9/0+11/0；ui_check PASS 7/FAIL 0（在 BabelTower-fork 里复跑）。
下一步：
- 主题 4：写 `docs/ui/ui-redesign-report.md`（界面 A：Key 卡片+全局 UX；界面 B：审计结论+部署滞后修复；含 Q6 尺寸裁决说明）+ OPTIMIZATION_LOG 追加条目；提交。
- 主题 5 终检：5 条 Completion 逐项取证（注意 OPEN_QUESTIONS 无 P0/P1；P2 可留）。
- 用户侧：重启游戏验证 v2.3.0 面板（右下叉号/端点列表卡/尺寸 640×520）；重启桥看 Web 页（Q5）。
已知风险：
- CSS 级联（同选择器靠后者胜）是**推断**（HYPOTHESIS）：v86 800×620 块为死规则的前提；若引擎实际是「首个命中胜」则现尺寸=800×620，Q6 需要实机截图裁决。两轮前 v2.2.1 的实机截图未见异常，暂维持不动。
## 第 5 轮（主题 4 报告 + 主题 5 终检, 2026-11-03）
做了什么：
- 写 `docs/ui/ui-redesign-report.md`（界面 A：Key 卡片+全局 UX 现状/决策/文件/证据；界面 B：mockups-v1 逐项审计表 + 部署滞后修复 + Q6 尺寸裁决（级联=HYPOTHESIS）+ Q2 用户重启说明；OPEN_QUESTIONS 终态盘点：P0 已裁决、P1 无、P2 五项可留）。
- `docs/OPTIMIZATION_LOG.md` 追加第百零一轮条目（主题 3+4）。
- `.gitignore` 补 `DeployLinger.bat`（本机部署脚本含 E:/F: 绝对路径,§8 不入库；git check-ignore 确认生效）。
- 压缩本文件旧条目(0–2 轮合并),控制长度。
验证：tests 16/0+9/0+11/0；ui_check PASS 7/FAIL 0；smoke PASS 8/FAIL 0；`git status` 无未提交 ui 改动(本轮 commit 后)。
下一步：用户侧实机验证(Q2 重启游戏 / Q5 重启桥)——循环内已无剩余主题；若用户反馈尺寸异常,按 Q6 的 HYPOTHESIS 复核 CSS 级联。
