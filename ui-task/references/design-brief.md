# Design Brief — DeadlockLingua 设置界面 / Key 配置界面改造

> 本文件是 `ui-task/RALPH.md` 循环的设计依据。开工前必读 `AGENTS.md`（项目铁律）。

## 1. 范围（两个界面）

### 界面 A：Web 设置页（主战场）
- 文件：`core/settings_page.html`（单文件：CSS + DOM + SPEC 驱动表单，约 490 行）
- 服务：桥 `http://127.0.0.1:8791/settings`（AGENTS.md 记载的第二个设置入口）
- 当前结构：sticky 顶栏（标题 + 状态 chips）→ 提示 note → SPEC 驱动的 `<details>` 分组表单（翻译服务 / 服务商 Key 与端点 / 游戏内显示 / 聊天日志 / 悬浮窗 legacy / 其他）→ 底部固定操作条（保存 / 重新载入 / 状态）

### 界面 B：游戏内 /tr 设置面板（先确认再动）
- 记载路径：`F:/agents/deadlockfanyi/BabelTower-fork/mod/panorama`（chat.xml + lingua_chat.js + 面板样式）
- ⚠️ lingua 目录没有 `mod/`，**面板生效路径必须以 AGENTS.md / git log / 实际部署为准先确认**（RALPH.md 第 0 步）；确认不了就记 `ui-task/OPEN_QUESTIONS.md`，不要猜。
- 设计稿：`docs/ui/settings-mockups-v1.html`（1:1 复刻现状 + 优化稿；优化稿方向 = 左导航、金色主题、行内「标题+说明」左 + 右侧 300px 控件、轨道开关、分段控件、服务商卡片）
- AGENTS.md「面板视觉规范」铁律：左标签+右控件两栏版被用户否掉过（勿回退）；关闭按钮必须在右下角（Tab 全屏界面挡不住的位置）；改面板要重建 VPK + 改名 pak22 部署（AGENTS.md §3），**游戏重启才生效，循环内不重启游戏**

## 2. 现状问题清单（起点，动手前自己再核实一遍）

界面 A（`settings_page.html`）：
1. **Key 组是平铺 input 列表**（「服务商 Key 与端点」7 个字段）：无每服务商视觉聚合、无已配/未配状态、无「测试 Key 是否可用」入口（桥已有 `POST /api/v1/test`，游戏内面板有「测试」按钮，网页没有）
2. **保存 UX 粗**：一个全局「保存」，无 dirty 指示、无 beforeunload 警告、无逐字段校验反馈；状态区只有一行文字
3. 顶栏 chips 与正文信息重复（服务商/入站语言等在 chip 和分组里各出现一次）
4. `fallbackProviders` 的绿点（keydot）逻辑写死在 CSS 选择器串里（`#f_fallbackProviders_microsoft...`），加服务商要改多处，脆弱
5. legacy 悬浮窗分组默认折叠是对的，但没有视觉弱化，容易误以为常用项

界面 B：以 `docs/ui/settings-mockups-v1.html` 的「优化稿」为准（现状复刻部分只作对照）。

## 3. 设计方向（不许自由发挥的约束）

- 视觉语言沿用现状深色 + 金色：`--bg:#0c0e12 --surface:#131920 --line:#232a34 --text:#e6eaf0 --dim:#8a93a3 --accent:#c9a44e --ok:#4e8c7a --bad:#c2564b --warn:#d08a3e`
- 游戏内面板按 AGENTS.md 设计令牌：1930s 纽约氧化黄铜/铜绿/羊皮纸（fork 里 `$script:T`）
- 卡片化：每个服务商一张卡片（名称 + 状态点 + Key/端点字段 + 「测试连通性」按钮 + 结果就地显示：成功/失败/耗时，假 Key 时明确提示失败原因）
- 控件偏好（与用户既有审美一致）：轨道开关（toggle）代替方框 checkbox、分段控件（segmented）代替长 select、状态点代替纯文字
- 中文文案保持现用语气（简短、无废话）；字段名/提示词不引入新术语
- 不引入外部依赖（无框架、无 CDN、无图片资源），保持单文件/纯静态

## 4. 不可破坏的契约（红线）

- `GET /api/v1/config` → `{ok, config}`，apiKey 打码（`********` + `hasApiKey` 标志）
- `POST /api/v1/config` 请求体 `{config:{...}}` 包装；**平铺 body 会被桥静默忽略**
- 打码回传语义：保存时若 Key 字段仍为 `********` 原样 → 不覆盖真 Key；勾选「清空」→ 清除
- 新增只读 HTTP 端点允许；**BTIPC op 白名单（`ENV_OP_RE`）、位信道协议、`core/btipc/*` 一律不动**
- `tests/config.test.js` / `providers.test.js` / `dictionary.test.js` 断言不改（契约护栏）
- `config/config.json` 受保护；任何日志/报告/commit 不得出现真实 apiKey

## 5. 验收（与 RALPH.md 的 Completion 对应）

1. `node tests/config.test.js && node tests/providers.test.js && node tests/dictionary.test.js` 全绿
2. `node ui-task/scripts/ui_check.js` 全绿 —— 注意其中「页面引用 /api/v1/test」是**目标态**验收项：改造后页面必须真有 Key 测试入口
3. `docs/ui/ui-redesign-report.md` + `docs/OPTIMIZATION_LOG.md` 条目（AGENTS.md §6 格式：日期/主题/改动文件/原因效果/验证方式/是否需用户测试）
4. 里程碑 commit 齐；界面 B 若有改动，报告标注「需用户重启游戏实机验证」
5. 用户侧唯一动手点：界面 B 的游戏重启验证；其余全自动化

## 6. 参考文件

- `docs/ui/settings-mockups-v1.html` — 面板现状复刻 + 优化稿（界面 B 主依据；界面 A 审美参照）
- `docs/ui/panel-v1-general.png` / `panel-v1-service.png` — 面板 v1 截图
- `docs/https-panel.md` — https 通道背景（设置页 chips 的「桥在线」语义来源）
- `core/bridge_server.js` 头部注释 — API 端点清单（/translate /test /config /health /diag）
