# UI 改造报告 — 设置界面 / Key 配置界面（ui-task）

- 日期：2026-11-03
- 范围：界面 A（Web 设置页 `core/settings_page.html`）+ 界面 B（游戏内 /tr 面板 `mod/panorama`）
- 里程碑 commit：`d08988b`（主题 1 Key 卡片）→ `9b837c2`（主题 2 全局 UX）→ `d879ffc`（主题 3 面板审计+部署）→ 本轮（主题 4 报告与记账）
- 生效路径裁决（Q1）：全部工作在 `BabelTower-fork`；`lingua-refactor/lingua` 是重构沙箱副本，不动（Q7）。

## 界面 A：Web 设置页（`http://127.0.0.1:8791/settings`）

### 现状问题（改造前，design-brief §2.1）
1. 「服务商 Key 与端点」是 7 个平铺 input：无服务商聚合、无已配/未配状态、无「测试 Key 是否可用」入口（桥有 `POST /api/v1/test`，游戏内面板有测试按钮，网页没有）。
2. 保存 UX 粗：全局一个「保存」，无 dirty 指示、无 beforeunload 警告、无逐字段校验反馈；状态区一行字。
3. 顶栏 chips 与正文信息重复。
4. `fallbackProviders` 绿点（keydot）选择器写死在 CSS 串里（Q3，P2，未动：改动风险 > 收益）。
5. legacy 悬浮窗分组默认折叠但无视觉弱化（Q4，见下）。

### 设计决策（主题 1，commit d08988b）
- **Key 卡片行**：每个服务商一行卡片——状态点（绿=已配/灰=未配，`hasApiKey` 数据驱动，不写死 CSS 选择器串）、密码框默认隐藏 + 显示/隐藏切换、清空勾选保留（勾选=清除语义）；补回 legacy 单端点字段（`openai.apiKey/baseUrl/model`，保存后由 `migrateOpenaiProviders` 自动迁成端点列表第 1 行，不丢数据）。
- **逐服务商「测试连通性」按钮**：`POST /api/v1/test` 带 provider 参数——单测该家、不兜底、绕过词典缓存；桥响应加 `latencyMs`；结果就地显示 `✓ 耗时` / `✕ 错误`（假 Key 能看到失败原因）。
- **打码契约不变**：GET 回 `********` + `hasApiKey`；原样回传=保留原 Key；「清空」=清除。

### 设计决策（主题 2，commit 9b837c2）
- **dirty 指示**：载入后对全表单做快照，输入即变脏 → 顶栏 `#dirtyChip`「● 未保存改动」+ 底部操作条高亮 + 保存钮变色；保存成功/载入后复位。
- **离开保护**：`beforeunload` 只在变脏时警告。
- **逐字段就地校验（保存前拦截）**：Base URL 必须 http(s)（端点行 Base URL 与 legacy 字段联动提示）、端口 1–65535、翻译超时 ≥100ms、驻留 0–60s、字号 ≥6；拦截时不发请求，就地标红可修正重试。
- **保存状态三分**：已保存 / 保存失败可重试（保留 dirty）/ 保存已拦截（红色提示+定位到坏字段）。
- **顺手修 bug**：`save()` 在 provDirty 时整对象覆盖 `patch.openai` 会丢写 legacy 字段，改为合并（`tests/config.test.js` 语义护栏覆盖）。

### 改动文件
| 文件 | 改动 |
| --- | --- |
| `core/settings_page.html` | Key 卡片行/测试条/dirty 指示/逐字段校验/保存三态/openai 补丁合并 bug 修复（491 → 991 行） |
| `core/bridge_server.js` | `/api/v1/test` provider 单测语义 + 响应加 `latencyMs` |
| `ui-task/scripts/ui_check.js` | 加「全局 UX 锚点」验收项（现 7 项全过） |
| `ui-task/scripts/smoke_settings.js` | 新增：无浏览器冒烟 8 项（最小 DOM 桩 + 假数据），锁 dirty/校验/拦截/`{config}` 包装行为 |

### 验证方式与证据
- `node tests/config.test.js` 16/0、`tests/providers.test.js` 9/0、`tests/dictionary.test.js` 11/0（断言未改）。
- `node ui-task/scripts/ui_check.js` PASS 7 / FAIL 0（含「页面引用 /api/v1/test」目标态验收项、桥在线 `/settings` 冒烟 200）。
- `node ui-task/scripts/smoke_settings.js` PASS 8 / FAIL 0。

### 遗留与说明
- **chips 与正文信息重复**（问题 3）：未在本轮动——chips 承担「一眼看状态」用途，正文承担编辑用途，去重属于信息架构调整，风险大于收益，留 P2。
- **Q5 桥页面缓存**：`bridge_server.js` 首次读 `settings_page.html` 后缓存（`settingsPageCache`），改完页面要**重启桥**才能在浏览器看到新版；游戏内面板则是 VPK + 重启游戏。
- **Q4 legacy 悬浮窗分组视觉弱化程度（按 design-brief 留一段说明）**：采用三重弱信号——①分组默认折叠（SPEC 里该组无 `open:true`）；②分组名自带「（legacy，默认已关）」；③tag「v2.0.x 的显示方式」。刻意**没有**再加灰化/缩小字号：悬浮窗是被用户降级但保留的能力（想用改回 `true` 或双击 `ShowOverlay.bat`），过度 dimming 会伤害想切回旧窗的用户的可发现性；当前弱信号已足以区分「常用项」与「遗留项」，维持现状，P2。

## 界面 B：游戏内 /tr 设置面板（`mod/panorama`）

### 审计结论（主题 3，对照 `docs/ui/settings-mockups-v1.html` 优化稿）
面板结构在 10-26 ~ 11-01 实机迭代中已落地（第 86/87 版 + v2.2.0/v2.2.1 + v2.3.0），本轮逐项核对全部在位，无代码改动：

| 优化稿要求 | 现状证据 | 在位 |
| --- | --- | --- |
| 左导航 | `LCTNav` 三项：通用 / 翻译服务（带 `LCTNavProvider` tag）/ 高级 + 底部状态脚（`LCTNavFoot`） | ✓ `chat.xml` L100–115 |
| 金色主题 | 金色强调 `#c9a44e`（`lingua_chat.css` L147 等） | ✓ |
| 轨道开关 | `.LCTToggle.LCTSwitch` + `.LCTKnob`（CSS L988–1024） | ✓ |
| 分段控件 | `.LCTSeg / .LCTSegBtn / .LCTSegOn`（CSS L1026–1058） | ✓ |
| 服务商卡片 | `LCTCard` + `LCTOaiListCard` + `LCTOaiRow0–3`（v2.3.0 多端点行式，只读展示+↑↓调序+整行启停，Key 增删在网页侧） | ✓ `chat.xml` L319–363 |
| 关闭按钮右下角 | ESC 版「完成并关闭」`LCTFinishBtn` 页脚最右；/tr 版右下叉号 `LCTChatCloseBtn`（代替塞不下的中文按钮） | ✓ |
| /tr 紧凑版 | `LCTChatMode`：顶部分段 + 紧凑行 + 隐藏右上角 X（CSS L1569+） | ✓ |
| 铁律遵守 | 未用「左标签+右控件两栏」堆叠（用户已否）；行内「标题+说明」在左 + 右侧控件；不用 `align` 简写 | ✓ |

### 部署滞后修复（本轮代码外动作）
- 发现 addons 里 `pak22_dir.vpk` 停在 11-01（v2.2.1，432066B），而 v2.3.0 源码（11-02 改 `mod/`）只编译了 `dist/pak01` 未部署。
- 修复：`build.ps1` 7 文件全 ok → 产物改名 `dist/pak22_dir.vpk` → 部署到 addons（427910B，11-03 02:09，与 dist 同尺寸）。addons 无旧 `pak01_dir.vpk`（符合 AGENTS §3）。

### Q6 面板尺寸裁决（含 HYPOTHESIS 标注）
- AGENTS.md「面板视觉规范」写 `/tr 600×480 / ESC 800×620`，但更晚的两条实机反馈驱动提交已改：v2.2.0（`26a3e13`，/tr → **640×520**，因 8.5~9px 中文被压糊）+ v2.2.1（`af8db71`，ESC → **840×600** 统一，因 660 在 720p 出屏）。**裁决：以现行值为准，不回退**；AGENTS 旧尺寸笔记过期，留 OPEN_QUESTIONS Q6 记账。
- **HYPOTHESIS（未证实，标推断）**：CSS 里 v86「800×620」块（L696–700）被后段 v2.2.1「关键属性重述」840×600 块（L1497–1498）整条覆盖=死规则——前提是引擎级联语义为「同选择器后者胜」。若引擎实际「首个命中胜」，现尺寸会落回 800×620。两轮前 v2.2.1 实机截图未见异常，暂维持不动；如需确定性裁决，实机截图面板尺寸即可推翻/证实该假设。

### 用户侧验证（Q2，P2 不阻塞）
游戏内面板改动需重启游戏才生效，循环内不代劳。请用户：重启 Deadlock（带 `-condebug`）后打开 /tr 面板，核验 v2.3.0 形态——右下叉号、服务商「OpenAI 端点列表」卡片（`LCTOaiListCard` 行）、/tr 尺寸 640×520 / ESC 尺寸 840×600。Web 侧则重启桥后打开 `/settings`（Q5）。

## OPEN_QUESTIONS 终态
- P0：Q1 已裁决（生效路径=BabelTower-fork）。
- P1：无。
- P2（可留终态）：Q2 实机验证（用户重启游戏）、Q3 fallback keydot 选择器写死、Q4 legacy 分组弱化（本段已说明）、Q5 桥页面缓存、Q6 尺寸笔记过期（已裁决维持现值，HYPOTHESIS 标注级联假设）、Q7 lingua 沙箱旧副本不同步。
