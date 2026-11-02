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

## 第 6 轮（主题 5 终检复验, 2026-11-03）
做了什么：
- 5 条 Completion 逐项取证复验：①tests 16/0+9/0+11/0 全绿；②**临时起桥**(25s timeout 守护)后 `/settings` 冒烟 200,ui_check 全项 **PASS 7/FAIL 0**(含「页面引用 /api/v1/test」项),验证后已杀桥(8792 bridge_https 子进程一并退出)；③`ui-task/OPEN_QUESTIONS.md` 在位：P0 仅 Q1 且已裁决、P1 无、P2(Q2/Q3/Q4/Q5/Q6/Q7)不阻塞；④`docs/ui/ui-redesign-report.md` + OPTIMIZATION_LOG 第百轮/百零一轮条目在位；⑤`git status` 干净。
- 桥日志时间戳确认为 UTC(北京-8),与 AGENTS 注记一致。
验证：同上五条；日志 `logs/bridge_iter_test.log`(gitignored)记录本次起桥无 error。
下一步：无剩余主题。用户侧收尾：重启游戏验 v2.3.0 面板(Q2)、重启桥看 /settings(Q5)；若尺寸异常按 Q6 HYPOTHESIS 复核 CSS 级联。

## 第 7 轮（收尾复验 + Q5 取证 + Q2 预置，2026-11-03，commit `ui(verify):` 见 git log）
做了什么：
- 机械复验 5 项：①tests 16/0+9/0+11/0 全绿；②ui_check 全绿——桥未起时 **PASS 6/0 + skip 说明**(live「/settings 冒烟」项在 8791 不可达时自动 skip 且不计失败；「页面引用 /api/v1/test」项是静态锚点检查，始终运行)，临时桥下 live **PASS 7/0**；③`git status` 无未提交 ui 代码改动(仅本轮新增的 ui-task 证据/脚本未跟踪)；④`docs/ui/ui-redesign-report.md` + OPTIMIZATION_LOG 第百轮/百零一轮条目在位；⑤OPEN_QUESTIONS 无 P0/P1(Q1 已裁决，P2×6 可留)。
- Q5 取证：新增 `ui-task/scripts/q5_bridge_smoke.ps1`（起桥 → /settings 冒烟 + ui_check 全项 → 杀桥含 8792 bridge_https 子进程 → 写证据 JSON；桥已在跑则复用不杀；临时桥 25s 起来守护）。跑一遍：HTTP 200/46386B、ui_check PASS 7/0、allGreen=true，证据落 `ui-task/evidence/q5_bridge_smoke.json`（临时桥 pid 30052，杀毕 8791/8792 均 free）。
- Q2 预置：`ui-task/in-game-verification.md`（Q5 DONE 行 + Q2 BLOCKED(用户侧) 行；用户操作清单 /tr 640×520 + 右下 X + 行式服务商卡、ESC 840×600「完成并关闭」，截图点 S1/S2 + bridge.log(UTC)/console.log/jsonl 取证点 + 尺寸异常→Q6 CSS 级联复核触发路径 L700 vs L1497 块）。
- OPTIMIZATION_LOG 追加第百零二轮条目。
验证：tests 16/0+9/0+11/0；离线 ui_check 6/0（skip 不计失败）；live ui_check 7/0；q5_bridge_smoke.ps1 exit 0、证据 JSON allGreen=true。
下一步：等用户重启游戏完成 Q2（IN_GAME，BLOCKED 用户侧不算失败）；若 ESC 版实测 800×620 → Q6 假设被证伪，按 in-game-verification.md 触发路径改 CSS 并更新 OPEN_QUESTIONS。
