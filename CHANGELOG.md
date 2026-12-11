# Changelog

所有重要变更都会记录在此文件。

## v2.3.1 (2026-12-11)

### 修复

- **网页设置「测试连接」测的不是你填的 Key**:`POST /api/v1/providers/test` 现在接受未保存的
  `baseUrl / model / apiKey / keys` 覆盖(打码串一律忽略),填完先测、通过再保存。
- **Key 失效后不回落免费 Bing**:端点行连不上时不再「第一行失败就废掉整个列表」,连接真超时
  (AbortController 硬截止)、超时/连不上的端点 60s 退避、主阶段只用总预算的 55%(上限 9s),
  回退链吃剩余预算 —— 坏 Key 只浪费第一次,之后直接走 Bing。
- **远端零 Key 端点不再发空 Bearer**:只有本地地址(localhost / 127 / 10 / 192.168 / 172.16-31 / ::1)
  才允许免 Key 行。
- **填了 Key 保存后却没了**:`applyMaskedUpdate` 不再让端点回填覆盖用户显式填的 `openai.apiKey`,
  而是把它写进第一个没有可用 Key 的启用行。
- **400 报错不再含糊**:`Model Not Exist` 类错误明确提示「模型名不存在,用『获取可用模型』挑一个」。
- **游戏内 Key 失效提示**:长串技术报错换成一句人话(「⚠ 翻译 Key 失效,请在设置里换一个」),
  同类错误 30s 只提示一次,不再糊在角色身上;原始报错只写 `logs/bridge.log`。
- **出站看门狗**:`outgoingTimeoutMs()` = 设置超时 + 6s,避免桥刚回退成功、mod 已按原文发出。
- **「测试连接」报「翻译服务返回为空」**:思考型模型(DeepSeek v4/flash 等)会先把预算烧在
  `reasoning_content` 上、正文为空,旧探活只给 8 tokens 必空。现在探活与翻译都默认关思考
  (`openai.disableThinking`,`DEFAULTS` 为 true;端点不认该参数会自动去掉重试),只回思考内容的
  端点也算测试通过,并在设置页给出「关闭思考模式(推荐)」开关。

## v2.3.0 (2026-11-02)

### 新增

- **服务商管理 v4(DSH 行式,多端点 + 多 Key 池)**:
  - 一行一个提供商,行序 = 回退顺序;行内可挂多把 Key(自动轮询躲限额),
    失败 Key 自动冷却跳过(429→60s,401/403→300s)、恢复后自动回池。
  - 端点级测试、模型目录获取(打端点 /models)、内置目录(DeepSeek/OpenAI/Ollama 本地)
    与自定义 OpenAI 兼容端点双模式添加、删除两步确认。
  - **Key 只写**:保存后任何读口(游戏面板/网页/API)只回脱敏描述符(如 `sk-…abcd`),
    明文只存本地 config/config.json。
  - 旧 `openai.apiKey` 单端点首次读取时自动包成第 1 行,不丢数据。
  - 网页设置页(`/settings`)行式端点分组;游戏内 /tr「服务商」页新增「OpenAI 端点列表」
    紧凑行(调顺序/整行启停;Key 增删在网页页管)。
  - 桥端新增 `POST /api/v1/providers/test` 与 `POST /api/v1/providers/models`;
    `op=ui` 下行新增 `openaiRows` 端点摘要;全部端点挂后隐式补 Bing 免 Key 兜底。

### 修复

- `lingua_chat.js` 清理 8 个死函数与 347 处未用 catch 参数(ES2019 可选 catch 绑定)。

## v2.2.2 (2026-11-02)

### 新增

- **顶栏气泡驻留（linger）**：官方顶栏气泡在 `.ChatMessage.Expired` + 0.3s CSS 淡出后
  立即消失，而 BTIPC 译文常是 10~30s 后才到，导致「翻译没完气泡就没影」。
  新增驻留胶囊：译文在途/刚送达时不让气泡视觉消失，送达后再驻留可配置秒数
  （`ui.hudLinger` 默认开、`ui.hudLingerSeconds` 默认 8s，0 = 只在途保活；
  Web 设置页「顶栏气泡驻留」可开关）。
- 桥端 `POST /api/v1/config` 接受 `ui.hudLinger` / `ui.hudLingerSeconds`。

### 修复

- **v2.2.0 快捷判定误伤顶栏普通聊天（回归）**：`readMessageRow` 的 HUD 分支用
  `findChild(row, "TargetHeroImage")` 判「快捷发言」，但新版顶栏**每一行**都挂着
  HeroBadge/HeroImage 等结构性子节点，`findChild` 必命中 → 顶栏所有普通聊天气泡
  被 `shouldSkip` 整局跳过，气泡不再出译文（聊天框仍秒翻译，用户 2026-11-02 实机报告）。
  改为内容感知判定：行类名 `Ping`/`PingRepeatable`/`PingRepeated` + `PingLabel`
  确实有文字才算快捷；`TargetHeroImage` 结构存在性不再参与判定（仅保留注释说明）。
  底部聊天行同步收紧为同一判定（含 `MessageContents.Ping`）。

## v2.2.0 (2026-10-27)

### 新增

- **ESC 菜单「翻译设置」入口**：运行时注入到 ESC 左栏，点击把现有 `LCTSettingsPanel`
  临时挂到 `CitadelHudEscapeMenu` 下打开，关闭/ESC 菜单收起时自动挂回聊天布局。
  - 复用同一个 `State` 与 BTIPC 客户端，不复制面板、不额外占用窄带信道；
  - 不覆盖 `hud_escape_menu.xml`，可与 QOL Lock / Show Rank 等同样改 ESC 菜单的 mod 共存；
  - 打开时创建全屏遮罩，挡住 `EscapeBackground` 的 resume 点击。
- ESC 菜单有原生鼠标指针，面板可以直接点，不再需要「按住 Tab 出指针 + 点右下角」。
- `pollSteamIdRoster` 在 ESC 关闭时兜底把面板收回聊天布局，避免状态错位。
- **设置面板第一版视觉**：ESC 入口 800×620 左导航（通用 / 翻译服务 / 高级）；
  `/tr` 640×520 紧凑版（顶部分段、紧凑行）。金色主色、行内「标题 + 说明」在左、
  控件在右；开关改为轨道+圆点，显示/发送改分段按钮，服务商改 5 张卡片，
  凭证卡带显示 Key，底部「测试连接 / 保存 / 完成并关闭」。
- **聊天框内单条消息语言覆盖**：`//sd 俄语 正文` / `//ru 正文` 只发指定语言的译文（一次性，
  下一条恢复默认）；`//随便 正文` 丢掉前缀后按设置页的出站方式翻译正文；未知语言报错且不发。

### 修复

- **非拉丁语种被当成纯符号跳过**：`shouldSkip` 原用 `/^[\d\s\W_]+$/`，而 JS 的 `\W` 把西里尔、
  希腊、假名、韩文等非 ASCII 字母全部算作符号 → 俄语聊天永远不翻译。改为按 Unicode 区段
  枚举字母（`hasLetterChar`）：`нет` / `こんにちは` / `안녕` / `مرحبا` 均正常翻译，
  `!!!` / `123 456` / `👍👍` 仍跳过。
- **`/tr` 紧凑版文字挤压**：字号被压到 8.5~9px 后中文字形变小发糊。紧凑版改为 640×520，
  只压缩容器尺寸与留白，字号贴近 800 版（正文 ≥10.5px），内容靠页面自身滚动。
- **`/tr` 紧凑版没有关闭按钮**：恢复右上角 X（此前被 `visibility: collapse` 隐藏）。
- **快捷发言不再翻译**：聊天轮盘的 Preset 文本（Ping 行 / `PingLabel`）由引擎按各客户端
  语言本地化，`shouldSkip` 直接跳过；桥端字幕浮层也不再接收 HUD 行副本。

### 新增（https 面板通道，2026-10-24）

- **下行回到「一个 RTT」**：隐藏 HTML 面板加载受信任的 `https://localhost:8792/bridge`，
  页面同源 `fetch('/api/v1/*')` 拿到整条结果写入 `document.title`，游戏侧导航 + 读 title。
  参考上游 BabelTower [`docs/btipc-https-v1.md`](https://github.com/c1375rick/BabelTower/blob/main/docs/btipc-https-v1.md)
  的语义自行实现；详细说明见 [`docs/https-panel.md`](docs/https-panel.md)。
  - `core/bridge_https.js`：8792 TLS 终结（独立进程），把 `/bridge` 与 `/api/v1/*` 原样代理回 8791；
    证书缺失/口令错 → 退出码 3（不视为故障），上游不通 → 502 不退出。
  - `scripts/gen_bridge_cert.ps1`：自签证书（CN=BabelTower-localhost，SAN 含 `localhost` /
    `127.0.0.1` / `::1`，EKU serverAuth）+ `-Trust` 写 `CurrentUser\Root`（certutil）+ `-Untrust`。
  - 游戏侧探针：开机 `op=ui` 拿桥声明的 `httpsPanel` 能力，1.2s 后导航一次 `op=health`；
    判活 → 本会话走 https；判死 → **整局留在 BTIPC**（不发死请求）。
  - 降级：硬失败（页面没加载 / 面板不可用 / 超长 payload 截断）把 job 原样交回 BTIPC 重做；
    软失败（页面活了但慢）按原语义结算；连续 3 次硬失败 → 本会话放弃 https。
  - 桥端 `op=ui` 增加 `httpsPanel` / `httpsPort`；`config.https`（enabled/port/pfx/passFile）
    默认开启；证书不存在时桥只记一条 info，不启动子进程。
- **BTIPC 位泵保留为兜底**：证书没装、Steam 没重启、探针判死、连续硬失败，任何一条都自动回到
  BTIPC，不需要用户切换。

### 性能（BTIPC 提速 Phase 1，2026-10-24）

- **桥端尾随改为 `fs.watch`**：`core/overlay.js` 不再用 800ms 固定轮询，改为 watch + 40ms 去抖，
  另留 1.5s 兜底轮询（watch 漏事件/文件被重写时仍能追上）。单条消息平均少等 ~0.4s、最坏少等 0.8s。
- **首拍等待 1.2s → 0.3s**（`INITIAL_SHOT_DELAY_MS`）：桥现在 ~50ms 就能读到 REQ 行，
  不必再按 1s 轮询留余量；若 watch 失效退回轮询，前几轮全 0/BUSY 由「4 轮全 0 判 bridge_down」
  与同轮幂等重投兜底。
- **BUSY 退避 500ms → 180ms**：翻译未就绪时不该按一整轮的节奏退让。
- **翻译服务商复用连接**：`openai` / `deepl` / `google` / `microsoft` 加 `keepAlive` Agent
  （Bing 原本已有），省掉每条消息一次 TCP+TLS 握手（实测 100~300ms）。
- **阶段计时**：桥端 `BTIPC RSP` 行补 `+Nms`（TRQ→RSP，即桥内翻译+编码耗时），
  与游戏侧 `dt` / `DONE total` 对账用。
- `tests/btipc/route.test.js` 桩掉 `child_process`：受限沙箱里 `tasklist` 被拒（EPERM）时
  测试不再卡死，与路由本身无关。
- **预估收益**：60B 译文端到端 ~5.7s → ~3.6s（-35%）。**需实车验证**：
  看 `logs/bridge.log` 的 `BTIPC RSP ... +Nms` 与游戏 `console.log` 的 `BTIPC: r=.. dt=..` / `DONE total=..`。

### 文档 / 结论更正（2026-10-24）

- **「HTML 面板 / CEF 已死」的结论作废**：那是 2026-10-01 只测 `http://` / `data:` / `file://`
  三种 scheme 得出的过度概括。引擎的真拦点是**证书链**（`error:-202` = `ERR_CERT_AUTHORITY_INVALID`）；
  上游 BabelTower 2026-10-15 已用「本机自签证书 + `CurrentUser\Root` + 完全重启 Steam」跑通
  受信任 `https://localhost` 面板通道，下行 **<1s**（本版 BTIPC 位泵 2~6 秒）。
- **本版仍未实现该通道**，延迟现状不变；移植清单见 [`docs/UNIMPLEMENTED.md`](docs/UNIMPLEMENTED.md)「一、6」。
- 涉及文档：`AGENTS.md`（§4/§7）、`docs/architecture.md`（§8.1/§10）、`docs/btipc-v1.md`、
  `docs/UNIMPLEMENTED.md`、`docs/btipc-speedup-plan.md`（C5）、`docs/translation-rethink.md`、
  `docs/from-scratch-architectures.md`、`docs/update-2026-10-01-postmortem.md`、`安装使用说明.txt`；
  `README.md` / `README_EN.md` 已由并行会话重写，重写版保留了该更正。

### 仍需实机验证

- `SetParent` 跨布局把面板挂到 ESC 根在游戏内是否稳定；入口在左栏的落点是否被其他菜单项遮挡。
- 800×620 左导航在两栏布局下是否对齐；常用页在游戏字体下是否一屏放下；
  服务商卡片/凭证卡/回退字段是否按服务商正确显隐；底部「完成并关闭」是否好点。

### 修复（2026-10-17，本地）

- **修 BTIPC `busy` 导致漏译**：前一条长消息占用单槽时，后续消息此前会被当成通道离线直接丢弃；现在会短重排并继续翻译。
- **同文本去重**：左下聊天与 HUD 顶栏的同一句只发起一次 BTIPC 请求，完成后给所有存活副本补上译文；重复短语命中文本缓存可直接复用。
- **修 HUD 译文错位**：译文明确排在 `ChatBubble` 下方；真实消息行被游戏回收时不再创建会跑到气泡上方的顶栏根节点浮层。

## v2.1.0 - 2026-10-16

### 发版前面板修复（2026-10-14 至 2026-10-16）

- **游戏内设置面板恢复到最终可用形态**：`/tr`（或输入框右侧的 `set` 按钮）开合面板；采用「标签在上 + 控件在下（全宽）」的堆叠式行布局，控件统一 30px 高 / 4px 圆角；顶部状态栏把左侧提示与右侧桥状态分段排布（修掉桥未启动时两段文字重叠的问题）。
- **开关状态用颜色区分**: 开启显示绿色 `是`,关闭显示灰色 `否`。
- 聊天输入框右侧的按钮由「译」改为 **`set`**(「译」在游戏字体里渲染成方点,实测不可读)。
- 关闭按钮固定到面板**右下角**（页脚最右侧），按住 Tab 出指针后该区域不会被装备界面遮挡，可直接点击。
- 行标签去掉固定高度并收紧行距；下拉值 / 开关值 Label 去掉固定 `height: 30px`，修掉游戏内文字偏上、控件框底部留白的问题。

### 发版前命令调整

- 面板开关命令**只保留 `/tr`**,移除 `!tr` / `.tr` 别名。
- 改下拉选项不再清空已输入的 Key / 端点字段。

### 核心 BTIPC 更新（2026-10-09 开发里程碑）

**译文重新显示在游戏内**。v2.0.0 的结论「游戏内不存在任何可用的入站通道」是错的——那轮探针只覆盖了「Panorama JS 能主动发起」这一类入口（`AsyncWebRequest` / 面板 `SetURL` / 剪贴板 / `BImageFileExists`），漏了另一类：**引擎为了渲染会自己去取什么**。本次改用 **BTIPC 双向信道**把译文送回游戏，译文直接追加在原聊天行下方。

### 重大变更

- **游戏内译文显示恢复**：译文由 mod 追加为聊天行下的 `Label`，不再需要第二个窗口
- **必须给 Deadlock 加 `-condebug` 启动参数**：游戏不带它就不写 `game/citadel/console.log`，而那是唯一的出向通路；缺了它 mod 会表现为「装了完全没反应」。（用 `StartDeadlock.bat` 启动会自动带上）
- 游戏外悬浮窗**保留为备选**（v2.0.x 的显示方式），代码未删除，设置里仍可切换

### 新增

- **BTIPC 双向信道**（桥端 `core/btipc/*` + `GET /btipc/dl`；游戏侧 `lingua_chat.js` 的 BTIPC 客户端）
  - 上行：`console.log` 结构化单行 `[LCT] BTIPC REQ w=.. id=.. len=.. crc=.. b64=..`
  - 下行：128 个隐藏 Image 面板逐轮读回，桥按位回 `200`（位 1）/ `404`（位 0）；16 字节一帧 + CRC-16/CCITT-FALSE + 同轮幂等重投 + 风暴期宽闭合
  - 有效带宽约 16 字节/秒（一条 60 字节译文约 4 秒）
- 协议规格 [`docs/btipc-v1.md`](docs/btipc-v1.md)；离线测试 `tests/btipc/`（crc / frame / transport / e2e_tail / route 五套）
- 模拟器新增 BTIPC 位信道与专测：用**真实桥端 framer** 编码、游戏侧用内联副本解码，跨实现漂移会被 CRC 抓到

### 修复

- 修正 v2.0.0 写下的错误结论（入站通道存在，只是探针覆盖不全）；那个有盲区、且每次启动都建一个真渲染面板的探针已退役
- 桥不在时约 3 秒快速降级（连续全 0 轮判 `bridge_down`），不再耗满 `CRC_DEAD`（≈13s）把单槽队列堵死
- 诊断与聊天日志镜像不再走位信道——它们是重复流量，会把翻译饿死
- 队列里 `bridge` 任务给翻译/出站让位（10s 饿死保护）
- 每次 SHOT 的 URL 都带自增 `shotSeq`：同轮重投若 URL 相同会撞引擎缓存、不再触发 `ImageLoaded`（上游踩过 `frameFails 1→9` 死循环）

### 设置界面与发送前翻译（同版本第二轮，实车验收通过后）

- **游戏内 `/tr` 设置面板恢复**（输入框右侧的「译」按钮同效）：管开关、显示模式、发送前翻译、目标语言、超时等常用项；面板直接读内存状态，**秒开**
- **新增网页设置页 `http://127.0.0.1:8791/settings`**：管服务商、API Key、端点、回退链、日志等全部字段（这些数据超过游戏内窄带信道 128 帧上限，走不了位信道）
- **修复「发送前翻译」不工作**：游戏侧偏好此前用 `op=config` 读**整份配置**（1313 字节 = 132 帧），超过协议 128 帧（1280 字节）上限必然失败，于是游戏一直用默认值 `outgoing: "off"`；改用小包 `op=ui`（254 字节 = 26 帧）
- **出站抢占 + 可见进度**：按回车时抢占在途的入站翻译（被抢那条自动重排，不丢译），出站超时下限 3s → 8s，输入框右侧显示「翻译中…约 2~4 秒」
- **悬浮窗默认关闭**：译文已在游戏内显示，不再重复弹出；关闭后桥也跳过为悬浮窗做的翻译（省掉一半 provider 调用）。代码保留，想用改回 `overlay.enabled: true` 或双击 `ShowOverlay.bat`

### 界面收尾（同版本第三轮）

- **修复 `/tr` 面板的「桥状态」永远显示"不可用"**：桥端此前没有 `op=health`，该请求落进"裸文本"分支被当成待翻译文本发出去 → 回的是译文、解析必然失败，且只在启动时探测过一次，错误值写死后再不更新。现已实现 `op=health`（约 60 字节），并让状态**以真实流量为准**（每次翻译成功/通道级失败都会刷新），打开面板时再主动探一次
- 失败原因不再写死旧的「游戏已移除 HTTP」，改为按错误码说明（桥没在跑 / 校验连续失败 / 响应超时 / 分发异常）
- 面板标题由「Babel Tower 设置」改为「**DeadlockLingua 设置**」；`/api/v1/health` 不再自称 `Babel Tower Bridge`，版本号改为读 `VERSION`（原先硬编码 `1.0.0`）
- **网页设置页 `/settings` 重做**：顶栏状态芯片（桥/版本/服务商/入站语言/发送前翻译/悬浮窗）、分组可折叠、每行显示配置路径与说明；新增下拉选择：源语言与目标语言（20 种常用语言 + 自定义）、显示模式、发送前翻译、窗口实现、显示形态、贴边方向；「回退服务商」由手输 CSV 改为复选框（已配 Key 的显示绿点）

### 修复游戏内 `/tr` 面板无法修改设置（同版本第四轮）

- 面板开关命令放宽为 **`/tr`、`!tr`、`.tr`** 三种写法（`/` 开头的输入可能被引擎当成控制台命令吃掉，`!tr` 为等价入口）；输入框右侧的「译」按钮同样有效
- 补上面板全链路日志：命令是否到达 → 面板是否找到/是否真的可见 → 开关回调 → 保存是否发出。此前 `openSettingsPanel()` 找不到面板时是**静默返回**，导致"打不开"和"点了没反应"在日志上无法区分
- 面板开关加了 300ms 防重（避免 `onactivate` 双重命中造成"开了又关"）
- **修掉一处性能回归**：健康探测原本每 5 秒一次，一次占 5 帧（≈3 秒信道时间），等于吃掉约六成窄带信道、拖慢真正要翻译的消息。现改为「状态由真实流量推导 + 打开面板时探一次」

### 说明

- 位信道是窄带通道（≈16 B/s），这是当前方案的物理上限；规格里的 v1.1（精确闭合 + 紧缩帧）可把 60B 回程压到 ≤2.5s，尚未实现
- v2.0.1 是游戏外悬浮窗路线的收官版，其代码保留在仓库中，不再演进

## v2.0.1 - 2026-10-09

**游戏外悬浮窗路线的收官版**。补齐悬浮窗的会话/托盘/热键/多屏问题，设置改为实时预览，并修正 v2.0.0 之后已失效的命令与文档。

### 新增

- **设置实时预览**：改字号、透明度、颜色、下拉选项即时生效，点「保存」才落盘
- 字幕胶囊随配置**原地重建**，改字号/透明度对已在屏上的胶囊也立即生效
- 悬浮窗**最小化到系统托盘** + 全局热键 `Ctrl+Alt+L` 切换显示
- **多显示器适配**：贴边与字幕定位按所在屏的工作区计算，换屏不跑偏
- **快捷消息不进字幕浮层**：聊天轮盘/冷却提示由客户端本地化，无需翻译（`logs/chat` 仍完整落盘）

### 修复

- 悬浮窗在最小化 / 按热键时**进程崩溃**（主循环与原生钩子的问题）
- 重启桥后悬浮窗卡死（`seq` 归零但 `LastSeq` 未更新）
- 桥启动前的聊天不被翻译、游戏重启后残留上局聊天：新增**会话标识** + 启动回填最近 60 条
- 设置面板的按钮 / 勾选框沿用系统浅色模板，与深色面板割裂
- 贴边改为「拖到离屏边 48px 以内才吸附」，否则保持浮动位置（新增 `overlay.floatX/floatY`）
- 主服务商与回退服务商**共用 1.5s 超时**导致 Bing 频繁超时（每次要发两个 HTTP 请求），改为 15s
- **恢复聊天日志落盘**：游戏失去 HTTP 能力后 `logs/chat/` 自 10/1 起不再有新文件，改由 `console.log` 通道写回（文件格式、`chatLog.enabled` 开关、`session_` → 真实 matchId 迁移、SteamID 回填行为均不变）
- `/tr` 恢复为普通聊天消息发送（面板删除后原拦截逻辑会清空输入且什么都不做）
- 悬浮窗关闭按钮统一为文字；中文昵称色牌取前两字，降低哈希碰撞
- 悬浮窗入站翻译失败补写 `bridge.log`，此前失败无日志可查

### 清理

- 移除已废弃的游戏内设置面板残留（按钮/样式/脚本），删除 `citadel_hud_top_bar_player.xml` 整份覆盖，降低与其他 mod 的覆盖冲突面

### 文档

- README 中英文全量重写并做视觉重做（纯 SVG hero / 架构图 / 章节条 / 徽章）
- 更正 VPK 命名说明：文件名不与 addons 现有文件重名即可，数字随意；两条真正的红线是「不要用裸的 `pak01_dir.vpk`」与「只能放 `citadel\addons\`」
- `docs/architecture.md` 重写为单向 `console.log → 桥 → 悬浮窗` 架构，旧面板通道归档为「历史」
- 新增 `docs/UNIMPLEMENTED.md`；`LICENSE_NOTICE.md` 标注旧隐藏面板路线已弃用

> 后续将改用 BTIPC 双向信道恢复**游戏内**译文显示；本版悬浮窗相关代码保留在仓库中不再演进。

## v2.0.0 - 2026-10-01

**游戏在 2026-10-01 的更新中移除了 Panorama 的全部 HTTP 能力**，游戏内收发网络已不可能。本次更新把翻译显示整体迁移到**游戏外的原生悬浮窗**，并补齐游戏术语表。

### 重大变更

- 游戏内翻译不再可用：`$.AsyncWebRequest` 调用即抛 `AsyncWebRequest has been removed.`；隐藏 HTML 面板 `SetURL` 不报错，但引擎不再为其创建浏览器实例。
- 经一次性探针实测（`$` 的全部 29 个成员、15 个引擎命名空间、HTML 面板的 `http:` / `data:` / `file:` 三种协议），确认**游戏内不存在任何可用的入站通道**，「在游戏内显示译文」在架构上不可行。

⚠️ **2026-10-24 更正**：上面第 1、2 条里「引擎不再为 HTML 面板创建浏览器实例 / 全部 HTTP 能力被移除」的表述过度概括了 —— 实测只覆盖 `http:` / `data:` / `file:` 三种 scheme。上游 BabelTower 2026-10-15 证实：引擎是按**证书链**拒绝未受信任页面（`error:-202` = `ERR_CERT_AUTHORITY_INVALID`），受信任的本机自签 https 面板通道可正常加载（下行 <1s）。本版仍未移植该通道，详见 Unreleased「文档 / 结论更正」与 `docs/architecture.md` §10。
- 唯一可用的通道变为单向的 `游戏 → console.log`：mod 在聊天落档点输出 `[LCT-CHAT]` 单行 JSON，本地桥增量 tail 解析并翻译。

### 新增

- **游戏外翻译悬浮窗**（原生 WPF，`scripts/overlay_window.ps1`；双击 `ShowOverlay.bat` 即可打开，不必先启动游戏）
  - 真透明 + 始终置顶：浏览器小窗有不透明底板，改用 WPF 的 `AllowsTransparency` 实现
  - 贴边自动收起：拖到任意屏幕边缘即吸附，平时只留一条 12px 细条，鼠标扫过自动展开
  - 面板不透明度、背景色、圆角、主题色可调，并预留自定义背景图
- **字幕浮层**：角落堆叠的聊天胶囊（发言者色牌 + 昵称 + 原文 + 译文），全屏游戏时不挡视野
  - 鼠标完全穿透，不影响游戏操作
  - 位置直接拖拽放置，存为相对工作区的比例，换分辨率不会跑偏
  - 支持「一直留存」模式：不按时间消失，只保留最近 N 条，超出才挤掉最旧的
  - 留存时间、淡入淡出时长、字号、三种文字颜色、同屏条数均可调
- **设置面板**：在悬浮窗内即可配置翻译服务商、API Key、目标语言、显示模式、发送模式、超时等（原 `/tr` 面板内容），以及上述悬浮窗与字幕设置
- **术语表补全**：新增 194 条商店装备的官方中英文对照，英雄表核对为 46 个可玩英雄（与官方数据一致）；数据源与刷新流程见 `AGENTS.md`
- 发消息走剪贴板：悬浮窗输入中文 → 译成英文 → 自动复制 → 回游戏 `Ctrl+V` 发送

### 修复

- 游戏内聊天行不再出现红色的 `翻译失败: bridge_panel_unavailable`（通道永久不可用，重试与报错标签均无意义）
- 设置页的输入框 / 勾选框 / 下拉框此前沿用 WPF 系统浅色模板，与深色面板割裂，现统一到深色主题

### 界面

- 视觉重排：取游戏自身世界观（1930 年代纽约的氧化黄铜、铜绿、羊皮纸）定色，颜色按功能分配而非装饰
- 拉丁字母改用 Bahnschrift SemiCondensed：外文原文呈现为工业压缩体、中文译文为人文无衬线，两者视觉上自然分层

### 说明

- 游戏内显示译文**无法恢复**，除非游戏后续更新改回 HTTP 能力。`probeInboundChannels()` 保留在 mod 中作为探针，若引擎恢复会立刻发现。
- 运行环境：Windows 10/11 自带的 PowerShell 5.1 与 WPF，无需额外运行时。

## v1.0.1 - 2026-10-01

修复 Deadlock 更新后 mod 完全不被加载的问题，并加固本地桥的稳定性。

### 修复

- 修复游戏更新后 addon 不被挂载：`gameinfo.gi` 的 `SearchPaths` 丢失 `Game citadel/addons`，需在 Deadlock Mod Manager 中重新应用一次补丁（该文件不要手改，手改会触发 `Failed to parse KeyValues`）
- 本地桥新增 `uncaughtException` / `unhandledRejection` 全局兜底：未捕获异常与未处理的 Promise 拒绝只记日志，不再让桥进程静默退出
- 顶栏布局按 2026-09-30 版原版重基线：补回根节点 `hittest="false"`、移除 `PlayerDetailsContainer` 上已废弃的 `hittest="false"`、更新连杀文案 token、补回新增的 `PlayerHeroReleaseVote` 面板
- 聊天布局 `ChatMessageContents_Ping` 片段补回 `TargetHeroImage` 与 `PingLabel` 的 `html="true"`，恢复 ping 目标英雄头像

### 其他

- 新增英文 README（`README_EN.md`）
- 用户本地学习词典 `config/dictionary.json` 不再入库，改为首次运行自动生成

## v1.0.0 - 2026-09-12

首个公开 1.0 版本，项目更名为 `DeadlockLingua`。

### 新增

- 多翻译服务商回退：Bing、Microsoft、OpenAI 兼容、DeepL、Google Cloud
- 发送前翻译，支持双语/仅译文发送
- 聊天日志按比赛 ID 写入 `logs/chat/<matchId>.jsonl`
- SteamID 自动回填与 `identity_cache.json` 缓存
- 整局玩家 roster 拉取，按 `account_id` 去重
- 桥后台无窗口启动与开机自启

### 优化

- 修复聊天扫描循环静默死亡、HUD 行 TDZ、ESC 菜单误扫描等稳定性问题
- SteamID roster 首次请求延迟到比赛文件写入 6 小时后，避免过早请求
- 清理 GameBanana 发布内容和仅用于 GameBanana 的脚本及依赖
- 修复 Windows 任务管理器/联想电脑管家禁用自启后无法重新启用的问题

### 破坏性变更

- 项目品牌由 `BabelTower` 改为 `DeadlockLingua`
- 发布包名称改为 `DeadlockLingua-<版本>-win64.zip`

