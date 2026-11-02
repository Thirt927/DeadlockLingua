---
commands:
  - name: tests
    run: node tests/config.test.js && node tests/providers.test.js && node tests/dictionary.test.js
    timeout: 120
  - name: page-check
    run: node ui-task/scripts/ui_check.js
    timeout: 60
    acceptance: true
  - name: git-log
    run: git log --oneline -10
args: []
max_iterations: 40
timeout: 900
reflect_every: 5
completion_promise: UI_TASK_COMPLETE
completion_gate: required
required_outputs:
  - OPEN_QUESTIONS.md
stop_on_error: false
guardrails:
  block_commands:
    - "git\\s+push"
    - "npm\\s+publish"
    - "rm\\s+-rf"
    - "rd\\s+/s"
    - "del\\s+/s"
    - "format\\s+[a-z]:"
  protected_files:
    - "config/config.json"
    - "config/*.bak"
    - "logs/**"
    - "*.pem"
    - "*.key"
    - "policy:secret-bearing-paths"
---

# DeadlockLingua 设置界面 / Key 配置界面 改造循环

## Orientation
你是 Ralph 循环中的自主编码代理，每一轮都是**全新上下文**。
进度靠三处承载：git 历史、`ui-task/RALPH_PROGRESS.md`、代码文件本身。
每轮开工前先读（按序）：
1. `AGENTS.md` — 项目铁律（API 契约、BTIPC 白名单、编码规则、提交纪律）
2. `ui-task/references/design-brief.md` — 本任务范围、设计方向、验收清单
3. `ui-task/RALPH_PROGRESS.md` — 上轮进度与待办（先查重，不重复已做完的事）

工作目录 = lingua 项目根（`F:/agents/deadlockfanyi/lingua-refactor/lingua`），所有相对路径基于它。

## Evidence
### 离线测试（契约回归护栏）
{{ commands.tests }}

### 页面检查（含 key 测试入口等验收项）
{{ commands.page-check }}

### 近期提交
{{ commands.git-log }}

若 tests / page-check 有 FAIL：先修复再开新主题。

## Task（每轮只做一个主题，按编号推进）
对照 `ui-task/RALPH_PROGRESS.md` 勾选尚未完成的一项：

0. **首轮**：确认两个界面的**当前生效路径**（读 AGENTS.md / README / git log；游戏内面板在 `F:/agents/deadlockfanyi/BabelTower-fork/mod/panorama`，若与实际不符，记录进 `ui-task/OPEN_QUESTIONS.md`，不得凭猜测改错文件）；写初始 `ui-task/OPEN_QUESTIONS.md`（含 P0/P1 分级）；在本项目跑 `/impeccable install`（装进 `.agents/skills/impeccable`），安装失败则按 design-brief 的设计规则手工执行并记一笔。
1. **Web 设置页 · Key 卡片**（`core/settings_page.html`）：把「服务商 Key 与端点」分组改成每服务商一张卡片：状态点（`hasApiKey` 已配/未配）、**「测试连通性」按钮**（`POST /api/v1/test` 带 provider 参数，结果就地显示成功/失败/耗时）、Key 显示/隐藏切换、清空交互；保持 GET 打码回传语义（保持 `********` 再保存 = 不覆盖；勾选清空 = 清除）。
2. **Web 设置页 · 全局 UX**：未保存改动指示（输入即变脏、底部操作条高亮）、离开页面前 `beforeunload` 警告、每字段就地校验提示（如 Base URL 必须是 http(s)、int 字段数值校验）、保存成功/失败/重试状态区分。
3. **游戏内 /tr 面板**（仅当第 0 步确认了生效路径）：按 `docs/ui/settings-mockups-v1.html` 优化稿落地（左导航 / 金色主题 / 轨道开关 / 分段控件 / 服务商卡片），遵循 AGENTS.md「面板视觉规范」铁律（左标签+控件两栏已被用户否掉，勿用；关闭按钮留右下角）；按 AGENTS.md §3 重建 VPK 并改名 pak22 部署；**不要重启游戏**，在报告里标注「需用户重启游戏实机验证」。
4. **报告与记账**：写 `docs/ui/ui-redesign-report.md`（每个界面：现状问题 / 设计决策 / 改动文件 / 验证方式与证据）；按 AGENTS.md §6 在 `docs/OPTIMIZATION_LOG.md` 追加条目（日期 / 主题 / 改动文件 / 原因效果 / 验证方式 / 是否需用户测试）。
5. **终检**：全部验收标准（见 Completion）通过后，才允许输出完成标记。

## Rules
- **API 契约不变**：`GET /api/v1/config` → `{ok, config}`（apiKey 打码）；`POST /api/v1/config` 请求体必须 `{config:{...}}` 包装（平铺 body 会被桥静默忽略）；打码值回传 = 保留原 Key。
- **不碰 BTIPC**：`core/btipc/*`、`ENV_OP_RE` 白名单、位信道协议一律不动；新增 HTTP 端点可以（只读型优先），新增 op 必须同时改白名单 + `splitEnvelope` kind 映射并补测试（本任务默认不需要新增 op）。
- **密钥纪律**：`config/config.json` 是受保护文件；任何日志 / 报告 / 提交内容不得包含真实 apiKey；测试 Key 一律用假值（如 `sk-test-dummy`）。
- **Git 纪律**：每个里程碑一个 commit，message 前缀 `ui(settings):` / `ui(key-cards):` / `ui(panel):`；提交前执行 AGENTS.md §8 敏感信息检查；**禁止 `git push`**（guardrail 已拦）。
- 完整实现，禁止占位 / TODO 代码。
- 编码：`.js/.html` UTF-8；`.ps1` UTF-8 with BOM；先看清文件现有换行尾再改，不整文件换（AGENTS.md §7）。
- `tests/*.test.js` 是回归护栏：不改它们的断言；若新设计与测试冲突，写入 `ui-task/OPEN_QUESTIONS.md`（P0）并继续推进其他主题。
- 一轮一个主题；每轮结束把进展追加进 `ui-task/RALPH_PROGRESS.md`（做了什么 / 验证了什么 / 下一步 / 已知风险）。

## Completion
仅当以下**全部**为真时，输出 `<promise>UI_TASK_COMPLETE</promise>`：
1. `node tests/config.test.js && node tests/providers.test.js && node tests/dictionary.test.js` 全绿
2. `node ui-task/scripts/ui_check.js` 全绿（含「页面引用 /api/v1/test」验收项）
3. `ui-task/OPEN_QUESTIONS.md` 存在且无未解决 P0/P1（无法自行裁决的 P2 可留）
4. `docs/ui/ui-redesign-report.md` 与 `docs/OPTIMIZATION_LOG.md` 条目已写
5. 各里程碑已 git commit（`git status` 无未提交的 ui 改动）

标记输出前重读一遍上述 5 条并逐项给出证据。
