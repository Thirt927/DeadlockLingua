# RALPH_PROGRESS — DeadlockLingua UI 改造循环

> 每轮结束追加一节（做了什么 / 验证了什么 / 下一步 / 已知风险）。4096 字符上限，写满就压缩旧条目。

## 第 0 轮（任务初始化，2026-11-03）
- 做了什么：创建 ui-task/（RALPH.md、scripts/ui_check.js、references/design-brief.md、OPEN_QUESTIONS.md）。
- 验证：`node ui-task/scripts/ui_check.js` 现态 = PASS 5 / FAIL 1（唯一 FAIL = 页面未引用 /api/v1/test，Key 测试入口缺失，属目标态验收项）。`node tests/config.test.js` PASS 14/0。
- 下一步：执行 RALPH.md 第 0 步任务（确认界面 B 生效路径 → 解决 OPEN_QUESTIONS Q1 → impeccable install → 进入第 1 主题 Key 卡片）。
- 已知风险：Q1 确认不了就降级界面 B；桥 8791 在线时 ui_check 会跑 /settings 冒烟，改坏页面会立刻被 acceptance 项拦下。

## 第 1 轮（修护栏 + 主题 1 Key 卡片，2026-11-03）
做了什么：
- 修 `tests/config.test.js`（上一轮遗留的未跟踪文件）：3 处 `}] });` 提前关闭 t() 回调 → 语法错误 L124；改成 `}] },` 后全绿。
- 新建 `tests/dictionary.test.js`（11 项）：锁 `isLearnable(text, translation, detectedLanguage)` 纯函数契约。坑：参数序 3 参，不是 record() 的 4 参。
- `core/settings_page.html`（主题 1 落地）：
  - 「服务商 Key 与端点」组补回 legacy SPEC 字段 `openai.apiKey/baseUrl/model`（带 legacy 说明 hint；桥端 normalize 自动迁行）；
  - secret 字段改 Key 卡片行：状态点（keyState[prov] 绿/灰）+ 密码框默认隐藏 + 「显示/隐藏」切换 + 原「清空」勾选保留；readField 选择器改 `input[type="password"], input[type="text"]`；
  - 新增 `buildTestStrip()`：组内「测试连通性」行，5 个服务商按钮 POST `/api/v1/test` `{provider}`，就地显示 ✓耗时/✕错误（优先用响应 latencyMs）。
  - 修 save() 覆盖 bug：`provDirty` 时 `patch.openai` 改 `Object.assign({}, patch.openai, {providers})`（否则 legacy 字段被整对象覆盖丢写）。
- `core/bridge_server.js`：`/api/v1/test` 加 provider 参数单测语义（iteration 1 已改，未提交）+ 成功/失败响应带 `latencyMs`。
- `ui-task/OPEN_QUESTIONS.md`：Q1 裁决=生效路径 BabelTower-fork（mod/panorama + core/；lingua-refactor/lingua 是沙箱副本不算）；新增 Q5 桥页面缓存（改页要重启桥）。
- .gitignore 加 `.ralph-runner/`。
验证：
- `node tests/config.test.js` PASS 16/0；`tests/providers.test.js` 9/0；`tests/dictionary.test.js` 11/0。
- `node ui-task/scripts/ui_check.js` PASS 6/FAIL 0（含 SPEC key 未缩水、/api/v1/test 引用、桥在线 /settings 冒烟 200）。
下一步：
- 主题 2 全局 UX（dirty 指示 / beforeunload / 逐字段校验 / 保存状态区分）；
- 主题 3 游戏内 /tr 面板（Q1 已放行 mod/panorama；按 mockups-v1 优化稿，改动后 VPK 重建 pak22，不重启游戏，报告注明）；
- 主题 4 报告 + OPTIMIZATION_LOG；用户侧：重启桥验证 Key 卡片/测试按钮，重启游戏验证面板。
已知风险：
- 桥页面缓存 → 浏览器里看不到新页要重启桥（Q5）；
- keydot fallback 组 4 个 id 写死（Q3）仍留 P2；
- legacy openai 字段与行式并存：GET 回传 mask「********」= 不覆盖原值语义已由 config.test.js 锁定。
