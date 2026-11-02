# RALPH_PROGRESS — DeadlockLingua UI 改造循环

> 每轮结束追加一节（做了什么 / 验证了什么 / 下一步 / 已知风险）。4096 字符上限，写满就压缩旧条目。

## 第 0–1 轮（脚手架 + Key 卡片，2026-11-03，已压缩）
- ui-task/ 脚手架（RALPH.md、ui_check.js、design-brief、OPEN_QUESTIONS）；Q1 裁决=生效路径 BabelTower-fork。
- 主题 1 落地（commit d08988b）：Key 卡片行（状态点/显示隐藏/清空 + legacy openai 字段）+ buildTestStrip() 逐服务商 POST /api/v1/test（响应加 latencyMs）+ save() openai 补丁覆盖 bug 修复；补 tests/dictionary.test.js；修 config.test.js 语法。

## 第 2 轮（Q1 裁决记账，2026-11-03）
- OPEN_QUESTIONS.md：Q1 已裁决（mod/panorama + core/ 为生效路径，lingua-refactor/lingua 是沙箱副本）；新增 Q5 桥页面缓存（改页要重启桥才在浏览器看到）。无 P0/P1 未决。

## 第 3 轮（主题 2 Web 全局 UX，2026-11-03，commit 9b837c2）
做了什么：
- `core/settings_page.html`：①dirty 指示——`formSnapshot()` 全表单+端点行快照对比，输入即变脏（端点区 input/change 委托置 provDirty），顶栏新增 `#dirtyChip`「● 未保存改动」+ `.bar.dirty` 操作条高亮、保存钮转警示色；②`beforeunload` 仅在确实变脏时警告；「重新载入」变脏时 confirm；③逐字段就地校验 `checkField`（openai.baseUrl/端点行 Base URL 必须 http(s)、port 1–65535、超时 ≥100ms、驻留 0–60s、字号 ≥6、lang 非空），`setRowError` 行内标红 + `.err` 提示行；`validateAll()` 保存前置拦截（不发请求、就地标红、滚到首错、坏端点行自动展开并写 lastTest）；④保存状态三分：保存中… / 已保存(ok) / 保存失败——可重试(bad) / 保存已拦截(bad，N 处未通过)；修原「已保存·端点列表已更新」suffix 在 cloneServerRows 后才读 provDirty 恒假的 bug（改 hadProv 提前取值）。
- `ui-task/scripts/ui_check.js`：加「全局 UX 锚点」验收项（beforeunload/field-error/validateAll/updateDirtyUI/formSnapshot/状态三分文案/新静态 id bar+dirtyChip）→ 现 7 项。
- 新增 `ui-task/scripts/smoke_settings.js`：无浏览器冒烟（vm + 最小 DOM 桩 + 全假数据 8 项）——载入后不脏/改脏复原/URL 规则/边界/保存拦截不发 POST/{config} 包装+dirty 复位/失败文案+dirty 保持/坏端点行计入。坑：桩的 comma-selector 只取第一段、closest 不查自身、style 被 setAttribute 换字符串，三处都修过。
- `docs/OPTIMIZATION_LOG.md` 追加第百轮条目（主题 1+2 合并记账，AGENTS.md §6）。
验证：
- tests 三套 16/0+9/0+11/0 全绿（断言未改）；ui_check PASS 7/FAIL 0（桥在线 /settings 冒烟 200）；smoke_settings PASS 8/FAIL 0。
下一步：
- 主题 3 游戏内 /tr 面板：按 `docs/ui/settings-mockups-v1.html` 优化稿 + AGENTS.md 视觉规范铁律（800×620 ESC / 600×480 /tr 紧凑、左导航、金色、右下角关闭、禁两栏布局）改 mod/panorama，重建 VPK 改名 pak22 部署（不重启游戏，报告注明）；
- 主题 4 报告 `docs/ui/ui-redesign-report.md`（OPTIMIZATION_LOG 已有第百轮条目，报告可引用）；
- 用户侧：重启桥看 Web 页 Key 卡片 + 全局 UX；主题 3 落地后重启游戏验证。
已知风险：
- 桥页面缓存（Q5）：浏览器验证需重启桥；
- 端点区编辑卡 ni/mo 仅在 change 时落值（input 只置 provDirty）——变脏粒度=失焦，可接受；
- legacy openai 字段与端点行并存，打码「********」= 不覆盖原值语义由 config.test.js 锁定。
