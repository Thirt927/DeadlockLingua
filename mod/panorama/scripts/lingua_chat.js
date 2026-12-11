// Babel Tower - Deadlock 聊天翻译 Panorama 脚本
// ------------------------------------------------------------------
// 独立实现(不复制任何现有 mod 代码),技术路线与 DLCT 一致:
//   扫描聊天行 -> 去重 -> 隐藏 HTML 面板桥接本地 Core -> 原文下方追加译文
// 约定:
//   - 严格 IIFE, UPPER_SNAKE_CASE 常量, camelCase 函数
//   - 所有 volatile 调用 try/catch 包裹
//   - 不假设浏览器 DOM API(fetch/setInterval/URLSearchParams 等不可用)
//   - $.Schedule 单位为秒
// 注意:
//   - 本脚本覆盖聊天布局后,TextEntry 提交由 LCTOnChatSubmit 接管,
//     命令/发送前翻译处理后,再派发 CitadelChatInputSubmitted 事件触发原版发送。
(() => {
  "use strict";

  const LOG_PREFIX = "[LCT]";
  const VERSION = "2.3.0";

  // ---- 原版聊天结构 ID(当前 Deadlock 版本稳定)----
  const CHAT_ROOT_ID = "Chat";
  const CHAT_MESSAGES_ID = "ChatMessages";
  const MESSAGE_SOURCE_ID = "MessageSource";
  const MESSAGE_CONTENTS_ID = "MessageContents";
  const MESSAGE_BODY_CLASS = "MessageBody";
  const CHAT_INPUT_ID = "ChatInput";
  const CHAT_TARGET_LABEL_ID = "ChatTargetLabel";
  const SENDER_NAME_CLASS = "SenderName";
  const CHANNEL_NAME_CLASS = "ChannelName";
  const LOCAL_CLIENT_ID = "SenderLocalClient";
  const TOPBAR_PLAYER_TYPE = "HudTopBarPlayer"; // original citadel_hud_top_bar_player.vxml root panel type
  const TOPBAR_PLAYER_TYPE_ALT = "CitadelHudTopBarPlayer";
  const TOPBAR_PLAYER_TYPE_ALTS = ["CitadelHudTopBarPlayer", "HudTopBarPlayer", "TopBarPlayer", "CitadelTopBarPlayer", "HudPlayerEntry"];
  const TOPBAR_ROOT_ID = "CitadelHudTopBar";
  const TOPBAR_ROOT_TYPE = "HudTopBar"; // current citadel_hud_top_bar.vxml root paneltype (no TeamsContainer; entries are JS-created)
  const RECON_TYPE_ALTS = ["Hud", "CitadelHudRoot", "HudTopBar", "CitadelHudTopBar", "Team1Chat", "CitadelHudTopBarChat"];
  const TOPBAR_TEAMS_ID = "TeamsContainer";
  const TOPBAR_PLAYER_NAME_CLASS = "PlayerName";
  const TOPBAR_PLAYER_NAME_CLASSES = ["PlayerName", "AlwaysPlayerName", "UserName", "PlayerNameLabel"];
  const TOPBAR_PLAYER_HERO_CLASS = "HeroName";
  const TOPBAR_PLAYER_HERO_CLASSES = ["HeroName", "PlayerHero", "HeroLabel", "HeroNameLabel"];
  const TOPBAR_SCAN_MAX_NODES = 20000;
  // 顶栏/玩家条目上可能的账号字段名(游戏版本不同命名不同;零交互被动读取)
  const TOPBAR_ACCOUNT_KEYS = ["account_id", "accountid", "accountID", "account", "steamid", "steam_id", "steamId", "steamID", "m_iSteamID", "m_steamID", "xuid", "playerid", "player_id", "playerId", "playerID", "m_playerID", "m_nPlayerID", "m_iPlayerID", "m_PlayerID", "m_PlayerId", "m_unAccountID", "m_accountID", "owner"];

  // ---- SteamID/identity collection panel types & ids (match original layouts) ----
  const ESCAPE_MENU_TYPE = "CitadelHudEscapeMenu";
  const ESCAPE_MENU_TYPE_ALTS = ["CitadelHudEscapeMenu", "HudEscapeMenu", "EscapeMenu", "CitadelEscapeMenu"];
  const ESCAPE_MENU_IDS = ["PlayersTab", "EscapeBackground", "ContextualMenu"];
  const PROFILE_CARD_TYPE = "CitadelProfileCard";
  const PROFILE_CARD_TYPE_ALTS = ["CitadelProfileCard", "ProfileCard", "CitadelMiniProfileCard"];
  const PROFILE_PAGE_TYPE = "CitadelProfilePage";
  const PROFILE_PAGE_TYPE_ALTS = ["CitadelProfilePage", "ProfilePage"];
  const PLAYER_ROW_TYPE = "CitadelPlayersListEntry";
  const PLAYER_ROW_TYPE_ALTS = ["CitadelPlayersListEntry", "PlayersListEntry", "CitadelPlayerRow"];
  const LCT_ROW_HERO_ID = "LCTRowHero";
  const LCT_ROW_ACCOUNT_ID = "LCTRowAccount";
  const LCT_PLAYER_ROW_CLASS = "LCTPlayerRow"; // root class added by our players_list_entry.xml override (type-independent)
  const LCT_PROFILE_CARD_CLASS = "LCTProfileCard"; // root class added by our profile_card.xml override
  const ESCAPE_OPEN_CLASS = "ShowEscapeMenu"; // class on Hud root while the ESC menu is open (same mechanism as showrank)
  const LCT_PROFILE_ACCOUNT_ID = "LCTProfileAccount";
  const LCT_PROFILE_PAGE_ACCOUNT_ID = "LCTProfilePageAccount";
  const STEAMID_ROW_DELAYS = [0.25, 1.0, 2.0, 4.0, 8.0];
  const STEAMID_PROBE_DELAYS = [0.05, 0.15, 0.3, 0.6, 1.0, 1.5, 2.0];
  const LCT_TOP_BAR_ACCOUNT_ID = "LCTTopBarAccount"; // topbar 覆盖版里的隐藏账号 Label
  const STEAMID_HOVER_PAIR_MS = 3000; // 资料卡账号与最近悬停玩家行配对的窗口
  const HOVER_SCAN_MS = 1000; // 悬停行轮询节流:1s 一次(悬停变化慢,避免每轮全树扫描拖慢主线程)

  // ---- ProfileCard 差异发现(自动识别 steamid/account 字段,不依赖固定字段名) ----
  // 原理:悬停两个不同玩家,资料卡上"随玩家变化"的字段里必有一个是账号;
  // 对比指纹差异即可发现字段名,之后直接按发现结果读取,不再盲试字段。
  const PROFILE_ACCOUNT_LABEL_IDS = ["AccountID", "AccountId", "AccountIDLabel", "AccountIdLabel", "AccountIDValue", "SteamID", "SteamId", "SteamIDLabel", "SteamIDValue", "PlayerID", "PlayerId", "Xuid", "XUID"];
  const PROFILE_DISCOVERY_MAX_LABELS = 60;
  const PROFILE_DISCOVERY_MAX_DEPTH = 8;
  // 差异发现时探测的候选字段名(比固定列表更广;命中后永久登记,后续直接读)
  const PROFILE_DISCOVERY_DLG_KEYS = ["account_id", "accountid", "accountID", "account", "steamid", "steam_id", "steamId", "steamID", "m_iSteamID", "m_steamID", "m_unAccountID", "m_accountID", "xuid", "player_id", "playerid", "playerId", "playerID", "m_playerID", "m_nPlayerID", "m_iPlayerID", "m_PlayerID", "owner", "player_slot", "slot", "team", "team_id", "teamid", "m_iTeam", "hero_id", "heroid", "heroId", "HeroID", "m_nHeroID", "hero_name", "heroName", "player_name", "playerName", "user_name", "username", "nickname", "display_name", "name"];
  const PROFILE_DISCOVERY_ATTR_KEYS = ["account_id", "accountid", "accountID", "account", "steamid", "steam_id", "steamId", "m_iSteamID", "m_steamID", "xuid", "player_id", "playerid", "playerId", "playerID", "m_playerID", "owner", "player_slot", "slot", "team", "team_id", "teamid", "hero_id", "heroid", "heroId", "HeroID", "m_nHeroID", "hero_name", "heroName", "player_name", "playerName", "user_name", "username", "name"];
  // ---- 顶栏 KDA / 赛后记分板(比赛摘要) ----
  const TOPBAR_KDA_CONTAINER_ID = "KDAContainer";
  const TOPBAR_KDA_STAT_CLASSES = ["KDAStats", "KDAStat", "KDAValue", "KDA_Kills", "KDA_Deaths", "KDA_Assists", "KillsValue", "DeathsValue", "AssistsValue"];
  const TOPBAR_SOULS_IDS = ["TotalSoulsContainer", "SoulsValue", "TotalSoulsValue"];
  const SCOREBOARD_TYPE = "CitadelPostGameScoreboardNew";
  const SCOREBOARD_TEAM_IDS = ["Team1", "Team2"];
  const SCOREBOARD_PLAYER_CLASS = "Player";
  const SCOREBOARD_LOCAL_CLASS = "IsLocalPlayer";
  const SCOREBOARD_WIN_CLASS = "IsWinningTeam";
  const SCOREBOARD_NAME_IDS = ["PlayerName", "UserName", "UserNickname"];
  const SCOREBOARD_STAT_IDS = {
    kills: ["KillsValue", "KDAKills", "KDA_Kills"],
    deaths: ["DeathsValue", "KDADeaths", "KDA_Deaths"],
    assists: ["AssistsValue", "KDAAssists", "KDA_Assists"],
    souls: ["SoulsValue", "TotalSoulsValue"],
    playerDmg: ["PlayerDmgValue", "DamageValue"],
    objDmg: ["ObjDmgValue"],
    healing: ["HealingValue"],
  };
  const SCOREBOARD_MATCH_ID = "MatchID";
  const SCOREBOARD_TIME_CLASS = "TimeLabel";
  const SCOREBOARD_SCAN_MS = 5000;

  // ---- Hero identification data (fallback for chat-row CitadelHeroImage) ----
  // hero image file stem (without .vtex) -> display hero name; legacy/internal stems included
  const HERO_IMAGE_TO_NAME = {
    "abrams": "abrams", "bebop": "bebop", "calico": "calico", "chrono": "chrono", "dynamo": "dynamo", "fathom": "fathom", "forge": "forge",
    "ghost": "ghost", "gunslinger": "gunslinger", "haze": "haze", "holliday": "holliday", "ivy": "ivy", "kelvin": "kelvin", "lash": "lash",
    "mcginnis": "mcginnis", "mirage": "mirage", "paradox": "paradox", "pocket": "pocket", "seven": "seven", "shiv": "shiv", "sinclair": "sinclair",
    "slork": "slork", "synth": "synth", "viscous": "viscous", "vyper": "vyper", "warden": "warden", "wraith": "wraith", "wrecker": "wrecker",
    "yamato": "yamato", "bull": "abrams", "nano": "calico", "astro": "holliday", "archer": "grey talon", "digger": "mo & krill", "tengu": "ivy",
    "engineer": "mcginnis", "hornet": "vindicta", "spectre": "lady geist", "sumo": "dynamo", "gigawatt": "seven", "inferno": "infernus",
    "geist": "lady geist", "bookworm": "paige", "fencer": "apollo", "familiar": "rem", "magician": "sinclair", "necro": "graves",
    "operative": "raven", "priest": "venator", "punkgoat": "billy", "unicorn": "celeste", "vampirebat": "mina", "werewolf": "silver",
    "frank": "victor", "yakuza": "the boss", "kali": "vyper", "viper": "vyper", "doorman": "the doorman", "skyrunner": "skyrunner", "swan": "swan",
    "trapper": "trapper", "atlas": "abrams", "orion": "grey talon", "krill": "mo & krill", "rutger": "rutger", "thumper": "thumper",
    "cadence": "cadence", "bomber": "bomber", "shieldguy": "shield guy", "vandal": "vandal", "drifter": "drifter", "boho": "boho", "druid": "druid",
    "graf": "graf", "fortuna": "fortuna", "deadpack": "deadman danny", "opera": "opera", "ratking": "rat king", "chessmaster": "solomon",
    "artist": "violet", "nurse": "nurse harrow", "baba": "baba"
  };
  // localized (zh-Hans) hero display name -> English key. Game-rendered labels
  // (topbar HeroName / {g:citadel_hero_name} labels) are localized per client
  // language; reverse mapping keeps chat logs in English hero names.
  const ZH_HERO_TO_EN = {
    "亚伯兰": "abrams", "阿波罗": "apollo", "婆婆": "baba", "比波普": "bebop", "比利": "billy", "卡厉可": "calico", "赛凌": "celeste", "空骨丹尼": "deadman danny",
    "孤猎": "drifter", "奇能": "dynamo", "格瑞墓": "graves", "灰爪": "grey talon", "岚梦": "haze", "哈雷黛": "holliday", "炽焱": "infernus", "青藤": "ivy",
    "开尔文": "kelvin", "盖斯特夫人": "lady geist", "劳什": "lash", "麦金妮": "mcginnis", "米娜": "mina", "蜃景": "mirage", "莫克双雄": "mo & krill", "佩吉": "paige",
    "悖论": "paradox", "口袋": "pocket", "鼠王": "rat king", "雷姆": "rem", "柒": "seven", "希弗": "shiv", "西尔芙": "silver", "无双魔术师": "sinclair",
    "所罗门": "solomon", "门侍": "the doorman", "诛邪者": "venator", "维克多": "victor", "薇妲": "vindicta", "魔液": "viscous", "蝰邪": "vyper", "沃督": "warden",
    "灵魅": "wraith", "大和": "yamato", "老七": "seven", "女巫": "vindicta", "女鬼": "vindicta", "刀姐": "yamato", "火男": "infernus", "电男": "seven",
    "滚滚": "viscous", "史莱姆": "viscous", "绿泡泡": "viscous", "猫女": "calico", "帕吉": "bebop", "斧王": "shiv", "蛇女": "vyper", "骷髅王": "victor", "哈基米": "mina",
    "书虫": "paige", "门童": "the doorman", "悠米": "rem", "独角兽": "celeste", "剑客": "apollo", "鼠鼠": "rat king", "老鼠": "rat king", "象棋": "solomon",
    "神父": "venator", "冰男": "kelvin", "牌女": "wraith", "提箱客": "pocket", "灯神": "mirage", "石像鬼": "ivy", "血妈": "lady geist", "盖斯特": "lady geist",
    "一枪超人": "paradox", "牛仔": "holliday", "辛克莱": "sinclair", "格瑞姆": "graves", "牛": "abrams"
  };

  // best-effort hero id -> display name (ids from game hero prefab data; may grow)
  const HERO_ID_TO_NAME = {
    "1": "infernus", "2": "seven", "3": "vindicta", "4": "lady geist", "6": "abrams", "7": "wraith", "8": "mcginnis", "10": "paradox", "11": "dynamo",
    "12": "kelvin", "13": "haze", "14": "holliday", "15": "bebop", "16": "calico", "17": "grey talon", "18": "mo & krill", "19": "shiv", "20": "ivy",
    "21": "kali", "25": "warden", "27": "yamato", "31": "lash", "35": "viscous", "38": "gunslinger", "39": "the boss", "48": "wrecker",
    "49": "rutger", "50": "pocket", "51": "thumper", "52": "mirage", "53": "fathom", "54": "cadence", "56": "bomber", "57": "shield guy",
    "58": "vyper", "59": "vandal", "60": "sinclair", "61": "trapper", "62": "raven", "63": "mina", "64": "drifter", "65": "venator", "66": "victor",
    "67": "paige", "68": "boho", "69": "the doorman", "70": "skyrunner", "71": "swan", "72": "billy", "73": "druid", "74": "graf", "75": "fortuna",
    "76": "graves", "77": "apollo", "78": "deadman danny", "79": "rem", "80": "silver", "81": "celeste", "82": "opera", "84": "rat king",
    "85": "solomon", "86": "violet", "87": "nurse harrow", "88": "baba"
  };
  const HERO_NAME_TO_ID = {};
  (function () {
    for (const hid of Object.keys(HERO_ID_TO_NAME)) HERO_NAME_TO_ID[HERO_ID_TO_NAME[hid]] = hid;
  })();
  const HERO_NAMES = [];
  (function () {
    const seen = {};
    for (const k of Object.keys(HERO_IMAGE_TO_NAME)) {
      const n = HERO_IMAGE_TO_NAME[k];
      if (!seen[n]) { seen[n] = true; HERO_NAMES.push(n); }
    }
  })();

  // ---- HUD 顶栏聊天结构(citadel_hud_top_bar_chat.vxml,与 QoL 类 HUD mod 兼容:不改布局只扫描)----
  const HUD_CHAT_CLASS = "CitadelHudTopBarChat"; // 面板类型(Team1Chat/Team2Chat 两个实例);type 不是 class,遍历不到,仅作兕底
  const HUD_CHAT_IDS = ["Team1Chat", "Team2Chat"]; // 布局写死的固定 id(主查找路径)
  const HUD_MESSAGES_ID = "Messages"; // 顶栏气泡容器
  const HUD_BUBBLE_CLASS = "ChatBubble"; // 气泡(区分 HUD 行与左下聊天行)
  const HUD_TEXT_ID = "MessageText"; // 气泡内文本 Label
  const TRANS_LABEL_HUD_CLASS = "LCTTranslationHud";
  const TRANS_LABEL_LOBBY_CLASS = "LCTTranslationLobby";

  // ---- 大厅聊天结构(hudchat.vxml:ChatLinesPanel 容器,行=ChatLineContainer)----
  const CHAT_LINES_PANEL_ID = "ChatLinesPanel";
  const LOBBY_ROW_CLASS = "ChatLineContainer";
  const LOBBY_LINE_CLASS = "ChatLine";
  const LOBBY_PERSONA_CLASS = "ChatPersona";
  const LOBBY_PREFIX_CLASS = "ChatLinePrefix";

  // ---- LinguaChat 自身 ID / class ----
  const STATUS_LABEL_ID = "LCTStatusLabel";
  const TRANS_LABEL_CLASS = "LCTTranslation";
  const TRANS_ERROR_CLASS = "LCTTranslationError";
  const BRIDGE_PANEL_ID = "LCTBridgePanel";
  const BRIDGE_PANEL_CLASS = "LCTBridgePanel";

  // ---- 轮询节奏 ----
  const FAST_POLL_SECONDS = 0.2;
  // ---- 扫描节流:身份/菜单扫描是整棵 HUD 树遍历,绝不能随聊天轮询每轮执行 ----
  const TOPBAR_REFRESH_MS = 20000; // 顶栏身份扫描:20s 一次(昵称/英雄映射基本不变,实时性只属于翻译)
  const ROSTER_POLL_MS = 5000; // ESC 菜单轮询:5s 一次
const STEAMID_ROSTER_MAX_ATTEMPTS = 3; // 每局主动采集轮次上限(防异常误判反复开卡)
  const PROFILE_LOOP_SECONDS = 15.0; // ProfileCard 周期扫描:15s 一次(且只在卡片存在时真扫)
  const SLOW_POLL_SECONDS = 0.8;
  const BOOTSTRAP_TAIL_SCAN_LIMIT = 24; // 首次只扫末尾,避免翻历史
  const LOW_LATENCY_TAIL_SCAN_LIMIT = 6; // 每次额外扫末尾,保证低延迟
  const TITLE_POLL_SECONDS = 0.1;
  const BRIDGE_ALIVE_SECONDS = 1.5; // 桥页面存活标记的等待上限
  const RETRY_LIMIT = 2; // 每条消息最多尝试次数(含首次)
  const RETRY_DELAY_SECONDS = 0.4;
  const BUSY_RETRY_LIMIT = 20; // BTIPC 单槽忙时的短重排上限(不丢弃消息)
  const OUTGOING_TIMEOUT_MS = 30000; // 出站翻译超时兜底值:设置面板未配"超时(ms)"时使用。超时则按原文发送,避免卡住重复按键;计时从任务开始处理算起(见 dispatchJob)
  const CACHE_LIMIT = 300;
  const SEEN_LIMIT = 500;
  const PLAYER_INFO_SCAN_LIMIT = 24; // Players.GetPlayerInfo 扫描上限(含自己)
  const LOG_DEDUP_WINDOW_MS = 15000; // HUD/未填充条目与完整条目的日志去重窗口
  const LOG_DEDUP_LIMIT = 128; // recentLogs 去重缓存上限
  const HUD_SATISFIED_WINDOW_MS = 90000; // 完整行顶掉 HUD 占位后的长去重窗口(防同文本 <unknown> 重复)
  const PENDING_LOG_TIMEOUT_MS = 6000; // 未填充完整条目的挂起等待窗口(超时才兜底落盘)
  const HUD_SENDER_MATCH_MS = 30000; // 气泡/未知行与已知完整行的文本回填窗口
  const RECENT_ROWS_LIMIT = 48; // 已知完整行缓存上限(sender 回填用)
  const MAX_ACTIVE_REQUESTS = 1; // 传输层单槽(HTML 面板+title 轮询),并发>1 会产生 supersede 竞争,保持串行
  const UNKNOWN_NAME = "<unknown>";

  // ---- 本地桥 ----
  const BRIDGE_HOST = "127.0.0.1";
  const BRIDGE_PORT = 8791; // 与 core/config.json 保持一致
  const TITLE_PREFIX = "LCT";
  const TITLE_ALIVE = "lct-alive";

  // ---- 语言启发式 ----
  const CJK_RE = /[\u3400-\u4dbf\u4e00-\u9fff]/;

  // ---- 状态 ----
  const State = {
    chat: null,
    messages: null,
    input: null,
    targetLabel: null,
    scannedCount: 0,
    hudMessages: [], // HUD 顶栏聊天 Messages 容器列表(Team1Chat/Team2Chat)
    hudScanned: [], // 每个 HUD 容器已扫描的行数
    lobbyMessages: null, // 大厅聊天容器(ChatLinesPanel,hudchat)
    lobbyScanned: 0, // 大厅容器已扫描行数
    hudLogged: false,
    bootLogged: false,
    seen: new Set(), // 消息签名去重
    cache: new Map(), // 签名 -> { translation }
    textCache: new Map(), // 目标语言 + 原文 -> { translation }(跨 HUD/普通行复用)
    pendingText: new Map(), // 同一原文的在途任务别名(避免 HUD/普通行重复请求)
    lingeringCapsules: new Map(), // textKey -> 顶栏驻留胶囊 { panel, orig, text, filled, deleteAt, fading }
    queue: [], // 待翻译任务
    activeRequests: 0,
    requestSeq: 0,
    outgoingPending: null, // 发送翻译中的文本(去重:同文本重复按 Enter 忽略)
    panel: null, // 隐藏 HTML 桥面板(在 chat.xml 中用 <HTML> 标签声明)
    panelParent: null, // 面板父节点(自愈重建面板时要用)
    panelLogged: false,
    eventsRegistered: false,
    pending: null, // 统一在途桥请求 { id, onResult, deadline, sawAlive }
    panelWarned: false,
    // ---- 桥面板自愈状态(见 resetBridgeChannel) ----
    panelFailStreak: 0, // 面板通道连续失败次数
    panelResetLevel: 0, // 自愈升级级别(通道恢复后归零)
    panelResetAt: 0, // 上次自愈时间(节流用)
    // ---- https 面板通道状态(2026-10-24,见 docs/btipc-https-v1.md 参考实现) ----
    httpsCapable: false, // 桥端声明 https 已就绪(证书存在且 https.enabled)
    httpsPanelOk: false, // 本会话探针判活 → 走 https 面板
    httpsProbeDone: false, // 探针只跑一次(未通过就整局留在 BTIPC)
    httpsHardFails: 0, // 连续硬失败次数,达阈值后本会话放弃 https
    httpsPort: 8792,
    cfg: null, // 游戏侧 UI 配置
    bridgeUp: false, // 桥在线标记(health 探测维护)
    bridgeOfflineSince: 0,
    canHttp: null, // 直连通道(AsyncWebRequest)可用性,启动后探测一次;null=未探测
    logBuffer: [], // 聊天日志缓冲(批量推送到桥)
    logFlushing: false,
    matchId: null, // 当前比赛 ID(缓存)
    nickInfoCache: null, // 昵称 -> { hero, heroId, steamid }(Players API 匹配缓存)
    accountByHero: null, // hero -> SteamID64 captured from profile cards
    accountByName: null, // normalized nickname -> SteamID64 captured from profile cards
    heroByName: null, // normalized nickname -> hero captured from profile cards
    nameByHero: null, // normalized hero -> display name captured from profile cards
    topbarHeroByName: null, // current-match nickname -> hero from TopBar
    topbarNameByHero: null, // current-match hero -> nickname from TopBar
    selfName: "", // best-known local player nickname
    topbarScanned: false,
    topbarNextRefresh: 0,
    topbarDeepNextScan: 0, // 全树类型深度兜底节流(与 findTopbarPlayerEntries 内部策略分开,防双倍扫描)
    rosterNextPoll: 0,
    tooltipNextProbe: 0,
    profileScanNextRefresh: 0,
    steamIdEscape: null,
    steamIdRosterCollected: false,
    steamIdRosterSignature: "",
    steamIdDiagLogged: false,
    steamIdFoundLogged: false,
    heroImgProbed: false,
    steamIdRosterNextAttempt: 0,
    profileAccountSeen: null, // dedupe log for profile card diagnostics
    profileEmptyLogged: 0, // last diag time when a visible profile card had no account
    topbarEmptyLogged: 0, // last diag time when topbar had 0 entries
    topbarHeroLogged: 0, // last diag time when topbar entries had no hero
    hoverRow: null, // 最近悬停的玩家行 { panel, hero, name, t }(悬停配对用)
    discoveredAccount: null, // 差异发现结果:{ labelIds, labelClasses, dlgKeys, attrKeys, propKeys, via, accountA, accountB }
    lastProfileFingerprint: null, // 最近一次资料卡指纹 { hero, name, account, fp }
    liveStats: null, // 顶栏实时 KDA/灵魂:normName -> { kills, deaths, assists, souls, hero }
    scoreboardNextScan: 0,
    summarySent: false, // 本局赛后摘要已发送(去重)
    recentLogs: new Map(), // 最近完整日志文本(去重 HUD 重复/未填充条目)
    hudSatisfied: new Map(), // HUD placeholder long-window dedup
    recentRows: [], // 最近已知 sender 的完整行(归一化文本匹配,用于气泡/未知行回填)
    pendingLogs: {}, // 挂起的未填充完整日志:文本\x00isOwn\x00sender -> { entry, t }
  };

  // ---- cross-layout identity sharing -------------------------------------
  // chat.xml (in-match chat tree) and hudchat.xml (HUD tree) each load this
  // script with an independent State. The topbar identity maps are collected
  // by the HUD-tree instance; the chat-tree instance writes chat logs. Share
  // the maps through globalThis so chat logs can resolve hero/steamid.
  function sharedIdentityStore() {
    try {
      const g = globalThis || {};
      if (!g.__LCT_SHARED_IDENTITY__) {
        g.__LCT_SHARED_IDENTITY__ = {
          topbarHeroByName: null,
          topbarNameByHero: null,
          accountByName: null,
          accountByHero: null,
          heroByName: null,
          nameByHero: null,
          selfName: "",
        };
      }
      return g.__LCT_SHARED_IDENTITY__;
    } catch{
      return null;
    }
  }

  // Merge identity maps between this instance's State and the shared store.
  // Object references are copied both ways so either instance's writes are
  // visible to the other on the next poll/message.
  function syncSharedIdentity() {
    try {
      const s = sharedIdentityStore();
      if (!s) return;
      const pairs = [["topbarHeroByName", "topbarNameByHero"], ["accountByName", "accountByHero"], ["heroByName", "nameByHero"]];
      for (let i = 0; i < pairs.length; i += 1) {
        const a = pairs[i][0];
        const b = pairs[i][1];
        if (s[a] && !State[a]) State[a] = s[a];
        if (s[b] && !State[b]) State[b] = s[b];
        if (State[a]) s[a] = State[a];
        if (State[b]) s[b] = State[b];
      }
      if (s.selfName && !State.selfName) State.selfName = s.selfName;
      if (State.selfName) s.selfName = State.selfName;
    } catch{}
  }

  // ================= 工具函数 =================

  function nowMs() {
    return Date.now ? Date.now() : 0;
  }

  function isValid(panel) {
    return !!(panel && (!panel.IsValid || panel.IsValid()));
  }

  function safeText(panel) {
    try {
      return String((panel && panel.text) || "").replace(/\s+/g, " ").trim();
    } catch{
      return "";
    }
  }

  function childCount(panel) {
    if (!isValid(panel) || typeof panel.GetChildCount !== "function") return 0;
    try {
      return panel.GetChildCount() || 0;
    } catch{
      return 0;
    }
  }

  function childAt(panel, index) {
    if (!isValid(panel) || typeof panel.GetChild !== "function") return null;
    try {
      return panel.GetChild(index);
    } catch{
      return null;
    }
  }

  function hasClass(panel, className) {
    if (!isValid(panel) || typeof panel.BHasClass !== "function") return false;
    try {
      return panel.BHasClass(className);
    } catch{
      return false;
    }
  }

  function findChild(root, id) {
    if (!isValid(root) || typeof root.FindChildTraverse !== "function") return null;
    try {
      const found = root.FindChildTraverse(id);
      return isValid(found) ? found : null;
    } catch{
      return null;
    }
  }

  function findClass(root, className) {
    if (!isValid(root)) return null;
    if (typeof root.FindChildrenWithClassTraverse === "function") {
      try {
        const matches = root.FindChildrenWithClassTraverse(className);
        if (matches && matches.length) {
          for (let i = 0; i < matches.length; i += 1) {
            if (isValid(matches[i])) return matches[i];
          }
        }
      } catch{}
    }
    if (hasClass(root, className)) return root;
    // 兜底递归必须带节点预算:root 可能是整棵 HUD 树,无预算递归会卡死主线程(黑屏)
    const budget = { visited: 0 };
    const limit = 3000;
    function walk(panel) {
      if (!isValid(panel)) return null;
      budget.visited += 1;
      if (budget.visited > limit) return null;
      if (hasClass(panel, className)) return panel;
      const count = childCount(panel);
      for (let i = 0; i < count; i += 1) {
        const found = walk(childAt(panel, i));
        if (found) return found;
      }
      return null;
    }
    return walk(root);
  }

  function getRoot() {
    let root = $.GetContextPanel();
    while (root && root.GetParent && root.GetParent()) root = root.GetParent();
    return root;
  }

  function scanPanelsByType(root, type, maxDepth, maxNodes) {
    const out = [];
    const budget = { visited: 0 };
    const depthLimit = (maxDepth === undefined || maxDepth === null) ? 80 : maxDepth;
    const nodeLimit = (maxNodes === undefined || maxNodes === null) ? TOPBAR_SCAN_MAX_NODES : maxNodes;
    function visit(panel, depth) {
      if (!isValid(panel) || depth > depthLimit || budget.visited >= nodeLimit) return;
      budget.visited += 1;
      try {
        if (String(panel.paneltype || "") === type) out.push(panel);
      } catch{}
      const count = childCount(panel);
      for (let i = 0; i < count; i += 1) visit(childAt(panel, i), depth + 1);
    }
    visit(root, 0);
    out.__visited = budget.visited;
    return out;
  }

  function findAllPanelsByType(root, type) {
    // 兜底扫描统一压预算:深度放宽但总节点 3000 封顶,避免任何轮询路径拖慢主线程
    return scanPanelsByType(root, type, 80, 3000);
  }

  function collectPanelsByIds(root, ids, maxDepth, out, budget) {
    if (!isValid(root) || maxDepth < 0) return;
    const st = budget || { nodes: 0 };
    st.nodes += 1;
    if (st.nodes > 4000) return;
    if (typeof root.FindChildTraverse === "function") {
      try {
        for (let i = 0; i < ids.length; i += 1) {
          const found = root.FindChildTraverse(ids[i]);
          if (isValid(found)) out.push(found);
        }
      } catch{}
    }
    const count = childCount(root);
    for (let i = 0; i < count; i += 1) collectPanelsByIds(childAt(root, i), ids, maxDepth - 1, out, st);
  }


  function collectPanelsByClasses(root, classes, maxDepth, out, budget) {
    if (!isValid(root) || maxDepth < 0) return;
    const st = budget || { nodes: 0, hits: 0 };
    st.nodes += 1;
    if (st.nodes > 4000) return;
    if (typeof root.FindChildrenWithClassTraverse === "function") {
      try {
        for (let c = 0; c < classes.length; c += 1) {
          const matches = root.FindChildrenWithClassTraverse(classes[c]) || [];
          for (let i = 0; i < matches.length; i += 1) {
            if (!isValid(matches[i])) continue;
            out.push(matches[i]);
            st.hits += 1;
            if (st.hits >= 200) return;
          }
        }
        return;
      } catch{}
    }
    for (let c = 0; c < classes.length; c += 1) {
      if (hasClass(root, classes[c])) {
        out.push(root);
        st.hits += 1;
        if (st.hits >= 200) return;
      }
    }
    const count = childCount(root);
    for (let i = 0; i < count; i += 1) collectPanelsByClasses(childAt(root, i), classes, maxDepth - 1, out, st);
  }

  // 结构兜底扫描:不依赖 paneltype(不同游戏版本差异大),用固定 id + class 定位玩家条目。
  function findTopbarPlayerEntries(root) {
    const out = [];
    if (!isValid(root)) return out;
    const seen = new Set();
    const add = function (entry) {
      if (!isValid(entry) || seen.has(entry)) return;
      seen.add(entry);
      out.push(entry);
    };
    // 定位条目容器:优先顶栏根,回退全树(新版顶栏根类型是 HudTopBar)
    let entryScope = root;
    try {
      const topBar = findChild(root, TOPBAR_ROOT_ID) || findChild(root, "HudTopBar");
      if (isValid(topBar)) entryScope = topBar;
    } catch{}
    const isEntryType = function (panel) {
      try {
        return TOPBAR_PLAYER_TYPE_ALTS.indexOf(String(panel.paneltype || "")) >= 0;
      } catch{
        return false;
      }
    };
    // 反查最近条目容器:Label/Badge -> 祖先中 paneltype 匹配的面板。
    // 只读 paneltype(属性访问,毫秒级);绝不在这里做 findClass 子树递归(会把主线程卡死)。
    const nearestEntry = function (panel) {
      for (let p = panel, d = 0; isValid(p) && d < 20; p = (p.GetParent ? p.GetParent() : null), d += 1) {
        if (p === entryScope || p === root) break;
        if (isEntryType(p)) return p;
      }
      return null;
    };
    // 1) 固定 id 前缀 TopBarPlayer0..23(旧版顶栏条目 id):
    //    先探测 TopBarPlayer0 是否存在,避免新版(无此 id)每轮白跑 24 次全树遍历
    try {
      const hasLegacyIds = !!(entryScope.FindChildTraverse && isValid(entryScope.FindChildTraverse("TopBarPlayer0")));
      if (hasLegacyIds) {
        for (let i = 0; i < 24; i += 1) {
          const p = entryScope.FindChildTraverse ? entryScope.FindChildTraverse("TopBarPlayer" + i) : null;
          if (isValid(p)) add(p);
        }
      }
    } catch{}
    // 2) TeamsContainer 内按 HeroName 标签反查条目容器(玩家名+英雄名同容器,旧版)
    let scope = null;
    try {
      const topBar = findChild(root, TOPBAR_ROOT_ID);
      if (isValid(topBar)) scope = findChild(topBar, TOPBAR_TEAMS_ID);
    } catch{}
    if (!isValid(scope)) scope = findChild(root, TOPBAR_TEAMS_ID);
    if (isValid(scope)) {
      const heroLabels = [];
      collectPanelsByClasses(scope, TOPBAR_PLAYER_HERO_CLASSES, 32, heroLabels);
      for (let i = 0; i < heroLabels.length; i += 1) {
        const hl = heroLabels[i];
        if (!isValid(hl) || !safeText(hl)) continue;
        let entry = hl;
        let foundName = false;
        for (let p = hl, d = 0; isValid(p) && d < 12; p = (p.GetParent ? p.GetParent() : null), d += 1) {
          if (p === scope) break;
          for (let k = 0; k < TOPBAR_PLAYER_NAME_CLASSES.length; k += 1) {
            const nl = findClass(p, TOPBAR_PLAYER_NAME_CLASSES[k]);
            if (isValid(nl) && safeText(nl)) { entry = p; foundName = true; break; }
          }
          if (foundName) break;
        }
        if (foundName) add(entry);
      }
    }
    // 4) HeroBadge/HeroImage id 反查(新版条目内英雄徽章):
    //    优先单次原生 FindChildrenWithAttributeTraverse(旧实现每节点 FindChildTraverse 是 O(N^2))
    const badges = [];
    if (entryScope.FindChildrenWithAttributeTraverse) {
      try {
        const m1 = entryScope.FindChildrenWithAttributeTraverse("id", "HeroBadge") || [];
        for (let i = 0; i < m1.length; i += 1) badges.push(m1[i]);
      } catch{}
      try {
        const m2 = entryScope.FindChildrenWithAttributeTraverse("id", "HeroImage") || [];
        for (let i = 0; i < m2.length; i += 1) badges.push(m2[i]);
      } catch{}
    } else {
      collectPanelsByIds(entryScope, ["HeroBadge", "HeroImage"], 80, badges);
    }
    for (let i = 0; i < badges.length; i += 1) {
      const badge = badges[i];
      if (!isValid(badge)) continue;
      const entry = nearestEntry(badge);
      if (isValid(entry)) add(entry);
    }
    // 4.5) PlayerName class 反查(原生 FindChildrenWithClassTraverse 无预算限制,recon 已验证):
    // 新版顶栏条目常无 HeroBadge/HeroImage id,但 PlayerName Label 一定存在
    try {
      if (root.FindChildrenWithClassTraverse) {
        const nameMatches = entryScope.FindChildrenWithClassTraverse
          ? (entryScope.FindChildrenWithClassTraverse("PlayerName") || [])
          : [];
        for (let n = 0; n < nameMatches.length && n < 24; n += 1) {
          const entry = nearestEntry(nameMatches[n]);
          if (isValid(entry)) add(entry);
        }
      }
    } catch{}
    // 5) type 扫描兜底(版本回退):作用域优先顶栏根(小树,预算充足),找不到再回退整树
    if (out.length === 0) {
      if (!State.topbarTypeNextScan || nowMs() >= State.topbarTypeNextScan) {
        State.topbarTypeNextScan = nowMs() + 10000; // 全树 type 兑底很贵(5 类型×3000 节点):找不到时 10s 才重试
        const scopes = [];
        if (isValid(entryScope) && entryScope !== root) scopes.push(entryScope);
        scopes.push(root);
        for (let s = 0; s < scopes.length && out.length === 0; s += 1) {
          const isScope = scopes[s] === entryScope;
          for (let t = 0; t < TOPBAR_PLAYER_TYPE_ALTS.length; t += 1) {
            const typePlayers = scanPanelsByType(scopes[s], TOPBAR_PLAYER_TYPE_ALTS[t], 80, isScope ? 20000 : 3000);
            for (let i = 0; i < typePlayers.length; i += 1) add(typePlayers[i]);
          }
        }
      }
    }
    return out;
  }

  // ---- 场景侦察:启动后一次性 dump 顶栏/HUD/ESC 关键子树,定位玩家条目真实创建位置 ----
  function dumpReconTree(panel, label, depth, maxDepth) {
    if (!isValid(panel) || depth > maxDepth) return;
    const id = panelId(panel);
    const cls = panelClass(panel);
    const text = safeText(panel).slice(0, 60);
    const dlg = panelDialogSummary(panel);
    if (id || cls || text || dlg) {
      diagLog(label + " d=" + depth + " id=" + id + " type=" + String(panel.paneltype || "") + " class=" + cls + " text=" + text + (dlg ? " dlg={" + dlg + "}" : ""));
    }
    const count = childCount(panel);
    for (let i = 0; i < count && i < 14; i += 1) {
      dumpReconTree(childAt(panel, i), label + "." + i, depth + 1, maxDepth);
    }
  }

  function reconScene() {
    try {
      const root = getRoot();
      if (!isValid(root)) return;
      diagLog("recon root id=" + panelId(root) + " type=" + String(root.paneltype || "") + " class=" + panelClass(root) + " children=" + childCount(root));
      const chainParts = [];
      for (let p = root, d = 0; isValid(p) && d < 12; p = (p.GetParent ? p.GetParent() : null), d += 1) {
        chainParts.push(panelId(p) + "/" + String(p.paneltype || ""));
      }
      diagLog("recon rootChain=" + chainParts.join(" > "));
      // 线索侦察:全局定位玩家条目(PlayerName class / HeroBadge / HeroImage),打印完整祖先链,
      // 确定新版 UI 里条目到底建在哪个 paneltype 容器下(原生 API,只跑一次,毫秒级)
      const clues = [];
      const seenClues = new Set();
      const addClue = function (p, tag) {
        if (!isValid(p) || seenClues.has(p)) return;
        seenClues.add(p);
        clues.push({ p: p, tag: tag });
      };
      try {
        const nameMatches = root.FindChildrenWithClassTraverse ? root.FindChildrenWithClassTraverse("PlayerName") : [];
        for (let i = 0; i < nameMatches.length && i < 12; i += 1) addClue(nameMatches[i], "cls:PlayerName");
      } catch{}
      try {
        const badgeMatches = root.FindChildrenWithAttributeTraverse ? root.FindChildrenWithAttributeTraverse("id", "HeroBadge") : [];
        for (let i = 0; i < badgeMatches.length && i < 12; i += 1) addClue(badgeMatches[i], "id:HeroBadge");
      } catch{}
      try {
        const imgMatches = root.FindChildrenWithAttributeTraverse ? root.FindChildrenWithAttributeTraverse("id", "HeroImage") : [];
        for (let i = 0; i < imgMatches.length && i < 12; i += 1) addClue(imgMatches[i], "id:HeroImage");
      } catch{}
      if (clues.length === 0) {
        diagLog("recon clue: no PlayerName/HeroBadge/HeroImage found in whole tree");
      }
      for (let i = 0; i < clues.length; i += 1) {
        const clue = clues[i];
        const chain = [];
        for (let p = clue.p, d = 0; isValid(p) && d < 16; p = (p.GetParent ? p.GetParent() : null), d += 1) {
          chain.push(panelId(p) + "|" + String(p.paneltype || "") + "|" + panelClass(p));
        }
        diagLog("recon clue " + clue.tag + " text=" + safeText(clue.p).slice(0, 40) + " chain=" + chain.join(" <- "));
      }
      // 只用原生 FindChildTraverse 定位关键子树(毫秒级),不做全树 type 扫描,避免启动卡顿
      const targets = [];
      const seen = new Set();
      const addTarget = function (p) { if (isValid(p) && !seen.has(p)) { seen.add(p); targets.push(p); } };
      for (const id of ["Team1Chat", "Team2Chat", "Hud", "HudTopBar", "CitadelHudTopBar", "PlayersTab", "PlayersTabContents"]) {
        addTarget(findChild(root, id));
      }
      for (let i = 0; i < targets.length; i += 1) {
        const panel = targets[i];
        diagLog("recon target id=" + panelId(panel) + " type=" + String(panel.paneltype || "") + " class=" + panelClass(panel) + " children=" + childCount(panel));
        dumpReconTree(panel, "recon", 0, 1);
      }
      const players = findTopbarPlayerEntries(root);
      diagLog("recon topbar players=" + players.length);
      for (let i = 0; i < players.length && i < 5; i += 1) {
        const info = readTopbarIdentity(players[i]);
        diagLog("recon player[" + i + "] id=" + panelId(players[i]) + " type=" + String(players[i].paneltype || "") + " class=" + panelClass(players[i]) + " name=" + String(info && info.name || "") + " hero=" + String(info && info.hero || ""));
      }
      // ESC 菜单:廉价 findChild 定位(不做 findEscapeMenuRoot 的全树 type 扫描)
      const escTab = findChild(root, "PlayersTab");
      diagLog("recon escapeRoot=" + (isValid(escTab) ? "PlayersTab-found" : "not-found"));
      if (isValid(escTab)) dumpReconTree(escTab, "reconESC", 0, 1);
    } catch (e) {
      diagLog("recon failed: " + (e && e.message ? e.message : String(e)));
    }
  }

  function readTopbarIdentity(panel) {
    if (!isValid(panel)) return null;
    let name = "";
    for (let i = 0; i < TOPBAR_PLAYER_NAME_CLASSES.length; i += 1) {
      const label = findClass(panel, TOPBAR_PLAYER_NAME_CLASSES[i]);
      const text = safeText(label);
      if (text) { name = text; break; }
    }
    if (!name) name = panelDialogString(panel, ["player_name", "user_name", "PlayerName", "name", "playerName"]);
    let hero = "";
    for (let i = 0; i < TOPBAR_PLAYER_HERO_CLASSES.length; i += 1) {
      const label = findClass(panel, TOPBAR_PLAYER_HERO_CLASSES[i]);
      const text = safeText(label);
      if (text) { hero = text; break; }
    }
    if (!hero) hero = panelDialogString(panel, ["hero_name", "hero", "heroName", "HeroName", "heroname"]);
    if (!hero) {
      const badge = findChild(panel, "HeroBadge");
      if (isValid(badge)) {
        hero = readHeroFromHeroImage(badge) ||
          panelAttrString(badge, ["hero", "hero_name", "heroName", "hero_id", "heroId", "HeroID"]) ||
          panelPropString(badge, ["hero", "hero_name", "hero_id", "heroId", "HeroID", "m_nHeroID", "m_iHeroID"]);
      }
    }
    if (!hero) {
      const img = findChild(panel, "HeroImage");
      if (isValid(img)) hero = readHeroFromHeroImage(img);
    }
    hero = normalizeHeroName(normName(hero));
    let account = readProfileAccount(panel);
    if (!account) {
      // 顶栏条目本身可能不带账号字段:再探测 HeroBadge/HeroImage 子面板
      const probes = [];
      const badge = findChild(panel, "HeroBadge");
      if (isValid(badge)) probes.push(badge);
      const img = findChild(panel, "HeroImage");
      if (isValid(img)) probes.push(img);
      for (let i = 0; i < probes.length; i += 1) {
        const v = profileString(probes[i], TOPBAR_ACCOUNT_KEYS);
        if (v && looksLikeSteamAccount(v)) {
          account = normalizeSteamValue(v);
          break;
        }
      }
    }
    if (!account) {
      // passive probe: candidate hidden labels with different binding variables
      const probeIds = ["LCTTopBarAccount", "LCTTopBarAccount2", "LCTTopBarAccount3", "LCTTopBarAccount4", "LCTTopBarAccount5", "LCTTopBarAccount6"];
      const probeVals = [];
      for (let pi = 0; pi < probeIds.length; pi += 1) {
        const lbl = findChild(panel, probeIds[pi]);
        const v = safeText(lbl);
        probeVals.push(String(v || ""));
        if (v && looksLikeSteamAccount(v)) {
          account = normalizeSteamValue(v);
          break;
        }
      }
      if (!State.topbarAccountProbeLogged) {
        State.topbarAccountProbeLogged = true;
        diagLog("topbar account probe: " + probeIds.map(function (id, i) { return id + "=" + probeVals[i]; }).join(" "));
      }
    }
    if (account && !looksLikeSteamAccount(account)) account = "";
    let local = false;
    try {
      local = hasClass(panel, "IsSelf") || (typeof panel.BAscendantHasClass === "function" && panel.BAscendantHasClass("IsSelf"));
    } catch{}
    return { name: name, hero: hero, account: account, local: local, stats: readTopbarStats(panel) };
  }

  // 顶栏实时战绩:#KDAContainer 内 3 个数字(Kills/Deaths/Assists),灵魂取 TotalSoulsContainer
  function readTopbarStats(panel) {
    const stats = { kills: "", deaths: "", assists: "", souls: "" };
    try {
      const kda = findChild(panel, TOPBAR_KDA_CONTAINER_ID);
      if (isValid(kda)) {
        const nums = [];
        for (let i = 0; i < TOPBAR_KDA_STAT_CLASSES.length; i += 1) {
          const label = findClass(kda, TOPBAR_KDA_STAT_CLASSES[i]);
          const text = safeText(label);
          if (text && /^[0-9]+$/.test(text.trim())) nums.push(text.trim());
        }
        if (nums.length >= 3) {
          stats.kills = nums[0];
          stats.deaths = nums[1];
          stats.assists = nums[2];
        } else {
          // 单个合并文本 "12/5/9" 或 "12 / 5 / 9"
          const t = safeText(kda) || safeText(findClass(kda, TOPBAR_KDA_STAT_CLASSES[0]));
          const m = /([0-9]+)\s*\/\s*([0-9]+)\s*\/\s*([0-9]+)/.exec(t);
          if (m) { stats.kills = m[1]; stats.deaths = m[2]; stats.assists = m[3]; }
        }
      }
      for (let i = 0; i < TOPBAR_SOULS_IDS.length; i += 1) {
        const el = findChild(panel, TOPBAR_SOULS_IDS[i]);
        const text = safeText(el);
        if (text) {
          const t = String(text).replace(/,/g, "");
          const km = /([0-9.]+)\s*k/i.exec(t);
          const mm = /([0-9.]+)\s*m/i.exec(t);
          if (km) stats.souls = String(Math.round(parseFloat(km[1]) * 1000));
          else if (mm) stats.souls = String(Math.round(parseFloat(mm[1]) * 1000000));
          else stats.souls = String(t).replace(/[^0-9]/g, "");
          break;
        }
      }
    } catch{}
    return stats;
  }


  // 顶栏条目字段侦察(每局 1 次,轻量):dump 可枚举属性/对话框变量/常见 id 属性,
  // 用于发现代表 account_id/steamid 的字段名,实现零交互被动采集。
  function probeTopbarPanel(panel, index) {
    try {
      if (!isValid(panel)) return;
      diagLog("topbar probe[" + index + "] type=" + String(panel.paneltype || "") + " class=" + panelClass(panel) + " id=" + panelId(panel) + " layout=" + String(panel.layoutfile || ""));
      try {
        const own = Object.keys(panel) || [];
        const vals = [];
        for (let i = 0; i < own.length && i < 60; i += 1) {
          const k = own[i];
          try {
            const v = panel[k];
            if (v !== undefined && v !== null && v !== "" && typeof v !== "function" && typeof v !== "object") vals.push(k + "=" + String(v).slice(0, 60));
          } catch{}
        }
        diagLog("topbar probe keys=" + own.slice(0, 60).join(","));
        if (vals.length) diagLog("topbar probe vals=" + vals.join(" | ").slice(0, 500));
      } catch{}
      try {
        if (panel.GetDialogVariables) {
          let s = "";
          try { s = JSON.stringify(panel.GetDialogVariables()); } catch{ s = String(panel.GetDialogVariables()); }
          diagLog("topbar probe dlg=" + String(s).slice(0, 500));
        }
      } catch{}
      const ids = ["account_id", "accountid", "accountID", "account", "steamid", "steam_id", "steamId", "xuid", "player_id", "playerid", "playerId", "playerID", "m_playerID", "m_nPlayerID", "hero_id", "HeroID", "heroid", "heroId", "team", "team_id", "m_iSteamID", "m_steamID"];
      const attrHits = [];
      for (let i = 0; i < ids.length; i += 1) {
        try {
          if (panel.GetAttributeString) { const v = panel.GetAttributeString(ids[i], ""); if (v) attrHits.push(ids[i] + "=" + v); }
        } catch{}
        try {
          if (panel.GetAttributeInt) { const v = panel.GetAttributeInt(ids[i], -1); if (v > 0) attrHits.push(ids[i] + "=i" + v); }
        } catch{}
      }
      if (attrHits.length) diagLog("topbar probe attr=" + attrHits.join(" | "));
    } catch{}
  }

  function refreshTopbarIdentity() {
    try {
      const root = getRoot();
      if (!isValid(root)) return;
      if (State.topbarNextRefresh && nowMs() < State.topbarNextRefresh) return;
      State.topbarNextRefresh = nowMs() + TOPBAR_REFRESH_MS;
      let players = findTopbarPlayerEntries(root);
      if (!players.length && (!State.topbarDeepNextScan || nowMs() >= State.topbarDeepNextScan)) {
        // 全树类型深度兜底:覆盖全部候选类型(运行时条目可能是 CitadelHudTopBarPlayer 等),
        // 与 findTopbarPlayerEntries 内部策略共享节流节奏,避免每 20s 刷新都做全树扫描
        State.topbarDeepNextScan = nowMs() + 10000;
        for (let t = 0; t < TOPBAR_PLAYER_TYPE_ALTS.length; t += 1) {
          players = findAllPanelsByType(root, TOPBAR_PLAYER_TYPE_ALTS[t]);
          if (players.length) break;
        }
      }
      if (!players.length) {
        if (!State.topbarScanned) diagLog("topbar identity scan: no player entries (root=" + panelId(root) + ")");
        else if (!State.topbarEmptyLogged || nowMs() - State.topbarEmptyLogged > 30000) {
          State.topbarEmptyLogged = nowMs();
          diagLog("topbar scan: 0 entries (match ongoing, root=" + panelId(root) + ")");
          // capture the current scene structure every 90s while the topbar
          // stays invisible, so we can adapt findTopbarPlayerEntries to new
          // game builds
          if (!State.reconNext || nowMs() >= State.reconNext) {
            State.reconNext = nowMs() + 90000;
            try { reconScene(); } catch{}
          }
        }
        return;
      }
      const heroByName = {};
      const nameByHero = {};
      const accountByHero = {};
      const accountByName = {};
      let selfName = State.selfName || "";
      let validHeroes = 0;
      let validNames = 0;
      for (let i = 0; i < players.length; i += 1) {
        const info = readTopbarIdentity(players[i]);
        if (!info) continue;
        const nameKey = normName(info.name);
        const heroKey = info.hero;
        if (nameKey && heroKey) {
          heroByName[nameKey] = heroKey;
          nameByHero[heroKey] = info.name;
          validHeroes += 1;
          validNames += 1;
        } else if (heroKey) {
          validHeroes += 1;
        }
        if (info.account) {
          if (heroKey) accountByHero[heroKey] = info.account;
          if (nameKey) accountByName[nameKey] = info.account;
        }
        if (info.local && info.name) selfName = info.name;
        if (nameKey && info.stats && (info.stats.kills || info.stats.deaths || info.stats.assists || info.stats.souls)) {
          State.liveStats = State.liveStats || {};
          State.liveStats[nameKey] = { kills: info.stats.kills, deaths: info.stats.deaths, assists: info.stats.assists, souls: info.stats.souls, hero: heroKey };
        }
      }
      if (validHeroes === 0 && (!State.topbarHeroLogged || nowMs() - State.topbarHeroLogged > 30000)) {
        State.topbarHeroLogged = nowMs();
        diagLog("topbar scan: entries=" + players.length + " but heroes=0 (name/hero labels unreadable)");
      }
      if (validHeroes > 0) {
        State.topbarHeroByName = heroByName;
        State.topbarNameByHero = nameByHero;
        syncSharedIdentity();
        const rosterSig = currentRosterSignature();
        if (State.steamIdRosterCollected && State.steamIdRosterSignature && rosterSig !== State.steamIdRosterSignature) {
          State.steamIdRosterCollected = false;
          State.steamIdRosterNextAttempt = 0;
          State.steamIdFoundLogged = false;
          State.steamIdDiagLogged = false;
        }
      }
      if (Object.keys(accountByHero).length || Object.keys(accountByName).length) {
        State.accountByHero = Object.assign({}, State.accountByHero || {}, accountByHero);
        State.accountByName = Object.assign({}, State.accountByName || {}, accountByName);
      }
      if (selfName) State.selfName = selfName;
      if (!State.topbarScanned) {
        State.topbarScanned = true;
        diagOnce("topbar_scan", "topbar identity scan players=" + players.length + " heroes=" + validHeroes + " names=" + validNames + " self=" + (State.selfName || ""));
        for (let i = 0; i < players.length && i < 3; i += 1) {
          const info = readTopbarIdentity(players[i]);
          if (info) diagLog("topbar_entry", "topbar entry[" + i + "] id=" + panelId(players[i]) + " name=" + String(info.name || "") + " hero=" + String(info.hero || "") + " account=" + String(info.account || ""));
        }
        if (players.length) probeTopbarPanel(players[0], 0);
      }
    } catch (e) {
      if (!State.topbarScanned) diagLog("topbar identity scan failed: " + (e && e.message ? e.message : String(e)));
    }
  }



  // Hud 根上是否挂了 ShowEscapeMenu class(ESC 菜单打开标志,showrank 同款机制)。
  // 沿父链找 paneltype=CitadelHud 且 id=Hud 的祖先再 BHasClass,兼容 getRoot 顶点差异。
  function hudHasEscapeClass(root) {
    if (!isValid(root)) return false;
    try {
      if (typeof root.BHasClass === "function" && root.BHasClass(ESCAPE_OPEN_CLASS)) return true;
    } catch{}
    try {
      if (typeof root.BAscendantHasClass === "function" && root.BAscendantHasClass(ESCAPE_OPEN_CLASS)) return true;
    } catch{}
    for (let p = root, d = 0; isValid(p) && d < 24; p = (p.GetParent ? p.GetParent() : null), d += 1) {
      try {
        if (String(p.paneltype || "") === "CitadelHud" && (String(p.id || "") === "Hud" || panelId(p) === "Hud") &&
            typeof p.BHasClass === "function" && p.BHasClass(ESCAPE_OPEN_CLASS)) return true;
      } catch{}
    }
    // getRoot() 可能走到比 CitadelHud 更顶层的容器(root=顶层 Panel,CitadelHud 是子孙):
    // 向下原生遍历 ShowEscapeMenu class(无预算限制,recon 验证 FindChildrenWithClassTraverse 可用)
    try {
      if (root.FindChildrenWithClassTraverse) {
        const m = root.FindChildrenWithClassTraverse(ESCAPE_OPEN_CLASS) || [];
        if (m.length > 0) return true;
      }
    } catch{}
    return false;
  }

  function isEscapeMenuOpen(escapeRoot, root) {
    if (!isValid(escapeRoot)) return false;
    // 常驻面板由祖先链控制显示:整链任一不可见即视为关闭
    // (BIsVisible 优先,否则逐父链查 visible,避免只看自身导致误判开卡)
    try {
      if (typeof escapeRoot.BIsVisible === "function") {
        if (!escapeRoot.BIsVisible()) return false;
      } else {
        for (let p = escapeRoot, d = 0; isValid(p) && d < 16; p = (p.GetParent ? p.GetParent() : null), d += 1) {
          if (p.visible === false) return false;
        }
      }
    } catch{}
    if (isValid(root) && hudHasEscapeClass(root)) return true;
    // showrank 同款:从 escapeRoot 沿父链找 CitadelHud/Hud 根再查 class
    for (let p = escapeRoot, d = 0; isValid(p) && d < 24; p = (p.GetParent ? p.GetParent() : null), d += 1) {
      try {
        if (String(p.paneltype || "") === "CitadelHud" && (String(p.id || "") === "Hud" || panelId(p) === "Hud") &&
            typeof p.BHasClass === "function" && p.BHasClass(ESCAPE_OPEN_CLASS)) return true;
      } catch{}
    }
    // 不再用 PlayersTab.visible 兑底判定:常驻面板在菜单关闭时 visible 仍为 undefined(误判打开),
    // 导致 captureEscapeRosterAccounts/scanSteamIdRows/probeEscapeTooltip 持续全树扫描(掉帧+刷屏)
    // ESC 打开状态只以 ShowEscapeMenu class 为准;检测不到 class 的版本按关闭处理
    return false;
  }

  // ESC 采集会话打开状态(带 root class 增强判断)
  function isSteamIdSessionOpen(session) {
    if (!session || !isValid(session.escapeRoot)) return false;
    return isEscapeMenuOpen(session.escapeRoot, session.root);
  }

  // 轻量定位任一资料卡面板:class/type 兜底(快速路径 ProfileCard/ProfilePage id 找不到时用)
  function findFirstProfilePanel(root) {
    try {
      const clsPanels = [];
      collectPanelsByClasses(root, [LCT_PROFILE_CARD_CLASS], 40, clsPanels);
      if (clsPanels.length && isValid(clsPanels[0])) return clsPanels[0];
    } catch{}
    for (let t = 0; t < PROFILE_CARD_TYPE_ALTS.length; t += 1) {
      const m = scanPanelsByType(root, PROFILE_CARD_TYPE_ALTS[t], 20, 1200);
      if (m.length && isValid(m[0])) return m[0];
    }
    for (let t = 0; t < PROFILE_PAGE_TYPE_ALTS.length; t += 1) {
      const m = scanPanelsByType(root, PROFILE_PAGE_TYPE_ALTS[t], 20, 1200);
      if (m.length && isValid(m[0])) return m[0];
    }
    return null;
  }

  function findVisibleProfilePanels(root) {
    const cards = [];
    const pages = [];
    const seen = new Set();
    const add = function (p) {
      if (isValid(p) && !seen.has(p)) { seen.add(p); cards.push(p); }
    };
    // 1) mod 覆盖的 profile_card.xml 根 class(最可靠)
    try {
      const clsPanels = [];
      collectPanelsByClasses(root, [LCT_PROFILE_CARD_CLASS], 40, clsPanels);
      for (let i = 0; i < clsPanels.length; i += 1) add(clsPanels[i]);
    } catch{}
    // 2) type 扫描兜底(多版本兼容;预算收紧)
    for (let t = 0; t < PROFILE_CARD_TYPE_ALTS.length; t += 1) {
      const m = scanPanelsByType(root, PROFILE_CARD_TYPE_ALTS[t], 32, 2000);
      for (let i = 0; i < m.length; i += 1) add(m[i]);
    }
    for (let t = 0; t < PROFILE_PAGE_TYPE_ALTS.length; t += 1) {
      const m = scanPanelsByType(root, PROFILE_PAGE_TYPE_ALTS[t], 32, 2000);
      for (let i = 0; i < m.length; i += 1) pages.push(m[i]);
    }
    return cards.concat(pages);
  }


  function snapshotProfileAccounts(root) {
    const panels = findVisibleProfilePanels(root);
    const accounts = [];
    for (let i = 0; i < panels.length; i += 1) {
      const account = readProfileAccount(panels[i]);
      if (account) accounts.push(account);
    }
    return accounts;
  }

  function changedProfileAccount(root, before) {
    const after = snapshotProfileAccounts(root);
    const beforeSet = new Set(before);
    let found = null;
    let count = 0;
    for (let i = 0; i < after.length; i += 1) {
      if (!beforeSet.has(after[i])) {
        found = after[i];
        count += 1;
      }
    }
    return count === 1 ? found : null;
  }

  // Release keyboard focus back to the game. If a TextEntry (e.g. the settings
  // "timeout" field) keeps focus after its panel is hidden, the keyboard keeps
  // being read as text and WASD no longer moves the hero.
  function dropInputFocus() {
    try {
      if (typeof DropInputFocus === "function") {
        DropInputFocus();
      } else {
        $.DispatchEvent("DropInputFocus");
      }
    } catch{}
  }

  function closePlayerCards() {
    try {
      if (typeof DismissAllContextMenus === "function") {
        DismissAllContextMenus();
      } else {
        $.DispatchEvent("DismissAllContextMenus");
      }
    } catch{}
    dropInputFocus();
  }

  function readPlayerRowHero(row) {
    if (!isValid(row)) return "";
    const hidden = findChild(row, LCT_ROW_HERO_ID);
    const hiddenText = safeText(hidden);
    if (hiddenText) return normalizeHeroName(normName(hiddenText));
    const name = safeText(findClass(row, TOPBAR_PLAYER_NAME_CLASS));
    const key = normName(name);
    if (key && State.topbarHeroByName && State.topbarHeroByName[key]) return State.topbarHeroByName[key];
    return "";
  }


  // 轮询检测当前悬停的玩家行(替代布局 onmouseover 事件——LCTRowHovered 跨布局上下文不可见,
  // 悬停会抛 ReferenceError)。BHasHoverStyle 是面板原生方法,任何布局上下文都能读,零跨上下文依赖。
  function detectHoverRow(force) {
    try {
      const root = getRoot();
      if (!isValid(root)) return;
      // 高频轮询节流:悬停状态不会瞬间变化,1s 一次足够;资料卡出现时 force 立即刷新
      if (!force && State.hoverNextScan && nowMs() < State.hoverNextScan) return;
      State.hoverNextScan = nowMs() + HOVER_SCAN_MS;
      const candidates = [];
      const seen = new Set();
      const add = function (p0) { if (isValid(p0) && !seen.has(p0)) { seen.add(p0); candidates.push(p0); } };
      const topbar = findTopbarPlayerEntries(root);
      for (let i = 0; i < topbar.length; i += 1) add(topbar[i]);
      // 顶栏找不到条目(比赛结构不匹配)时放慢到 3s,避免每 1s 全树兑底
      if (topbar.length === 0 && !force) State.hoverNextScan = nowMs() + 3000;
      // ESC 行:优先用 5s 轮询缓存的 escapeRoot;打开状态以 ShowEscapeMenu class 为准
      const escRoot = isValid(State.escRoot) ? State.escRoot : null;
      if (isValid(escRoot)) {
        let escOpen = false;
        try { escOpen = isEscapeMenuOpen(escRoot, root); } catch{}
        if (escOpen) {
          const listRows = [];
          collectPanelsByClasses(escRoot, [LCT_PLAYER_ROW_CLASS], 40, listRows);
          for (let i = 0; i < listRows.length; i += 1) add(listRows[i]);
          // class 已命中则跳过 type 全树兑底(省 3 次扫描)
          if (listRows.length === 0) {
            for (let t = 0; t < PLAYER_ROW_TYPE_ALTS.length; t += 1) {
              const m = scanPanelsByType(escRoot, PLAYER_ROW_TYPE_ALTS[t], 24, 1500);
              for (let j = 0; j < m.length; j += 1) add(m[j]);
            }
          }
        }
      }
      for (let i = 0; i < candidates.length; i += 1) {
        const row = candidates[i];
        let hovered = false;
        try { hovered = !!(row.BHasHoverStyle && row.BHasHoverStyle()); } catch{}
        if (!hovered) continue;
        let name = safeText(findClass(row, TOPBAR_PLAYER_NAME_CLASS));
        if (!name) name = safeText(findChild(row, "PlayerName")) || safeText(findChild(row, "UserName"));
        let hero = readPlayerRowHero(row) || readHeroFromRow(row);
        if (!hero) hero = readHeroFromHeroImage(findChild(row, "HeroBadge")) || readHeroFromHeroImage(findChild(row, "HeroImage"));
        if (!hero) hero = fallbackHeroForSender(name);
        State.hoverRow = { panel: row, hero: hero, name: name, t: nowMs() };
        break;
      }
    } catch{}
  }

  // 名单签名:英雄|昵称 组合,换局(顶栏阵容变化)后强制重采 steamid
  function rowRosterSignature() {
    const heroes = Object.keys(State.topbarNameByHero || {}).sort();
    const names = Object.keys(State.topbarHeroByName || {}).sort();
    return "hero:" + heroes.join(",") + "|name:" + names.join(",");
  }

  function currentRosterSignature() {
    return rowRosterSignature();
  }

  function captureVisibleProfileAccounts(root) {
    try {
      if (!isValid(root)) return;
      // 快速路径:资料卡没打开就什么都不扫(原生 findChild 毫秒级,平时零开销)
      let quick = findChild(root, "ProfileCard") || findChild(root, "ProfilePage");
      if (!isValid(quick) && (!State.profileMissNextScan || nowMs() >= State.profileMissNextScan)) {
        quick = findFirstProfilePanel(root);
        State.profileMissNextScan = nowMs() + 15000; // 未找到时 15s 才再全树兑底,避免每 5s 白扫
      }
      if (!isValid(quick)) return;
      if (State.profileScanNextRefresh && nowMs() < State.profileScanNextRefresh) return;
      State.profileScanNextRefresh = nowMs() + 1000;
      detectHoverRow(true); // 资料卡出现时立即刷新悬停行,供配对使用(绕过节流)
      const panels = findVisibleProfilePanels(root);
      for (let i = 0; i < panels.length; i += 1) rememberProfileIdentity(panels[i]);
    } catch{}
  }

  function finishSteamIdRoster(session, complete) {
    if (session) {
      const accounts = Object.keys(State.accountByHero || {}).length;
      if (complete && accounts > 0) {
        State.steamIdRosterCollected = true;
        State.steamIdRosterSignature = rowRosterSignature();
        State.steamIdRosterNextAttempt = 0;
        if (!State.steamIdDiagLogged) {
          State.steamIdDiagLogged = true;
          diagLog("steamid roster collected accounts=" + accounts + " rows=" + session.rows.length);
        }
      } else {
        State.steamIdRosterCollected = false;
        State.steamIdRosterSignature = "";
        State.steamIdRosterNextAttempt = nowMs() + 5000;
        if (!State.steamIdDiagLogged) {
          diagLog("steamid roster pass incomplete accounts=" + accounts + " rows=" + (session ? session.rows.length : 0));
        }
      }
    }
    State.steamIdEscape = null;
    closePlayerCards();
  }

  function inspectSteamIdRow(session, row, before, attempt) {
    if (!session || session !== State.steamIdEscape || session.finished) return;
    if (!isValid(session.escapeRoot) || !isSteamIdSessionOpen(session)) {
      State.steamIdEscape = null;
      return;
    }
    const account = changedProfileAccount(session.root, before) || row.steamid || "";
    if (account) {
      // 跨行差异学习:上一张资料卡指纹 vs 当前卡,自动发现账号字段名(不盲试字段)
      try {
        const cards = findVisibleProfilePanels(session.root);
        if (cards.length && session.lastCardFp) {
          const hits = discoverAccountFromFingerprints(session.lastCardFp, dumpProfileFingerprint(cards[0]));
          learnDiscoveredAccount(hits);
        }
        if (cards.length) session.lastCardFp = dumpProfileFingerprint(cards[0]);
      } catch{}
      State.accountByHero = State.accountByHero || {};
      State.accountByHero[row.hero] = account;
      State.accountByName = State.accountByName || {};
      const name = State.topbarNameByHero && State.topbarNameByHero[row.hero];
      if (name) State.accountByName[normName(name)] = account;
      session.index += 1;
      probeNextSteamIdRow(session);
      return;
    }
    if (attempt < STEAMID_PROBE_DELAYS.length) {
      $.Schedule(STEAMID_PROBE_DELAYS[attempt], function () {
        inspectSteamIdRow(session, row, before, attempt + 1);
      });
    } else {
      session.index += 1;
      probeNextSteamIdRow(session);
    }
  }

  function probeNextSteamIdRow(session) {
    if (!session || session !== State.steamIdEscape) return;
    if (!isValid(session.escapeRoot) || !isSteamIdSessionOpen(session)) {
      State.steamIdEscape = null;
      return;
    }
    if (session.index >= session.rows.length) {
      finishSteamIdRoster(session, true);
      return;
    }
    const row = session.rows[session.index];
    if (!row || !isValid(row.mainContents)) {
      session.index += 1;
      probeNextSteamIdRow(session);
      return;
    }
    if (State.accountByHero && State.accountByHero[row.hero]) {
      session.index += 1;
      probeNextSteamIdRow(session);
      return;
    }
    if (row.steamid) {
      const norm = normalizeSteamValue(row.steamid);
      State.accountByHero = State.accountByHero || {};
      State.accountByHero[row.hero] = norm;
      const rname = State.topbarNameByHero && State.topbarNameByHero[row.hero];
      if (rname) {
        State.accountByName = State.accountByName || {};
        State.accountByName[normName(rname)] = norm;
      }
      session.index += 1;
      probeNextSteamIdRow(session);
      return;
    }
    const before = snapshotProfileAccounts(session.root);
    try {
      // 悬停模拟:MouseOver 优先(资料卡由 hover 触发),异常再退到 Activated
      try {
        $.DispatchEvent("MouseOver", row.mainContents, "mouse");
      } catch{
        try {
          $.DispatchEvent("Activated", row.mainContents, "mouse");
        } catch{
          session.index += 1;
          probeNextSteamIdRow(session);
          return;
        }
      }
    } catch{
      session.index += 1;
      probeNextSteamIdRow(session);
      return;
    }
    $.Schedule(STEAMID_PROBE_DELAYS[0], function () {
      inspectSteamIdRow(session, row, before, 1);
    });
  }

  function collectStructuralRosterRows(scope) {
    const out = [];
    const seen = new Set();
    const addRow = function (p) {
      if (!isValid(p) || seen.has(p)) return;
      seen.add(p);
      out.push(p);
    };
    try {
      const nameLabels = [];
      collectPanelsByClasses(scope, TOPBAR_PLAYER_NAME_CLASSES, 60, nameLabels);
      for (const label of nameLabels) {
        if (!isValid(label)) continue;
        let row = label.GetParent ? label.GetParent() : null;
        let guard = 0;
        while (isValid(row) && guard < 8) {
          guard += 1;
          if (hasClass(row, LCT_PLAYER_ROW_CLASS)) { addRow(row); break; }
          if (String(row.paneltype || "") === PLAYER_ROW_TYPE) { addRow(row); break; }
          const mc = findChild(row, "MainContents");
          if (mc && mc !== row) { addRow(row); break; }
          row = row.GetParent ? row.GetParent() : null;
        }
      }
    } catch{}
    return out;
  }

  function scanSteamIdRows(root, escapeRoot) {
    const panels = [];
    const seen = new Set();
    const addRowPanel = function (p) {
      if (!isValid(p) || seen.has(p)) return;
      seen.add(p);
      panels.push(p);
    };
    // 1) mod 覆盖的 players_list_entry.xml 根 class(最可靠,不依赖 paneltype)
    try {
      const clsPanels = [];
      collectPanelsByClasses(root, [LCT_PLAYER_ROW_CLASS], 60, clsPanels);
      for (let i = 0; i < clsPanels.length; i += 1) addRowPanel(clsPanels[i]);
    } catch{}
    // 2) type 扫描兜底(多版本兼容)
    for (let t = 0; t < PLAYER_ROW_TYPE_ALTS.length; t += 1) {
      const m = findAllPanelsByType(root, PLAYER_ROW_TYPE_ALTS[t]);
      for (let i = 0; i < m.length; i += 1) addRowPanel(m[i]);
    }
    if (isValid(escapeRoot)) {
      // 结构兜底:ESC 菜单子树内按 PlayerName/HeroBadge 标签反查玩家行(不依赖我们的布局覆盖)
      const structural = collectStructuralRosterRows(escapeRoot);
      for (let s = 0; s < structural.length; s += 1) addRowPanel(structural[s]);
      // 行数变化才打(ESC 误判打开时每 5s 走到这里,不能每轮刷屏)
      if (structural.length && structural.length !== State.structuralRowsLogged) {
        State.structuralRowsLogged = structural.length;
        diagLog("steamid roster: structural rows=" + structural.length);
      }
      // 补充:HeroBadge 反查(部分版本玩家行没有 PlayerName class,但有 HeroBadge)
      try {
        const badgePanels = [];
        collectPanelsByClasses(escapeRoot, ["HeroBadge"], 60, badgePanels);
        for (let i = 0; i < badgePanels.length; i += 1) {
          if (!isValid(badgePanels[i])) continue;
          let cur = badgePanels[i].GetParent ? badgePanels[i].GetParent() : null;
          for (let d = 0; d < 6 && isValid(cur); d += 1) {
            if (findChild(cur, "MainContents") || hasClass(cur, "Controls")) { addRowPanel(cur); break; }
            if (String(cur.paneltype || "") === "CitadelPlayersListEntry") { addRowPanel(cur); break; }
            cur = cur.GetParent ? cur.GetParent() : null;
          }
        }
      } catch{}
    }
    const rows = [];
    for (let i = 0; i < panels.length; i += 1) {
      const panel = panels[i];
      let hero = readPlayerRowHero(panel);
      if (!hero) hero = readHeroFromRow(panel);
      if (!hero) hero = readHeroFromHeroImage(findChild(panel, "HeroBadge")) || readHeroFromHeroImage(findChild(panel, "HeroImage"));
      const mainContents = findChild(panel, "MainContents") || panel;
      const steamid = readSteamIdFromRow(panel);
      // 英雄或账号任一可读即保留:账号绑定正常但英雄读不到时,可凭行内昵称归属账号
      if (isValid(mainContents) && (hero || steamid)) {
        let name = "";
        for (let ni = 0; ni < TOPBAR_PLAYER_NAME_CLASSES.length; ni += 1) {
          const nl = findClass(panel, TOPBAR_PLAYER_NAME_CLASSES[ni]);
          const nt = safeText(nl);
          if (nt) { name = nt; break; }
        }
        if (!name) name = safeText(findChild(panel, "PlayerName")) || safeText(findChild(panel, "UserName"));
        rows.push({ root: panel, mainContents: mainContents, hero: hero, steamid: steamid, name: name });
      }
    }
    return rows;
  }


  function collectSteamIdRows(session, attempt) {
    if (!session || session !== State.steamIdEscape) return;
    if (!isValid(session.escapeRoot) || !isSteamIdSessionOpen(session)) {
      State.steamIdEscape = null;
      return;
    }
    const rows = scanSteamIdRows(session.root, session.escapeRoot);
    if (rows.length === 0 && attempt < STEAMID_ROW_DELAYS.length) {
      $.Schedule(STEAMID_ROW_DELAYS[attempt], function () {
        collectSteamIdRows(session, attempt + 1);
      });
      return;
    }
    session.rows = rows;
    session.index = 0;
    session.finished = false;
    probeNextSteamIdRow(session);
  }


  function findEscapeMenuRoot(root) {
    if (!isValid(root)) return null;
    // 1) type 扫描(多版本兼容;预算收紧,避免轮询拖慢主线程)
    for (let t = 0; t < ESCAPE_MENU_TYPE_ALTS.length; t += 1) {
      const matches = scanPanelsByType(root, ESCAPE_MENU_TYPE_ALTS[t], 32, 2000);
      for (let i = 0; i < matches.length; i += 1) {
        if (isValid(matches[i])) return matches[i];
      }
    }
    // 2) ShowEscapeMenu class 反查:带 class 面板的最近 ESC 类型祖先
    try {
      const clsPanels = [];
      collectPanelsByClasses(root, [ESCAPE_OPEN_CLASS], 40, clsPanels);
      for (let i = 0; i < clsPanels.length; i += 1) {
        let cur = clsPanels[i];
        for (let d = 0; d < 10 && isValid(cur); d += 1) {
          const t = String(cur.paneltype || "");
          if (ESCAPE_MENU_TYPE_ALTS.indexOf(t) >= 0) return cur;
          const parent = cur.GetParent ? cur.GetParent() : null;
          if (!isValid(parent)) break;
          cur = parent;
        }
      }
    } catch{}
    // 3) id 兜底:ESC 菜单固定子元素反查根
    for (let i = 0; i < ESCAPE_MENU_IDS.length; i += 1) {
      const p = findChild(root, ESCAPE_MENU_IDS[i]);
      if (!isValid(p)) continue;
      let cur = p;
      let typed = null;
      for (let d = 0; d < 10 && isValid(cur); d += 1) {
        const t = String(cur.paneltype || "");
        if (ESCAPE_MENU_TYPE_ALTS.indexOf(t) >= 0) { typed = cur; break; }
        const parent = cur.GetParent ? cur.GetParent() : null;
        if (!isValid(parent)) break;
        cur = parent;
      }
      if (isValid(typed)) return typed;
      return cur;
    }
    // 4) root 兜底:Hud 根带 ShowEscapeMenu class 时,ESC 根可能是其子面板
    try {
      if (typeof root.BHasClass === "function" && root.BHasClass(ESCAPE_OPEN_CLASS)) return root;
    } catch{}
    return null;
  }

  // ESC 打开期间低频侦察:捕捉 hover 玩家行时出现的 steamid tooltip 文本及其面板结构
  // (1s 节流;只扫 escapeRoot 子树,6000 节点预算,不影响帧率)
  function probeEscapeTooltip(root, escapeRoot) {
    try {
      if (!isValid(escapeRoot)) return;
      if (State.tooltipNextProbe && nowMs() < State.tooltipNextProbe) return;
      State.tooltipNextProbe = nowMs() + 1000;
      const scope = escapeRoot;
      const hits = [];
      const budget = { nodes: 0, hits: 0 };
      (function walk(panel, depth) {
        if (!isValid(panel) || depth > 24) return;
        budget.nodes += 1;
        if (budget.nodes > 2000 || budget.hits >= 6) return;
        const text = safeText(panel);
        if (text && text.length < 80 && (/STEAM_\d|7656119\d{10}|\b\d{9,10}\b/i.test(text))) {
          hits.push({ panel: panel, text: text, id: panelId(panel), cls: panelClass(panel) });
          budget.hits += 1;
        }
        const count = childCount(panel);
        for (let i = 0; i < count; i += 1) walk(childAt(panel, i), depth + 1);
      })(scope, 0);
      if (hits.length) {
        for (let i = 0; i < hits.length; i += 1) {
          const h = hits[i];
          const chain = [];
          for (let p = h.panel, d = 0; isValid(p) && d < 10; p = (p.GetParent ? p.GetParent() : null), d += 1) {
            chain.push(panelId(p) + "|" + String(p.paneltype || "") + "|" + panelClass(p));
          }
          diagLog("tooltip steamid text=" + h.text + " id=" + h.id + " class=" + h.cls + " chain=" + chain.join(" <- "));
        }
      }
    } catch{}
  }

  // ESC 玩家列表被动采集(零交互,只读不派发事件):打开 ESC 时玩家行渲染即绑定
  // {i:r:account_id},直接读行内 LCTRowAccount 隐藏 Label 采集全部玩家账号,
  // 不再模拟悬停/点击(旧版主动开卡会抢走控制权)。行内昵称优先归属,英雄兜底。
  function captureEscapeRosterAccounts(root, escapeRoot) {
    try {
      if (!isValid(escapeRoot)) return;
      let escOpen = false;
      try { escOpen = isEscapeMenuOpen(escapeRoot, root); } catch{}
      if (!escOpen) {
        // class 判据失效的版本兜底:BIsVisible 为真即视为 ESC 打开(常驻面板关闭时不可见)
        try {
          if (typeof escapeRoot.BIsVisible === "function" && escapeRoot.BIsVisible()) escOpen = true;
        } catch{}
      }
      if (!escOpen) return;
      if (State.escRosterNextScan && nowMs() < State.escRosterNextScan) return;
      State.escRosterNextScan = nowMs() + 5000;
      const rows = scanSteamIdRows(root, escapeRoot);
      if (!rows.length) {
        if (!State.rosterRowsLogged || nowMs() - State.rosterRowsLogged > 15000) {
          State.rosterRowsLogged = nowMs();
          diagLog("steamid roster rows=0 (escapeRoot=" + panelId(escapeRoot) + " paneltype=" + String(escapeRoot.paneltype || "") + ")");
        }
        return;
      }
      let gainedHero = 0;
      let gainedName = 0;
      for (let i = 0; i < rows.length; i += 1) {
        const row = rows[i];
        const nameKey = row.name ? normName(row.name) : "";
        // hero mapping is kept even when steamid is not yet available:
        // nick <-> hero is enough for chat logs to fill the hero field.
        if (row.hero) {
          State.nameByHero = State.nameByHero || {};
          if (!State.nameByHero[row.hero]) gainedHero += 1;
          State.nameByHero[row.hero] = row.name || State.nameByHero[row.hero];
          if (nameKey) {
            State.heroByName = State.heroByName || {};
            if (!State.heroByName[nameKey]) gainedHero += 1;
            State.heroByName[nameKey] = row.hero;
          }
        }
        if (!row.steamid || !looksLikeSteamAccount(row.steamid)) continue;
        const norm = normalizeSteamValue(row.steamid);
        if (row.hero) {
          State.accountByHero = State.accountByHero || {};
          if (!State.accountByHero[row.hero]) gainedHero += 1;
          State.accountByHero[row.hero] = norm;
        }
        if (nameKey) {
          State.accountByName = State.accountByName || {};
          if (!State.accountByName[nameKey]) gainedName += 1;
          State.accountByName[nameKey] = norm;
        }
      }
      syncSharedIdentity();
      if (gainedHero || gainedName) {
        diagOnce("steamid_gained", "steamid roster rows=" + rows.length + " gainedHero=" + gainedHero + " gainedName=" + gainedName + " totalAccounts=" + Object.keys(State.accountByName || {}).length);
      }
    } catch{}
  }

  // ESC 左栏注入「翻译设置」入口:把现有 LCTSettingsPanel 临时挂到 ESC 根,
  // 复用同一个 State / BTIPC 客户端(不复制面板,不抢窄带信道)。
  // 关闭时挂回原聊天布局;ESC 菜单关闭时由 pollSteamIdRoster 兜底恢复。
  const ESC_SETTINGS_BUTTON_ID = "LCTSettingsMenuButton";
  let escSettingsButtonLogged = false;
  let escSubDumped = false;
  let escOrderLogged = false;
  let escHostParent = null;   // 面板原来的父节点(聊天布局根)
  let settingsHomeParent = null;  // 同上,但两个入口共用(关闭时挂回去)
  let escHostedPanel = null;  // 当前挂到 ESC 的面板实例
  let escBackdrop = null;     // ESC 里的遮罩(挡住 EscapeBackground 的 resume 点击)

  // 把设置面板挂到**全局 UI 根**(getRoot() 一路走到整棵 UI 树顶端 = 整屏、flow-children:none)。
  // 为什么两个入口都挂全局根:
  //  - /tr:原宿主 <CitadelChat> 只有 350px 宽、聊天收起时整块隐藏
  //    → 面板被裁(汉字显示不全)而且"开一会儿就消失"。
  //  - ESC:原宿主 CitadelHudEscapeMenu 的内部盒子比屏幕大约 1.34 倍(截图反推)
  //    → align center 算出来的中心不是屏幕中心,面板偏右下、底边出屏。
  function hostSettingsPanel(panel) {
    if (!isValid(panel)) return false;
    const top = getRoot();
    if (!isValid(top)) return false;
    if (!settingsHomeParent || !isValid(settingsHomeParent)) {
      try { settingsHomeParent = panel.GetParent ? panel.GetParent() : null; } catch{ settingsHomeParent = null; }
    }
    if (!escHostParent || !isValid(escHostParent)) escHostParent = settingsHomeParent;
    let moved = false;
    try {
      if (!panel.GetParent || panel.GetParent() !== top) panel.SetParent(top);
      moved = true;
    } catch (e) {
      diagLog("hostfail", "PANORAMA: settings SetParent(getRoot) failed: " + (e && e.message ? e.message : String(e)));
    }
    diagLog("host", "PANORAMA: settings hosted=" + (moved ? "root" : "unchanged")
      + " sameAsHome=" + (settingsHomeParent && panel.GetParent && panel.GetParent() === settingsHomeParent ? "yes" : "no"));
    return moved;
  }

  function ensureEscapeBackdrop(escRoot) {
    if (escBackdrop && isValid(escBackdrop)) return;
    try {
      let existing = null;
      try { existing = findChild(escRoot, "LCTSettingsBackdrop"); } catch{}
      if (existing) { escBackdrop = existing; return; }
      const bd = $.CreatePanel("Panel", escRoot, "LCTSettingsBackdrop");
      if (!bd) return;
      bd.style.width = "100%";
      bd.style.height = "100%";
      bd.style.backgroundColor = "rgba(0, 0, 0, 0.55)";
      bd.style.zIndex = "4900";
      if (typeof bd.SetPanelEvent === "function") {
        bd.SetPanelEvent("onactivate", function () {
          settingsOpen = false;
          closeSettingsPanel();
        });
      }
      escBackdrop = bd;
    } catch (e) {
      diagLog("escbdfail", "PANORAMA: ESC backdrop failed: " + (e && e.message ? e.message : String(e)));
    }
  }

  function restoreEscPanel() {
    const panel = (escHostedPanel && isValid(escHostedPanel))
      ? escHostedPanel
      : findChild(getRoot(), SETTINGS_PANEL_ID);
    if (escBackdrop && isValid(escBackdrop)) {
      try { escBackdrop.DeleteAsync(0); } catch{}
    }
    escBackdrop = null;
    const home = (escHostParent && isValid(escHostParent)) ? escHostParent : settingsHomeParent;
    if (panel && isValid(panel) && home && isValid(home)) {
      try { panel.SetParent(home); } catch{}
    }
    escHostParent = null;
    settingsHomeParent = null;
    escHostedPanel = null;
  }

  function openEscapeSettings() {
    const panel = findChild(getRoot(), SETTINGS_PANEL_ID);
    if (!panel) {
      setStatus("设置面板未找到(chat.xml 未生效?)");
      return;
    }
    const escRoot = (State.escRoot && isValid(State.escRoot)) ? State.escRoot : findEscapeMenuRoot(getRoot());
    if (!isValid(escRoot)) {
      setStatus("ESC 菜单还没就绪,请重新按 ESC");
      return;
    }
    if (!escHostParent) {
      try { escHostParent = panel.GetParent ? panel.GetParent() : null; } catch{}
    }
    escHostedPanel = panel;
    ensureEscapeBackdrop(escRoot);
    const moved = hostSettingsPanel(panel);
    if (!moved) {
      setStatus("无法把设置面板挂到 ESC 菜单");
      restoreEscPanel();
      return;
    }
    settingsOpen = true;
    openSettingsPanel();
    diagLog("escopen", "PANORAMA: settings hosted in ESC root");
  }

  // 读面板 id / 文本:id 属性在这版引擎上不一定挂在 .id 上,两个来源都试
  function panelIdOf(p) {
    let id = "";
    try { id = String(p.id || ""); } catch{}
    if (!id) { try { id = String(p.GetAttributeString("id") || ""); } catch{} }
    return id;
  }

  function panelTextOf(p) {
    let tx = "";
    try { tx = String(p.text || ""); } catch{}
    if (!tx) { try { tx = String(p.GetAttributeString("text") || ""); } catch{} }
    return tx;
  }

  // 一次性把 ESC 子树压成一行日志(路径:id:类型:文本),用于核对真实行结构
  function describePanelTree(root, maxNodes) {
    const out = [];
    const stack = [{ p: root, path: "" }];
    let visited = 0;
    while (stack.length > 0 && visited < maxNodes) {
      const item = stack.pop();
      const p = item.p;
      if (!isValid(p)) continue;
      visited += 1;
      const id = panelIdOf(p);
      let type = "";
      try { type = String(p.paneltype || ""); } catch{}
      let tx = panelTextOf(p);
      if (tx.length > 12) tx = tx.slice(0, 12);
      if (id || tx) out.push(item.path + ":" + id + ":" + type + (tx ? ":" + tx : ""));
      const n = childCount(p);
      for (let i = n - 1; i >= 0; i -= 1) stack.push({ p: childAt(p, i), path: item.path + "." + i });
    }
    return out.join(";");
  }

  // 沿父链爬到 ESC 布局根:子面板上的 FindChildTraverse 在本作里不可靠
  // (日志一直是 anchor=none),从根上查才稳定。
  function findEscapeLayoutRoot(escapeRoot) {
    let root = escapeRoot;
    let guard = 0;
    while (guard < 40 && isValid(root)) {
      let parent = null;
      try { parent = root.GetParent ? root.GetParent() : null; } catch{}
      if (!isValid(parent)) break;
      root = parent;
      guard += 1;
    }
    return root;
  }

  // 手动 DFS 按 id 找面板(id 忽略大小写),作为 FindChildTraverse 失效时的兜底
  function findPanelByIdWalk(scope, wanted, maxNodes) {
    if (!isValid(scope)) return null;
    const target = String(wanted || "").toLowerCase();
    if (!target) return null;
    const stack = [scope];
    let visited = 0;
    const limit = Math.max(100, maxNodes || 3000);
    while (stack.length > 0 && visited < limit) {
      const p = stack.pop();
      if (!isValid(p)) continue;
      visited += 1;
      const id = panelIdOf(p);
      if (id && id.toLowerCase() === target) return p;
      const n = childCount(p);
      for (let i = n - 1; i >= 0; i -= 1) stack.push(childAt(p, i));
    }
    return null;
  }

  // QOL 的 ESC 设置入口就挂在原生 #SubOptions 里(玩家反馈 / 设置 那组小行),
  // 这里照做:优先 #SubOptions 作宿主,尽量排在 #quit 之前。
  function findEscapeSubOptions(escapeRoot) {
    let sub = null;
    try { sub = findChild(escapeRoot, "SubOptions"); } catch{}
    if (isValid(sub)) return sub;
    const top = findEscapeLayoutRoot(escapeRoot);
    try { sub = findChild(top, "SubOptions"); } catch{}
    if (isValid(sub)) return sub;
    sub = findPanelByIdWalk(top, "SubOptions", 3000);
    if (isValid(sub)) return sub;
    return findPanelByIdWalk(escapeRoot, "SubOptions", 2000);
  }

  // 原生「设置」行作锚点:入口插在「玩家反馈」与「设置」之间,即 QOL 的位置
  function findEscapeRowAnchor(sub) {
    let settings = null;
    try { settings = findChild(sub, "Settings"); } catch{}
    if (!isValid(settings)) settings = findPanelByIdWalk(sub, "Settings", 400);
    if (!isValid(settings)) {
      // 文本兜底:QOL 布局可能改了 id,直接找「设置 / Settings」标签
      const stack = [sub];
      let visited = 0;
      while (stack.length > 0 && visited < 400) {
        const p = stack.pop();
        if (!isValid(p)) continue;
        visited += 1;
        const low = panelTextOf(p).trim().toLowerCase();
        if (low === "设置" || low === "settings") { settings = p; break; }
        const n = childCount(p);
        for (let i = n - 1; i >= 0; i -= 1) stack.push(childAt(p, i));
      }
    }
    if (!isValid(settings)) return null;
    // 沿父链上爬到 SubOptions 的直接子节点(即整行),避免把入口塞进按钮内部
    let node = settings;
    let cursor = settings;
    let guard = 0;
    while (guard < 8 && isValid(cursor)) {
      guard += 1;
      const parent = cursor.GetParent ? cursor.GetParent() : null;
      if (!isValid(parent)) break;
      node = cursor;
      if (parent === sub) break;
      cursor = parent;
    }
    return node;
  }

  function pickEscapeSettingsHost(escapeRoot) {
    const sub = findEscapeSubOptions(escapeRoot);
    if (isValid(sub)) {
      if (!escSubDumped) {
        escSubDumped = true;
        diagLog("esctree-sub", "PANORAMA: ESC sub=[" + describePanelTree(sub, 300) + "]");
      }
      const anchor = findEscapeRowAnchor(sub);
      if (isValid(anchor)) return { host: sub, anchor: anchor };
      // 兜底:按行序插在第 2 行之前(玩家反馈之后、设置之前),避免落到「退出游戏」下面
      if (childCount(sub) >= 3) {
        const second = childAt(sub, 1);
        if (isValid(second)) return { host: sub, anchor: second };
      }
      return { host: sub, anchor: null };
    }
    return { host: escapeRoot, anchor: null };
  }

  // 入口外观完全沿用原生小行(nav_menu_item minor):24px、暗色,鼠标选中才变绿;
  // 齿轮在文字后面(右侧),始终可见但低透明度 —— 与「玩家反馈 / 设置」同格式。
  function styleEscapeSettingsButton(btn) {
    if (!isValid(btn)) return;
    try {
      btn.style.width = "fit-children";
      btn.style.height = "fit-children";
      btn.style.horizontalAlign = "left";
      btn.style.verticalAlign = "bottom";
      btn.style.backgroundColor = "#00000000";
      btn.style.backgroundImage = "none";
      btn.style.marginLeft = "0px";
      btn.style.marginTop = "2px";
      btn.style.marginBottom = "2px";
    } catch{}
    const label = findChild(btn, ESC_SETTINGS_BUTTON_ID + "Label");
    if (isValid(label)) {
      label.text = "DEADLOCKLINGUA";
      try { label.style.height = "fit-children"; } catch{}
    }
    const icon = findChild(btn, ESC_SETTINGS_BUTTON_ID + "Icon");
    if (isValid(icon)) {
      if (isValid(label)) {
        try {
          if (typeof icon.MoveChildAfter === "function") icon.MoveChildAfter(label);
          else if (typeof label.MoveChildBefore === "function") label.MoveChildBefore(icon);
        } catch{}
      }
      try { icon.style.visibility = "visible"; } catch{}
      try { icon.style.opacity = "0.35"; } catch{}
      try { icon.style.width = "20px"; } catch{}
      try { icon.style.height = "20px"; } catch{}
      try { icon.style.marginLeft = "8px"; } catch{}
      try { icon.style.marginRight = "0px"; } catch{}
    }
  }

  function ensureEscapeSettingsButton(escapeRoot) {
    if (!isValid(escapeRoot)) return;
    let pick;
    try { pick = pickEscapeSettingsHost(escapeRoot); } catch{ pick = { host: escapeRoot, anchor: null }; }
    const host = pick.host;
    const anchor = pick.anchor;
    const placeBefore = function (panel) {
      if (!isValid(anchor) || !isValid(panel) || panel === anchor) return;
      // 三种排序方式依次尝试:本作 MoveChild* 在子面板上表现不可靠,所以都试一遍
      try {
        if (typeof panel.MoveChildBefore === "function") panel.MoveChildBefore(anchor);
      } catch{}
      try {
        const par = panel.GetParent ? panel.GetParent() : null;
        if (isValid(par) && typeof par.MoveChildBefore === "function") par.MoveChildBefore(panel, anchor);
      } catch{}
      try {
        if (typeof anchor.MoveChildAfter === "function") anchor.MoveChildAfter(panel);
      } catch{}
      // 兜底:从锚点起(含锚点)到底的兄弟依次重挂一次父节点,
      // SetParent 会把它追加到末尾,结果入口被挤到锚点之前
      try {
        const par = panel.GetParent ? panel.GetParent() : null;
        if (isValid(par) && par === anchor.GetParent()) {
          const tail = [];
          let hit = false;
          const n = childCount(par);
          for (let i = 0; i < n; i += 1) {
            const sib = childAt(par, i);
            if (!isValid(sib)) continue;
            if (sib === anchor) hit = true;
            if (hit && sib !== panel) tail.push(sib);
          }
          for (let i = 0; i < tail.length; i += 1) {
            try { tail[i].SetParent(par); } catch{}
          }
        }
      } catch{}
    };
    // 排序结果核对:把宿主当前子项按顺序打印一次
    const logOrder = function () {
      if (escOrderLogged) return;
      escOrderLogged = true;
      try {
        const parts = [];
        const n = childCount(host);
        for (let i = 0; i < n; i += 1) {
          const p = childAt(host, i);
          if (!isValid(p)) continue;
          const tx = panelTextOf(p).trim().slice(0, 10);
          parts.push(i + ":" + (panelIdOf(p) || "-") + (tx ? "(" + tx + ")" : ""));
        }
        diagLog("escorder", "PANORAMA: ESC order host=" + panelIdOf(host) + " [" + parts.join(",") + "]");
      } catch{}
    };
    try {
      let existing = null;
      try { existing = findChild(getRoot(), ESC_SETTINGS_BUTTON_ID); } catch{}
      if (!isValid(existing)) { try { existing = findChild(escapeRoot, ESC_SETTINGS_BUTTON_ID); } catch{} }
      if (!isValid(existing)) existing = findPanelByIdWalk(findEscapeLayoutRoot(escapeRoot), ESC_SETTINGS_BUTTON_ID, 3000);
      if (isValid(existing)) {
        // 旧构建曾把它挂在 #LeftStripe / 布局根下(排在屏幕外),这里纠正父节点与外观
        const cur = existing.GetParent ? existing.GetParent() : null;
        if (cur !== host) {
          try { existing.SetParent(host); } catch{}
          escSettingsButtonLogged = false;
        }
        styleEscapeSettingsButton(existing);
        placeBefore(existing);
        logOrder();
        return;
      }
      const btn = $.CreatePanel("Button", host, ESC_SETTINGS_BUTTON_ID);
      if (!btn) return;
      btn.AddClass("nav_menu_item");
      btn.AddClass("minor");
      try { btn.style.flowChildren = "right"; } catch{}
      // 先建文字、后建齿轮,保证齿轮在文字右侧(不依赖 MoveChildAfter)
      const label = $.CreatePanel("Label", btn, ESC_SETTINGS_BUTTON_ID + "Label");
      if (label) {
        label.AddClass("menuButtonLabel");
        label.text = "DEADLOCKLINGUA";
      }
      const icon = $.CreatePanel("Panel", btn, ESC_SETTINGS_BUTTON_ID + "Icon");
      if (icon) {
        icon.AddClass("smallIcon");
        icon.AddClass("GearIcon");
      }
      styleEscapeSettingsButton(btn);
      placeBefore(btn);
      logOrder();
      const handler = function () { openEscapeSettings(); };
      const hasSetPanelEvent = typeof btn.SetPanelEvent === "function";
      if (hasSetPanelEvent) btn.SetPanelEvent("onactivate", handler);
      else {
        try { btn.SetAttributeString("onactivate", "LCTEscapeOpenSettings();"); } catch{}
      }
      if (!escSettingsButtonLogged) {
        escSettingsButtonLogged = true;
        diagLog("escbtn", "PANORAMA: ESC settings entry injected host=" + panelId(host) + "/" + String(host.paneltype || "") + " anchor=" + (isValid(anchor) ? panelId(anchor) : "none"));
      }
    } catch (e) {
      diagLog("escbtnfail", "PANORAMA: ESC settings entry failed: " + (e && e.message ? e.message : String(e)));
    }
  }

  function pollSteamIdRoster() {
    try {
      const root = getRoot();
      if (!isValid(root)) return;
      detectHoverRow(); // 每轮刷新悬停行(ESC 打开无资料卡时也记录,点击查看资料前必悬停)
      if (State.rosterNextPoll && nowMs() < State.rosterNextPoll) return;
      State.rosterNextPoll = nowMs() + ROSTER_POLL_MS;
      const escapeRoot = findEscapeMenuRoot(root);
      State.escRoot = isValid(escapeRoot) ? escapeRoot : null;
      if (isValid(escapeRoot)) ensureEscapeSettingsButton(escapeRoot);
      // ESC 关闭时把临时挂过去的面板收回聊天布局,避免 settingsOpen 状态与可见性错位
      if (settingsOpen && escHostedPanel && (!isValid(escapeRoot) || !isEscapeMenuOpen(escapeRoot, root))) {
        settingsOpen = false;
        closeSettingsPanel();
      }
      // 被动路径:资料卡已打开(用户自己悬停/点击)时零成本扫描+差异学习,
      // 不做悬停模拟,不会主动打开任何人的资料卡
      captureVisibleProfileAccounts(root);
      if (isValid(escapeRoot) && isEscapeMenuOpen(escapeRoot, root)) {
        if (!State.steamIdFoundLogged) {
          State.steamIdFoundLogged = true;
          diagLog("steamid roster: escape menu found (" + panelId(escapeRoot) + "/" + String(escapeRoot.paneltype || "") + ")");
          // ESC 侦察(一次性):dump ESC 根子树(深度3),定位玩家行结构
          dumpReconTree(escapeRoot, "escRoot", 0, 3);
        }
        // 不再主动悬停模拟:主动点开资料卡会抢走控制权。
        // 被动路径 1:ESC 玩家行只读采集 {i:r:account_id}(零交互,打开 ESC 即自动采集全部玩家);
        // 被动路径 2:用户自己悬停时 captureVisibleProfileAccounts 扫描+差异学习。
        captureEscapeRosterAccounts(root, escapeRoot);
        probeEscapeTooltip(root, escapeRoot);
      } else if (State.steamIdEscape) {
        State.steamIdEscape = null;
      } else if (!State.steamIdDiagLogged) {
        State.steamIdDiagLogged = true;
        diagLog("steamid roster: escape menu not found yet");
      }
    } catch{}
  }


  function profileString(panel, keys) {
    if (!isValid(panel)) return "";
    for (let i = 0; i < keys.length; i += 1) {
      try {
        if (panel.GetDialogVariableString) {
          const v = panel.GetDialogVariableString(keys[i], "");
          if (v) return String(v);
        }
      } catch{}
      try {
        if (panel.GetDialogVariable) {
          const v = panel.GetDialogVariable(keys[i]);
          if (v !== undefined && v !== null && v !== "") return String(v);
        }
      } catch{}
      try {
        if (panel.GetDialogVariableInt) {
          const v = panel.GetDialogVariableInt(keys[i], -1);
          if (v > 0) return String(v);
        }
      } catch{}
      try {
        if (panel.GetAttributeString) {
          const v = panel.GetAttributeString(keys[i], "");
          if (v) return String(v);
        }
      } catch{}
      try {
        const v = panel[keys[i]];
        if (v !== undefined && v !== null && v !== "" && typeof v !== "object") return String(v);
      } catch{}
    }
    return "";
  }

  // 收集面板下所有 Label 文本指纹:id/class -> text(差异发现用)
  function collectLabelFingerprint(panel, depth, maxDepth, out, budget) {
    if (!isValid(panel) || depth > maxDepth || budget.labels >= PROFILE_DISCOVERY_MAX_LABELS) return;
    budget.visited += 1;
    if (budget.visited > 4000) return;
    const text = safeText(panel);
    if (text) {
      const id = panelId(panel);
      const cls = panelClass(panel);
      if (id && !out.byId[id]) out.byId[id] = text;
      if (cls && !out.byClass[cls]) out.byClass[cls] = text;
      out.texts.push(text);
    }
    const count = childCount(panel);
    for (let i = 0; i < count; i += 1) collectLabelFingerprint(childAt(panel, i), depth + 1, maxDepth, out, budget);
  }

  // 资料卡全量指纹:Label 文本 + 对话框变量 + 属性 + 自有属性(差异对比用)
  function dumpProfileFingerprint(panel) {
    const fp = { byId: {}, byClass: {}, texts: [], dlg: {}, attrs: {}, props: {} };
    try {
      collectLabelFingerprint(panel, 0, PROFILE_DISCOVERY_MAX_DEPTH, fp, { visited: 0, labels: 0 });
    } catch{}
    for (let i = 0; i < PROFILE_DISCOVERY_DLG_KEYS.length; i += 1) {
      const k = PROFILE_DISCOVERY_DLG_KEYS[i];
      const v = profileString(panel, [k]);
      if (v) fp.dlg[k] = v;
    }
    for (let i = 0; i < PROFILE_DISCOVERY_ATTR_KEYS.length; i += 1) {
      const k = PROFILE_DISCOVERY_ATTR_KEYS[i];
      const v = panelAttrString(panel, [k]) || panelAttrIntString(panel, [k]);
      if (v) fp.attrs[k] = v;
    }
    try {
      const own = Object.keys(panel) || [];
      for (let i = 0; i < own.length && i < 120; i += 1) {
        const k = own[i];
        try {
          const v = panel[k];
          if (v !== undefined && v !== null && v !== "" && typeof v !== "function" && typeof v !== "object") fp.props[k] = String(v);
        } catch{}
      }
    } catch{}
    return fp;
  }

  // 从两份指纹差异中找出代表 steamid/account 的字段(值随玩家变化且像账号)
  function discoverAccountFromFingerprints(a, b) {
    const found = [];
    const tryVal = function (source, key, value) {
      const v = String(value || "").trim();
      if (!v || !looksLikeSteamAccount(v)) return;
      const norm = normalizeSteamValue(v);
      if (found.length < 8) found.push({ source: source, key: key, value: norm });
    };
    for (const k of Object.keys(a.byId || {})) {
      if (a.byId[k] !== b.byId[k]) tryVal("labelId", k, b.byId[k]);
    }
    for (const k of Object.keys(a.byClass || {})) {
      if (a.byClass[k] !== b.byClass[k]) tryVal("labelClass", k, b.byClass[k]);
    }
    for (const k of Object.keys(a.dlg || {})) {
      if (a.dlg[k] !== b.dlg[k]) tryVal("dlg", k, b.dlg[k]);
    }
    for (const k of Object.keys(a.attrs || {})) {
      if (a.attrs[k] !== b.attrs[k]) tryVal("attr", k, b.attrs[k]);
    }
    for (const k of Object.keys(a.props || {})) {
      if (a.props[k] !== b.props[k]) tryVal("prop", k, b.props[k]);
    }
    // 偏好排序:17 位 SteamID64 最可靠;字段名带 account/steam/xuid 其次;其余最后
    const score = function (h) {
      let s = 0;
      if (/^[0-9]{17}$/.test(h.value)) s += 100;
      if (/(account|steam|xuid|playerid|player_id)/i.test(h.key)) s += 50;
      if (h.source === "labelId" && /(account|steam|xuid)/i.test(h.key)) s += 30;
      return s;
    };
    found.sort(function (x, y) { return score(y) - score(x); });
    return found;
  }

  function learnDiscoveredAccount(hits) {
    if (!hits || !hits.length) return false;
    const cur = State.discoveredAccount || { labelIds: [], labelClasses: [], dlgKeys: [], attrKeys: [], propKeys: [] };
    let changed = false;
    for (let i = 0; i < hits.length; i += 1) {
      const h = hits[i];
      if (h.source === "labelId" && cur.labelIds.indexOf(h.key) < 0) { cur.labelIds.push(h.key); changed = true; }
      else if (h.source === "labelClass" && cur.labelClasses.indexOf(h.key) < 0) { cur.labelClasses.push(h.key); changed = true; }
      else if (h.source === "dlg" && cur.dlgKeys.indexOf(h.key) < 0) { cur.dlgKeys.push(h.key); changed = true; }
      else if (h.source === "attr" && cur.attrKeys.indexOf(h.key) < 0) { cur.attrKeys.push(h.key); changed = true; }
      else if (h.source === "prop" && cur.propKeys.indexOf(h.key) < 0) { cur.propKeys.push(h.key); changed = true; }
    }
    if (changed) {
      cur.via = "diff";
      State.discoveredAccount = cur;
      diagLog("steamid field discovered via diff: " + JSON.stringify(cur));
    }
    return changed;
  }

  // 先读隐藏宏 Label,再按已知/已发现账号标签 id 读取(原版 ProfileCard 有 AccountID Label)
  function readAccountFromLabelIds(panel, ids) {
    if (!isValid(panel)) return "";
    const label = findChild(panel, LCT_PROFILE_ACCOUNT_ID) || findChild(panel, LCT_PROFILE_PAGE_ACCOUNT_ID) || findChild(panel, LCT_TOP_BAR_ACCOUNT_ID);
    const labelText = safeText(label);
    if (labelText) return normalizeSteamValue(labelText);
    for (let i = 0; i < ids.length; i += 1) {
      const found = findChild(panel, ids[i]);
      const text = safeText(found);
      if (text && looksLikeSteamAccount(text)) return normalizeSteamValue(text);
    }
    return "";
  }

  // 按差异发现结果读取账号(标签 id/class、对话框变量、属性、自有属性)
  function readDiscoveredProfileAccount(panel) {
    const d = State.discoveredAccount;
    if (!d) return "";
    const fromLabels = readAccountFromLabelIds(panel, d.labelIds);
    if (fromLabels) return fromLabels;
    for (let i = 0; i < (d.labelClasses || []).length; i += 1) {
      const clsText = safeText(findClass(panel, d.labelClasses[i]));
      if (clsText && looksLikeSteamAccount(clsText)) return normalizeSteamValue(clsText);
    }
    const keys = (d.dlgKeys || []).concat(d.attrKeys || [], d.propKeys || []);
    for (let i = 0; i < keys.length; i += 1) {
      const v = profileString(panel, [keys[i]]);
      if (v && looksLikeSteamAccount(v)) return normalizeSteamValue(v);
    }
    return "";
  }

  // 兜底启发式:资料卡子树里扫 17 位 SteamID64 文本(唯一性强,不会误判为灵魂/等级)
  function readAccountFromAnyLabelText(panel) {
    if (!isValid(panel)) return "";
    const out = { texts: [] };
    try {
      collectLabelFingerprint(panel, 0, PROFILE_DISCOVERY_MAX_DEPTH, out, { visited: 0, labels: 0 });
    } catch{}
    for (let i = 0; i < out.texts.length; i += 1) {
      const t = String(out.texts[i] || "").trim();
      if (/^7656119\d{10}$/.test(t)) return t;
      const m = /(?:^|\s)(7656119\d{10})(?:\s|$)/.exec(t);
      if (m) return m[1];
    }
    return "";
  }

  function readProfileAccount(panel) {
    if (!isValid(panel)) return "";
    // 1) showrank_barebones 同款:直接读引擎属性(accountid=32位,steamid=64位),不依赖对话框变量
    const attr = panelAttrString(panel, ["accountid", "steamid", "steam_id", "steamId", "account_id", "account"]);
    if (attr && looksLikeSteamAccount(attr)) return normalizeSteamValue(attr);
    const attrInt = panelAttrIntString(panel, ["accountid", "account_id", "account", "steamid"]);
    if (attrInt && looksLikeSteamAccount(attrInt)) return normalizeSteamValue(attrInt);
    // 2) 完整 SteamID 对话框变量(r:account_id 等,覆盖无隐藏 Label 的版本)
    const raw64 = profileString(panel, ["accountid", "steamid", "steam_id", "steamId", "steamID", "m_iSteamID", "m_steamID", "xuid"]);
    if (raw64 && looksLikeSteamAccount(raw64)) return normalizeSteamValue(raw64);
    // 3) 隐藏 Label {i:r:account_id}(32 位账号 ID,换算 64 位)
    const hidden = readAccountFromLabelIds(panel, PROFILE_ACCOUNT_LABEL_IDS);
    if (hidden) return hidden;
    // 4) 已发现字段(历史 diff 学习结果)与兜底文本标签
    const discovered = readDiscoveredProfileAccount(panel);
    if (discovered) return discovered;
    const raw = profileString(panel, ["account_id", "accountid", "accountID", "account", "steamid", "steam_id", "steamId", "m_iSteamID", "xuid"]);
    if (raw) return normalizeSteamValue(raw);
    return readAccountFromAnyLabelText(panel);
  }

  function readProfileHero(panel) {
    if (!isValid(panel)) return "";
    const label = findClass(panel, "HeroName") || findClass(panel, "heroName") || findChild(panel, "HeroName") || findChild(panel, "HeroNameLabel");
    const text = safeText(label);
    if (text) {
      // 局地化英雄名或英文内部名直接归一化;数值 hero id 按表映射
      if (HERO_ID_TO_NAME[String(text).trim()]) return HERO_ID_TO_NAME[String(text).trim()];
      const mapped = normalizeHeroName(normName(text));
      if (mapped) return mapped;
    }
    const raw = profileString(panel, ["hero_id", "heroid", "heroId", "heroID", "HeroID", "m_nHeroID", "hero", "hero_name", "heroName", "HeroName"]);
    if (raw) {
      if (HERO_ID_TO_NAME[String(raw).trim()]) return HERO_ID_TO_NAME[String(raw).trim()];
      const mapped = normalizeHeroName(normName(raw));
      if (mapped) return mapped;
    }
    return "";
  }


  function readProfileName(panel) {
    if (!isValid(panel)) return "";
    // CitadelUserName 是特殊面板,文本在内部子 Label:先找 SelfName(资料页),再 UserName(资料卡)
    const selfNode = findChild(panel, "SelfName") || findChild(panel, "UserName") || findChild(panel, "UserNickname");
    const name = safeText(selfNode) || collectText(selfNode);
    if (name) return name;
    // 类别扫描兜底:部分版本用户名 Label 用 class 而非 id(原版 profile_card 结构差异)
    const byClass = safeText(findClass(panel, "UserName")) || safeText(findClass(panel, "UserNickname")) || safeText(findClass(panel, "SelfName")) ||
      safeText(findClass(panel, "PlayerName")) || safeText(findClass(panel, "playerName")) || safeText(findClass(panel, "NameLabel"));
    if (byClass) return byClass;
    const raw = profileString(panel, ["player_name", "playerName", "PlayerName", "name", "user_name", "username", "nickname", "display_name", "sender_name", "account_name"]);
    return raw || "";
  }

  function rememberProfileIdentity(profile) {
    if (!isValid(profile)) return;
    const account = readProfileAccount(profile);
    const hero = readProfileHero(profile);
    const name = readProfileName(profile);
    if (!account) {
      if (!State.profileEmptyLogged || nowMs() - State.profileEmptyLogged > 10000) {
        State.profileEmptyLogged = nowMs();
        diagLog("profile_empty", "profile card visible but account empty (type=" + String(profile.paneltype || "") + " class=" + panelClass(profile) + " id=" + panelId(profile) + ")");
      }
      return;
    }
    // 悬停配对:资料卡由用户悬停/点击玩家行触发时,把账号配到最近悬停的玩家行
    // (参考 showrank_barebones:账号来自资料卡;配对源是行上的英雄/昵称)
    let paired = false;
    const hr = State.hoverRow;
    if (hr && hr.t && nowMs() - hr.t <= STEAMID_HOVER_PAIR_MS) {
      const hh = hr.hero || "";
      const hn = hr.name ? normName(hr.name) : "";
      if (hh || hn) {
        State.accountByHero = State.accountByHero || {};
        State.accountByName = State.accountByName || {};
        if (hh) State.accountByHero[hh] = account;
        if (hn) {
          State.accountByName[hn] = account;
          if (hh) {
            State.heroByName = State.heroByName || {};
            State.heroByName[hn] = hh;
          }
        }
        paired = true;
        diagOnce("steamid_paired", "steamid paired via hover: hero=" + (hh || "") + " name=" + String(hr.name || "") + " steamid=" + account);
      }
    }
    if (name) {
      const key = normName(name);
      State.accountByName = State.accountByName || {};
      State.accountByName[key] = account;
      // 昵称配对:资料页/卡没有英雄时,用顶栏昵称->英雄映射补全,再挂到 accountByHero
      if (!hero) {
        const h = State.topbarHeroByName && State.topbarHeroByName[key];
        if (h) hero = h;
      }
    }
    if (hero) {
      State.accountByHero = State.accountByHero || {};
      State.accountByHero[hero] = account;
    }
    if (name && hero) {
      State.heroByName = State.heroByName || {};
      State.heroByName[normName(name)] = hero;
    }
    syncSharedIdentity();
    const seenKey = account + "|" + hero + "|" + name;
    State.profileAccountSeen = State.profileAccountSeen || {};
    if (!State.profileAccountSeen[seenKey]) {
      State.profileAccountSeen[seenKey] = true;
      diagLog("profile card identity: type=" + String(profile.paneltype || "") + " hero=" + (hero || "") + " name=" + (name || "") + " steamid=" + account + (paired ? " (paired)" : ""));
    }
  }

  function scanProfileCardsOnce() {
    try {
      const root = getRoot();
      if (!isValid(root)) return;
      const profiles = [];
      const seen = new Set();
      const add = function (p) {
        if (isValid(p) && !seen.has(p)) { seen.add(p); profiles.push(p); }
      };
      const clsPanels = [];
      collectPanelsByClasses(root, [LCT_PROFILE_CARD_CLASS], 40, clsPanels);
      for (let i = 0; i < clsPanels.length; i += 1) add(clsPanels[i]);
      const byId = findChild(root, "ProfileCard");
      if (isValid(byId) && PROFILE_CARD_TYPE_ALTS.indexOf(byId.paneltype) >= 0) add(byId);
      if (profiles.length === 0) {
        const page = findChild(root, "ProfilePage");
        if (isValid(page) && (PROFILE_PAGE_TYPE_ALTS.indexOf(page.paneltype) >= 0 || page.paneltype === "CitadelProfileCard")) add(page);
      }
      for (let i = 0; i < profiles.length; i += 1) rememberProfileIdentity(profiles[i]);
    } catch{}
  }

  function scanProfileCardsLoop() {
    scanProfileCardsOnce();
    captureVisibleProfileAccounts(getRoot());
    $.Schedule(PROFILE_LOOP_SECONDS, scanProfileCardsLoop);
  }

  // ================= 赛后记分板(比赛摘要:KDA/灵魂/伤害/胜负) =================

  function parseScoreboardNum(text) {
    const t = String(text || "").replace(/,/g, "").trim();
    if (!t) return "";
    const km = /^([0-9.]+)\s*k$/i.exec(t);
    const mm = /^([0-9.]+)\s*m$/i.exec(t);
    if (km) return String(Math.round(parseFloat(km[1]) * 1000));
    if (mm) return String(Math.round(parseFloat(mm[1]) * 1000000));
    const digits = t.replace(/[^0-9]/g, "");
    return digits || "";
  }

  // 判断 Team 容器是否属于赛后记分板(沿父链找 CitadelPostGameScoreboardNew 类型,
  // 找不到则要求树里有 MatchID 标签——局内 Tab 计分板没有这两个特征,避免误发摘要)
  function isPostGameScoreboardRoot(root, team) {
    if (!isValid(root) || !isValid(team)) return false;
    try {
      for (let p = team, d = 0; isValid(p) && d < 12; p = (p.GetParent ? p.GetParent() : null), d += 1) {
        if (String(p.paneltype || "") === SCOREBOARD_TYPE) return true;
      }
    } catch{}
    // MatchID 是赛后记分板独有(局内 Tab 计分板没有);TimeLabel 太通用,不作判据
    return isValid(findChild(root, SCOREBOARD_MATCH_ID));
  }

  function findScoreboardRoot() {
    try {
      const root = getRoot();
      if (!isValid(root)) return null;
      for (let i = 0; i < SCOREBOARD_TEAM_IDS.length; i += 1) {
        const team = findChild(root, SCOREBOARD_TEAM_IDS[i]);
        if (!isValid(team)) continue;
        // 只认赛后记分板:Team 容器里有 Player 行,且根/祖先类型或 MatchID 匹配
        const hasPlayers = team.FindChildrenWithClassTraverse
          ? (function () { try { return (team.FindChildrenWithClassTraverse(SCOREBOARD_PLAYER_CLASS) || []).length > 0; } catch{ return false; } })()
          : false;
        if (hasPlayers && isPostGameScoreboardRoot(root, team)) return root;
      }
    } catch{}
    return null;
  }

  function readScoreboardPlayer(row) {
    if (!isValid(row)) return null;
    const p = { name: "", hero: "", kills: "", deaths: "", assists: "", souls: "", playerDmg: "", objDmg: "", healing: "", local: false };
    for (let i = 0; i < SCOREBOARD_NAME_IDS.length; i += 1) {
      const nameText = safeText(findChild(row, SCOREBOARD_NAME_IDS[i]));
      if (nameText) { p.name = nameText; break; }
    }
    p.hero = readHeroFromRow(row) || readHeroFromHeroImage(findChild(row, "HeroBadge")) || readHeroFromHeroImage(findChild(row, "HeroImage"));
    for (const key of Object.keys(SCOREBOARD_STAT_IDS)) {
      for (let i = 0; i < SCOREBOARD_STAT_IDS[key].length; i += 1) {
        const v = parseScoreboardNum(safeText(findChild(row, SCOREBOARD_STAT_IDS[key][i])));
        if (v) { p[key] = v; break; }
      }
    }
    try {
      p.local = hasClass(row, SCOREBOARD_LOCAL_CLASS) || (typeof row.BAscendantHasClass === "function" && row.BAscendantHasClass(SCOREBOARD_LOCAL_CLASS));
    } catch{}
    // passive steamid: post-game scoreboard rows may carry account data
    p.steamid = readProfileAccount(row);
    if (!State.scoreboardProbeLogged && p.steamid) {
      State.scoreboardProbeLogged = true;
      diagLog("scoreboard account probe: name=" + p.name + " steamid=" + p.steamid + " hero=" + p.hero);
    }
    return p;
  }

  function scanPostGameScoreboard() {
    try {
      if (State.scoreboardNextScan && nowMs() < State.scoreboardNextScan) return;
      State.scoreboardNextScan = nowMs() + SCOREBOARD_SCAN_MS;
      const root = findScoreboardRoot();
      if (!isValid(root)) return;
      const matchId = safeText(findChild(root, SCOREBOARD_MATCH_ID)) || getMatchId();
      if (State.summarySent && State.summaryMatchId === matchId) return;
      const teams = [];
      let localTeam = "";
      let localWon = false;
      for (let t = 0; t < SCOREBOARD_TEAM_IDS.length; t += 1) {
        const teamPanel = findChild(root, SCOREBOARD_TEAM_IDS[t]);
        if (!isValid(teamPanel)) continue;
        const teamNo = t + 1;
        const won = hasClass(teamPanel, SCOREBOARD_WIN_CLASS) || (typeof teamPanel.BAscendantHasClass === "function" && teamPanel.BAscendantHasClass(SCOREBOARD_WIN_CLASS));
        const players = [];
        const rows = [];
        collectPanelsByClasses(teamPanel, [SCOREBOARD_PLAYER_CLASS], 20, rows);
        for (let i = 0; i < rows.length; i += 1) {
          const p = readScoreboardPlayer(rows[i]);
          if (!p || !p.name) continue;
          if (p.local) { localTeam = "team" + teamNo; localWon = won; }
          players.push(p);
        }
        if (players.length) teams.push({ team: "team" + teamNo, won: won, players: players });
      }
      if (!teams.length) return;
      const duration = safeText(findClass(root, SCOREBOARD_TIME_CLASS)) || "";
      const summary = {
        type: "summary",
        t: new Date().toISOString(),
        matchId: String(matchId || ""),
        duration: duration,
        localTeam: localTeam,
        localWon: localWon,
        teams: teams,
      };
      State.summarySent = true;
      State.summaryMatchId = matchId;
      diagLog("post-game scoreboard summary captured teams=" + teams.length + " localWon=" + localWon);
      // passive identity: scoreboard rows with steamid become player records,
      // bridge persists them in identity_cache for later matches
      const idLines = [];
      const idSeen = {};
      for (let ti = 0; ti < teams.length; ti += 1) {
        for (let pi = 0; pi < teams[ti].players.length; pi += 1) {
          const pp = teams[ti].players[pi];
          if (!pp.name || !pp.steamid) continue;
          const pkey = normName(pp.name);
          if (idSeen[pkey]) continue;
          idSeen[pkey] = true;
          idLines.push({ type: "player", name: pp.name, hero: String(pp.hero || ""), heroId: String(pp.heroId || ""), steamid: pp.steamid });
        }
      }
      flushChatLog(); // 比赛结束:立即冲刷未落盘的消息行,避免末尾日志丢失
      bridgePost("log", { matchId: matchId, lines: [summary] }, function () {});
      if (idLines.length) {
        diagLog("post-game scoreboard identities captured=" + idLines.length);
        bridgePost("log", { matchId: matchId, lines: idLines }, function () {});
      }
    } catch{}
  }

  // 收集面板下所有 Label 文本(处理 Text/Ping 等不同 contents 结构)
  function collectTextInto(panel, out) {
    if (!isValid(panel)) return;
    const text = safeText(panel);
    if (text) out.push(text);
    const count = childCount(panel);
    for (let i = 0; i < count; i += 1) {
      collectTextInto(childAt(panel, i), out);
    }
  }

  function collectText(panel) {
    const out = [];
    collectTextInto(panel, out);
    return out.join(" ").replace(/\s+/g, " ").trim();
  }

  // Collect row + likely child panels that carry sender/hero/identity attributes.
  // Panorama rows nest HeroImage under SenderImage, so direct-child traversal is
  // insufficient; FindChildTraverse / FindChildrenWithClassTraverse are required.
  function identityPanelCandidates(row) {
    const out = [];
    const add = function (p) { if (isValid(p)) out.push(p); };
    add(row);
    for (const id of ["HeroImage", "HeroBadge", "SenderImage", "AvatarImage", "MessageSource", "MessageContents"]) {
      add(findChild(row, id));
    }
    for (const cls of ["SenderHeroImage", "HeroImage", "HeroBadge", "SenderAvatarImage", "AvatarImage", "SenderName", "MessageBody"]) {
      add(findClass(row, cls));
    }
    const count = childCount(row);
    for (let i = 0; i < count && i < 12; i += 1) add(childAt(row, i));
    return out;
  }

  function panelAttrString(panel, attrs) {
    if (!isValid(panel)) return "";
    for (const attr of attrs) {
      try {
        const v = panel.GetAttributeString ? panel.GetAttributeString(attr, "") : "";
        if (v) return String(v);
      } catch{}
    }
    return "";
  }

  function panelAttrIntString(panel, attrs) {
    if (!isValid(panel)) return "";
    for (const attr of attrs) {
      try {
        if (panel.GetAttributeInt) {
          const v = panel.GetAttributeInt(attr, -1);
          if (v > 0) return String(v);
        }
      } catch{}
      try {
        const v = panel.GetAttributeString ? panel.GetAttributeString(attr, "") : "";
        if (v && v !== "0") return String(v);
      } catch{}
    }
    return "";
  }

  // 尽力从聊天行读取英雄名(行内 SenderHeroImage/HeroImage 面板;大厅行用 HeroIcon,失败返回空串)
  // 比旧版多扫一层子面板与常见属性名(游戏行内数据可能挂在任意子节点)
  function panelPropString(panel, attrs) {
    if (!isValid(panel)) return "";
    for (let i = 0; i < attrs.length; i += 1) {
      try {
        const v = panel[attrs[i]];
        if (v !== undefined && v !== null && v !== "") return String(v);
      } catch{}
    }
    return "";
  }

  function panelPropIntString(panel, attrs) {
    if (!isValid(panel)) return "";
    for (let i = 0; i < attrs.length; i += 1) {
      try {
        const v = panel[attrs[i]];
        if (v !== undefined && v !== null && v !== "" && Number(v) > 0) return String(v);
      } catch{}
    }
    return "";
  }

  // Dialog variables: the engine renders chat rows from {s:sender_name}/{s:channel_name}
  // style variables, and may also set hero/steam ones. Read them directly off panels.
  function panelDialogString(panel, keys) {
    if (!isValid(panel)) return "";
    for (let i = 0; i < keys.length; i += 1) {
      try {
        if (panel.GetDialogVariableString) {
          const v = panel.GetDialogVariableString(keys[i], "");
          if (v) return String(v);
        }
      } catch{}
      try {
        if (panel.GetDialogVariable) {
          const v = panel.GetDialogVariable(keys[i]);
          if (v !== undefined && v !== null && v !== "") return String(v);
        }
      } catch{}
      try {
        if (panel.GetDialogVariableInt) {
          const v = panel.GetDialogVariableInt(keys[i], -1);
          if (v > 0) return String(v);
        }
      } catch{}
    }
    return "";
  }

  function panelDialogIntString(panel, keys) {
    if (!isValid(panel)) return "";
    for (let i = 0; i < keys.length; i += 1) {
      try {
        if (panel.GetDialogVariableInt) {
          const v = panel.GetDialogVariableInt(keys[i], -1);
          if (v > 0) return String(v);
        }
      } catch{}
    }
    return "";
  }


  function panelId(panel) {
    try {
      return String((panel.GetAttributeString ? panel.GetAttributeString("id", "") : "") || "");
    } catch{ return ""; }
  }

  function panelClass(panel) {
    try {
      return String((panel.GetAttributeString ? panel.GetAttributeString("class", "") : "") || "");
    } catch{ return ""; }
  }

  function panelPropSummary(panel) {
    const keys = [];
    try {
      const own = Object.keys(panel) || [];
      for (let i = 0; i < own.length && i < 40; i += 1) keys.push(own[i]);
    } catch{}
    const out = [];
    for (let i = 0; i < keys.length; i += 1) {
      const k = keys[i];
      let v = "";
      try { v = String(panel[k]); } catch{}
      if (v && v.length <= 80) out.push(k + "=" + v);
    }
    return out.join(",");
  }

  function panelDialogSummary(panel) {
    const keys = ["hero_id", "heroid", "heroId", "heroID", "HeroID", "m_nHeroID", "hero_name", "heroName", "hero", "sender_name", "senderName", "channel_name", "channelName", "player_id", "playerid", "steam_id", "steamid", "account_id", "accountid", "xuid", "team_id", "team", "name", "message_text"];
    const out = [];
    for (let i = 0; i < keys.length; i += 1) {
      try {
        const v = panelDialogString(panel, [keys[i]]);
        if (v) out.push(keys[i] + "=" + v);
      } catch{}
    }
    return out.join(",");
  }

  function panelAttrSummary(panel) {
    const attrs = ["hero", "hero_name", "heroName", "heroname", "character", "character_name", "selected_hero", "hero_image", "heroid", "hero_id", "heroId", "selectedHeroId", "selected_hero_id", "m_HeroID", "steamid", "steam_id", "steamId", "m_iSteamID", "xuid", "playerid", "player_id", "data-player-id", "accountid", "account_id", "owner", "playerId"];
    const out = [];
    for (let i = 0; i < attrs.length; i += 1) {
      try {
        const v = panel.GetAttributeString ? panel.GetAttributeString(attrs[i], "") : "";
        if (v) out.push(attrs[i] + "=" + v);
      } catch{}
    }
    return out.join(",");
  }

  function dumpIdentityPanel(panel, label, depth, maxDepth, lightweight) {
    if (!isValid(panel) || depth > maxDepth) return;
    const id = panelId(panel);
    const cls = panelClass(panel);
    const dlg = panelDialogSummary(panel);
    if (lightweight) {
      // 轻量诊断:只输出 id/type/class/文本/对话框变量,避免大段属性序列化卡主线程
      const text = safeText(panel).slice(0, 40);
      if (id || cls || dlg || text) {
        diagLog("rowdiag [" + label + "] d=" + depth + " id=" + id + " type=" + String(panel.paneltype || "") + " class=" + cls + " text=" + text + " dlg={" + dlg + "}");
      }
    } else {
      const attrs = panelAttrSummary(panel);
      const props = panelPropSummary(panel);
      if (id || cls || attrs || props || dlg) {
        diagLog("rowdiag [" + label + "] d=" + depth + " id=" + id + " class=" + cls + " attrs={" + attrs + "} props={" + props + "} dlg={" + dlg + "}");
      }
    }
    const count = childCount(panel);
    const childLimit = lightweight ? 4 : 8;
    for (let i = 0; i < count && i < childLimit; i += 1) {
      dumpIdentityPanel(childAt(panel, i), label + "." + i, depth + 1, maxDepth, lightweight);
    }
  }

  function probeHeroImage(img) {
    if (!isValid(img)) return;
    try {
      const own = Object.keys(img) || [];
      diagLog("heroimg probe ownKeys=" + own.slice(0, 60).join(","));
    } catch{}
    try {
      const protoNames = [];
      let proto = Object.getPrototypeOf(img);
      for (let d = 0; d < 3 && proto; d += 1) {
        const names = Object.getOwnPropertyNames(proto) || [];
        for (let i = 0; i < names.length && protoNames.length < 90; i += 1) protoNames.push(names[i]);
        proto = Object.getPrototypeOf(proto);
      }
      diagLog("heroimg probe proto=" + protoNames.join(","));
    } catch{}
    const tryGet = function (label, fn) {
      try {
        const v = fn();
        if (v !== undefined && v !== null && v !== "") diagLog("heroimg probe " + label + "=" + String(v));
      } catch{}
    };
    tryGet("src", function () { return img.src; });
    tryGet("GetSource", function () { return img.GetSource ? img.GetSource() : ""; });
    tryGet("GetHeroName", function () { return img.GetHeroName ? img.GetHeroName() : ""; });
    tryGet("GetHeroID", function () { return img.GetHeroID ? img.GetHeroID() : ""; });
    tryGet("GetHeroId", function () { return img.GetHeroId ? img.GetHeroId() : ""; });
    tryGet("GetHero", function () { return img.GetHero ? img.GetHero() : ""; });
    tryGet("GetHeroIDName", function () { return img.GetHeroIDName ? img.GetHeroIDName() : ""; });
    tryGet("hero", function () { return img.hero; });
    tryGet("heroid", function () { return img.heroid; });
    tryGet("hero_id", function () { return img.hero_id; });
    tryGet("m_nHeroID", function () { return img.m_nHeroID; });
    tryGet("attr hero", function () { return img.GetAttributeString ? img.GetAttributeString("hero", "") : ""; });
    tryGet("attr hero_id", function () { return img.GetAttributeString ? img.GetAttributeString("hero_id", "") : ""; });
    tryGet("attrU hero_id", function () { return img.GetAttributeUInt32 ? img.GetAttributeUInt32("hero_id", 0) : 0; });
    tryGet("attrI hero_id", function () { return img.GetAttributeInt ? img.GetAttributeInt("hero_id", -1) : -1; });
    tryGet("dv hero_id", function () { return img.GetDialogVariableInt ? img.GetDialogVariableInt("hero_id", -1) : -1; });
    tryGet("dv hero_name", function () { return img.GetDialogVariableString ? img.GetDialogVariableString("hero_name", "") : ""; });
    tryGet("dv all", function () {
      if (!img.GetDialogVariables) return "";
      let s = "";
      try { s = JSON.stringify(img.GetDialogVariables()); } catch{ s = String(img.GetDialogVariables()); }
      return s.slice(0, 300);
    });
    tryGet("data", function () { return img.data ? JSON.stringify(img.data).slice(0, 300) : ""; });
    tryGet("layoutfile", function () { return img.layoutfile; });
    tryGet("paneltype", function () { return img.paneltype; });
    tryGet("id", function () { return img.id; });
  }

  function logRowIdentityDiagnostic(row, record) {
    // 每局最多 2 次、只 dump 1 层轻量信息:完整 3 层 dump 曾导致单帧 JS 95ms(掉帧)
    if (row.__lctIdentityDiag || State.identityDiagCount >= 2) return;
    row.__lctIdentityDiag = true;
    State.identityDiagCount += 1;
    diagLog("rowdiag sender=" + String(record.sender || "") + " channel=" + String(record.channel || "") + " text=" + String(record.text || "").slice(0, 60) + " hero=" + String(record.hero || "") + " steamid=" + String(record.steamid || ""));
    dumpIdentityPanel(row, "row", 0, 1, true);
    if (!State.heroImgProbed) {
      State.heroImgProbed = true;
      const heroImg = findChild(row, "HeroImage");
      if (isValid(heroImg)) probeHeroImage(heroImg);
    }
  }


  function readImageSource(img) {
    if (!isValid(img)) return "";
    try { if (img.src) return String(img.src); } catch{}
    try { if (typeof img.GetSource === "function") { const v = img.GetSource(); if (v) return String(v); } } catch{}
    try { if (img.style && img.style.backgroundImage) return String(img.style.backgroundImage); } catch{}
    return "";
  }

  function readHeroFromHeroImage(img) {
    if (!isValid(img)) return "";
    const dv = panelDialogString(img, ["hero_name", "heroName", "heroname", "hero", "selected_hero"]);
    if (dv) return normalizeHeroName(normName(dv));
    const hid = panelDialogString(img, ["hero_id", "heroid", "heroId", "heroID", "HeroID", "m_nHeroID"]);
    if (hid && HERO_ID_TO_NAME[String(hid)]) return HERO_ID_TO_NAME[String(hid)];
    const av = panelAttrString(img, ["hero", "hero_name", "heroName", "heroname", "heroNameStr", "hero_id", "heroid", "heroId", "HeroID", "heroimage", "character", "character_name"]);
    if (av) return normalizeHeroName(normName(av));
    const avi = panelAttrIntString(img, ["hero_id", "heroid", "heroId", "HeroID", "m_nHeroID", "m_iHeroID"]);
    if (avi && HERO_ID_TO_NAME[avi]) return HERO_ID_TO_NAME[avi];
    const pv = panelPropString(img, ["hero", "hero_id", "heroid", "heroId", "HeroID", "m_nHeroID", "m_iHeroID", "m_HeroID", "heroName"]);
    if (pv && HERO_ID_TO_NAME[pv]) return HERO_ID_TO_NAME[pv];
    if (pv && HERO_IMAGE_TO_NAME[String(pv).toLowerCase().replace(/-/g, "_")]) return HERO_IMAGE_TO_NAME[String(pv).toLowerCase().replace(/-/g, "_")];
    const dvi = panelDialogIntString(img, ["hero_id", "heroid", "heroId", "HeroID", "m_nHeroID"]);
    if (dvi && HERO_ID_TO_NAME[dvi]) return HERO_ID_TO_NAME[dvi];
    for (let i = 0; i < HERO_NAMES.length; i += 1) {
      const h = HERO_NAMES[i];
      if (hasClass(img, h) || hasClass(img, "hero_" + h)) return h;
    }
    const src = readImageSource(img);
    if (src) {
      const m = /([a-z0-9_]+?)_sm_psd/i.exec(src) || /heroes\/([a-z0-9_]+?)(?:\.|_)/i.exec(src);
      if (m) {
        const stem = m[1].toLowerCase().replace(/-/g, "_");
        if (HERO_IMAGE_TO_NAME[stem]) return HERO_IMAGE_TO_NAME[stem];
        if (HERO_IMAGE_TO_NAME[stem.replace(/_/g, "")]) return HERO_IMAGE_TO_NAME[stem.replace(/_/g, "")];
        if (HERO_NAMES.indexOf(stem) >= 0) return stem;
      }
    }
    // C++ 面板方法探测(不同版本暴露方式不同)
    const nameFns = ["GetHeroName", "GetHeroNameString", "GetHero", "GetHeroIDName", "GetHeroImageName"];
    for (let i = 0; i < nameFns.length; i += 1) {
      try {
        if (typeof img[nameFns[i]] === "function") {
          const v = img[nameFns[i]]();
          if (v) return normalizeHeroName(normName(String(v)));
        }
      } catch{}
    }
    const idFns = ["GetHeroID", "GetHeroId", "GetHeroIndex", "GetHeroIDValue"];
    for (let i = 0; i < idFns.length; i += 1) {
      try {
        if (typeof img[idFns[i]] === "function") {
          const v = img[idFns[i]]();
          if (v !== undefined && v !== null && Number(v) > 0 && HERO_ID_TO_NAME[String(v)]) return HERO_ID_TO_NAME[String(v)];
        }
      } catch{}
    }
    return "";
  }


  function readHeroFromRow(row) {
    try {
      const hidden = findChild(row, LCT_ROW_HERO_ID);
      const hiddenText = safeText(hidden);
      if (hiddenText) return normalizeHeroName(normName(hiddenText));
      // 顶栏玩家行 HeroName 标签({s:hero_name}):文本直接可读
      const heroLabel = findClass(row, TOPBAR_PLAYER_HERO_CLASS) || findChild(row, "HeroName");
      if (isValid(heroLabel)) {
        const heroText = safeText(heroLabel);
        if (heroText) {
          const mappedHero = normalizeHeroName(normName(heroText));
          if (mappedHero) return mappedHero;
        }
      }
      const candidates = identityPanelCandidates(row);
      const attrs = ["hero", "hero_name", "heroName", "heroname", "heroNameStr", "selected_hero", "selectedHero", "character", "character_name", "hero_image", "heroid", "hero_id", "heroId", "heroID", "HeroID", "m_nHeroID", "m_iHeroID", "m_HeroID", "selected_hero_id", "selectedHeroId"];
      for (const p of candidates) {
        if (!isValid(p)) continue;
        const v = panelAttrString(p, attrs);
        if (v) return normalizeHeroName(String(v));
        const pv = panelPropString(p, attrs);
        if (pv) return normalizeHeroName(String(pv));
        const dv = panelDialogString(p, ["hero_name", "heroName", "heroname", "hero", "character_name", "selected_hero", "hero_id", "heroid", "heroId", "heroID", "HeroID", "m_nHeroID", "selected_hero_id", "selectedHeroId"]);
        if (dv) return normalizeHeroName(String(dv));
        try { if (p.hero) return normalizeHeroName(String(p.hero)); } catch{}
        const img = findChild(p, "HeroImage");
        if (isValid(img)) {
          const iv = panelAttrString(img, attrs);
          if (iv) return normalizeHeroName(String(iv));
          const ipv = panelPropString(img, attrs);
          if (ipv) return normalizeHeroName(String(ipv));
          try { if (img.hero) return normalizeHeroName(String(img.hero)); } catch{}
        }
      }
      const heroImg = findChild(row, "HeroImage");
      if (isValid(heroImg)) {
        const imgHero = readHeroFromHeroImage(heroImg);
        if (imgHero) return imgHero;
      }
      for (let i = 0; i < candidates.length; i += 1) {
        if (isValid(candidates[i]) && String(candidates[i].paneltype || "") === "CitadelHeroImage") {
          const imgHero2 = readHeroFromHeroImage(candidates[i]);
          if (imgHero2) return imgHero2;
        }
      }
    } catch{}
    return "";
  }


  function readHeroIdFromRow(row) {
    try {
      const candidates = identityPanelCandidates(row);
      const attrs = ["heroid", "hero_id", "heroId", "heroID", "HeroID", "selectedHeroId", "selected_hero_id", "m_HeroID", "m_nHeroID", "m_iHeroID", "m_nSelectedHeroID", "nHeroID", "nHero"];
      for (const p of candidates) {
        if (!isValid(p)) continue;
        const v = panelAttrIntString(p, attrs);
        if (v) return String(v);
        const pv = panelPropIntString(p, attrs);
        if (pv) return String(pv);
        const dv = panelDialogString(p, ["hero_id", "heroid", "heroId", "heroID", "HeroID", "m_nHeroID", "selected_hero_id", "selectedHeroId"]);
        if (dv) return String(dv);
        const img = findChild(p, "HeroImage");
        if (isValid(img)) {
          const iv = panelAttrIntString(img, attrs);
          if (iv) return String(iv);
          const ipv = panelPropIntString(img, attrs);
          if (ipv) return String(ipv);
        }
      }
      const hero = readHeroFromRow(row);
      if (hero && HERO_NAME_TO_ID[hero]) return HERO_NAME_TO_ID[hero];
    } catch{}
    return "";
  }

  function readSteamIdFromRow(row) {
    try {
      // 1) showrank_barebones 同款:直接读引擎属性(最可靠,不依赖对话框变量或隐藏 Label 渲染)
      const rowAttr = panelAttrString(row, ["accountid", "steamid", "steam_id", "steamId"]);
      if (rowAttr && looksLikeSteamAccount(rowAttr)) return normalizeSteamValue(rowAttr);
      const rowAttrInt = panelAttrIntString(row, ["accountid", "account_id", "account", "steamid"]);
      if (rowAttrInt && looksLikeSteamAccount(rowAttrInt)) return normalizeSteamValue(rowAttrInt);
      // 2) 隐藏 Label {i:r:account_id}(32 位账号 ID,换算 64 位)
      const accLabel = findChild(row, LCT_ROW_ACCOUNT_ID);
      const accText = safeText(accLabel);
      if (accText && looksLikeSteamAccount(accText)) return normalizeSteamValue(accText);
      // 3) 差异发现出的账号标签 id/class 优先读(玩家列表行/资料卡同款)
      const fromDiscovered = readDiscoveredProfileAccount(row);
      if (fromDiscovered) return fromDiscovered;
      const fromAccountLabel = readAccountFromLabelIds(row, PROFILE_ACCOUNT_LABEL_IDS);
      if (fromAccountLabel) return fromAccountLabel;
      const attrs = ["steamid", "steam_id", "steamId", "m_iSteamID", "m_steamID", "steamID", "xuid", "playerid", "player_id", "data-player-id", "accountid", "account_id", "accountID", "m_accountID", "account", "owner", "playerId"];
      const candidates = identityPanelCandidates(row);
      for (const p of candidates) {
        if (!isValid(p)) continue;
        const v = panelAttrString(p, attrs);
        if (v) return String(v);
        const pv = panelPropString(p, attrs);
        if (pv) return String(pv);
        const dv = panelDialogString(p, ["steam_id", "steamid", "steamId", "m_iSteamID", "account_id", "accountid", "player_id", "playerid", "xuid", "owner", "playerId"]);
        if (dv) return String(dv);
        const img = findChild(p, "HeroImage");
        if (isValid(img)) {
          const iv = panelAttrString(img, attrs);
          if (iv) return String(iv);
          const ipv = panelPropString(img, attrs);
          if (ipv) return String(ipv);
        }
      }
    } catch{}
    return "";
  }

  function padZeros(s, len) {
    let out = String(s || "");
    while (out.length < len) out = "0" + out;
    return out;
  }

  function addDecimalStrings(a, b) {
    const maxLen = Math.max(String(a).length, String(b).length);
    const ra = padZeros(a, maxLen);
    const rb = padZeros(b, maxLen);
    let carry = 0;
    let out = "";
    for (let i = maxLen - 1; i >= 0; i -= 1) {
      const d = ra.charCodeAt(i) - 48 + rb.charCodeAt(i) - 48 + carry;
      out = String(d % 10) + out;
      carry = d >= 10 ? 1 : 0;
    }
    if (carry) out = "1" + out;
    return out;
  }

  // 32 位 Steam 账号 ID -> 64 位 SteamID(常见账号:universe=1,type=1,instance=1)
  function accountIdToSteamId(accountId) {
    const digits = String(accountId || "").replace(/\D/g, "");
    if (!digits) return "";
    return addDecimalStrings("76561197960265728", digits);
  }

  // 规范化昵称(用于与 Players API 对比)
  function normName(name) {
    return String(name || "").replace(/^\[[^\]]+\]\s*/, "").trim().toLowerCase();
  }

  // 把 Players.GetPlayerInfo 单条结果并入 info({ hero, heroId, steamid };多字段兼容)
  // 游戏内渲染的英雄名是本地化文案(如中文),统一转英文键,保证日志一致。
  function normalizeHeroName(hero) {
    const s = String(hero || "").trim();
    if (!s) return "";
    if (ZH_HERO_TO_EN[s]) return ZH_HERO_TO_EN[s];
    return s;
  }


  function isCallable(value) {
    return typeof value === "function";
  }

  function firstStringValue(obj, keys) {
    if (!obj) return "";
    for (let i = 0; i < keys.length; i += 1) {
      try {
        const v = obj[keys[i]];
        if (v !== undefined && v !== null && v !== "" && typeof v !== "object") return String(v);
      } catch{}
    }
    return "";
  }

  function firstPositiveValue(obj, keys) {
    if (!obj) return -1;
    for (let i = 0; i < keys.length; i += 1) {
      try {
        const v = obj[keys[i]];
        const n = Number(v);
        if (Number.isFinite(n) && n > 0) return n;
      } catch{}
    }
    return -1;
  }

  // 只接受像真实 Steam 账号的值:17 位 SteamID64 / 32 位账号ID / U:1: 格式;
  // 排除 0-11 这种玩家槽位号,避免把 player_id 误当 steamid。
  function looksLikeSteamAccount(raw) {
    const v = String(raw || "").trim();
    if (/^\[?U:1:(\d+)\]?$/.test(v)) return true;
    if (/^[0-9]{17}$/.test(v) && v >= "76561197960265728") return true;
    if (/^[0-9]{6,10}$/.test(v)) {
      const n = Number(v);
      return n >= 100000 && n <= 4294967295;
    }
    return false;
  }

  function normalizeSteamValue(raw) {
    const value = String(raw || "").replace(/^\s+|\s+$/g, "");
    if (!value || !/^[0-9]+$/.test(value)) {
      const steam3 = /^\[?U:1:([0-9]+)\]?$/.exec(value);
      if (steam3) return accountIdToSteamId(steam3[1]);
      return value;
    }
    if (value.length === 17 && value >= "76561197960265728") return value;
    if (value.length <= 10 && value <= "4294967295") return accountIdToSteamId(value);
    return value;
  }

  function gameLocalPlayerId() {
    try {
      if (typeof Game !== "undefined" && isCallable(Game.GetLocalPlayerID)) {
        const id = Number(Game.GetLocalPlayerID());
        if (Number.isFinite(id) && id >= 0) return id;
      }
    } catch{}
    try {
      if (typeof Players !== "undefined" && isCallable(Players.GetLocalPlayer)) {
        const id = Number(Players.GetLocalPlayer());
        if (Number.isFinite(id) && id >= 0) return id;
      }
    } catch{}
    return -1;
  }

  function gameLocalPlayerInfo() {
    try {
      if (typeof Game !== "undefined" && isCallable(Game.GetLocalPlayerInfo)) return Game.GetLocalPlayerInfo();
    } catch{}
    return null;
  }

  function getPlayerInfoById(id) {
    let pi = null;
    try {
      if (typeof Game !== "undefined" && isCallable(Game.GetPlayerInfo)) pi = Game.GetPlayerInfo(id);
    } catch{}
    if (!pi) {
      try {
        if (typeof Players !== "undefined" && isCallable(Players.GetPlayerInfo)) pi = Players.GetPlayerInfo(id);
      } catch{}
    }
    return pi;
  }

  function gameAllPlayerIds() {
    const ids = [];
    try {
      if (typeof Game !== "undefined" && isCallable(Game.GetAllPlayerIDs)) {
        const raw = Game.GetAllPlayerIDs();
        if (Array.isArray(raw)) return raw.slice();
        if (raw && typeof raw === "object") {
          if (typeof raw.length === "number") {
            for (let i = 0; i < raw.length; i += 1) ids.push(raw[i]);
            return ids;
          }
          const values = Object.keys(raw);
          for (let i = 0; i < values.length; i += 1) ids.push(raw[values[i]]);
          return ids;
        }
      }
    } catch{}
    for (let i = 0; i < PLAYER_INFO_SCAN_LIMIT; i += 1) ids.push(i);
    return ids;
  }

  function applyPlayerInfo(info, pi) {
    try {
      if (!info.hero) {
        const h = firstStringValue(pi, ["hero", "hero_name", "heroName", "hero_name_str", "selected_hero", "character", "character_name", "heroNameStr", "m_nHeroName", "player_hero", "hero_english"]);
        if (h) info.hero = h;
      }
      if (!info.heroId) {
        const hid = firstPositiveValue(pi, ["hero_id", "heroid", "heroId", "heroID", "HeroID", "selectedHeroId", "selected_hero_id", "m_nHeroID", "m_nSelectedHeroID", "player_hero_id"]);
        if (hid > 0) info.heroId = String(hid);
      }
      if (!info.steamid) {
        const st = firstStringValue(pi, ["steam_id", "steamid", "steamId", "m_iSteamID", "m_steamID", "steamID", "xuid", "playerId", "player_id", "steamid64", "steam_id64"]);
        if (st) {
          info.steamid = normalizeSteamValue(st);
        } else {
          const acc = firstStringValue(pi, ["account_id", "accountid", "accountID", "m_accountID", "account"]);
          if (acc) info.steamid = normalizeSteamValue(acc);
        }
      }
    } catch{}
  }

  function playerInfoName(pi) {
    if (!pi) return "";
    if (typeof pi === "string") return pi;
    return firstStringValue(pi, ["name", "m_name", "player_name", "playerName", "persona_name", "m_personaName", "personaName", "name_str", "player_name_steam", "nickname", "display_name", "account_name"]);
  }

  // Match a sender nickname to identity. Deadlock currently exposes Players only
  // on older/custom layouts, so prefer Game.* (the API docs list Game.GetPlayerInfo).
  function playerInfoForNick(nick) {
    const key = normName(nick);
    if (!key || key === UNKNOWN_NAME) return null;
    State.nickInfoCache = State.nickInfoCache || {};
    if (State.nickInfoCache[key]) return State.nickInfoCache[key];
    try {
      if (typeof Game === "undefined" && typeof Players === "undefined") return null;
      const info = { hero: "", heroId: "", steamid: "" };
      const localId = gameLocalPlayerId();
      if (localId >= 0) {
        const lp = getPlayerInfoById(localId) || gameLocalPlayerInfo();
        if (lp && normName(playerInfoName(lp)) === key) applyPlayerInfo(info, lp);
      }
      const ids = gameAllPlayerIds();
      const seen = new Set();
      if (localId >= 0) seen.add(localId);
      for (let i = 0; i < ids.length && !(info.hero && info.steamid); i += 1) {
        const id = Number(ids[i]);
        if (!Number.isFinite(id) || id < 0 || seen.has(id)) continue;
        seen.add(id);
        const pi = getPlayerInfoById(id);
        if (pi && normName(playerInfoName(pi)) === key) applyPlayerInfo(info, pi);
      }
      // Fallback for layouts that expose names and steam ids through Players only.
      if (!info.steamid) {
        try {
          if (typeof Players !== "undefined" && isCallable(Players.GetPlayerSteamID)) {
            for (let i = 0; i < PLAYER_INFO_SCAN_LIMIT; i += 1) {
              let pn = "";
              try { pn = Players.GetPlayerName ? Players.GetPlayerName(i) : ""; } catch{}
              if (normName(pn) === key) {
                info.steamid = String(Players.GetPlayerSteamID(i) || "");
                break;
              }
            }
          }
        } catch{}
      }
      if (info.hero || info.heroId || info.steamid) {
        State.nickInfoCache[key] = info;
        return info;
      }
    } catch{}
    return null;
  }

  function localPlayerName() {
    if (State.selfName) return State.selfName;
    try {
      const localId = gameLocalPlayerId();
      if (localId >= 0) {
        const lp = getPlayerInfoById(localId) || gameLocalPlayerInfo();
        const name = playerInfoName(lp);
        if (name) return name;
        try {
          if (typeof Players !== "undefined" && isCallable(Players.GetPlayerName)) {
            const n = Players.GetPlayerName(localId);
            if (n) return String(n);
          }
        } catch{}
      }
    } catch{}
    return "";
  }

function resolveSteamId(record) {
    syncSharedIdentity();
    if (record.steamid) return String(record.steamid);
    const nick = String(record.sender || "").trim();
    const key = normName(nick);
    if (key && key !== UNKNOWN_NAME) {
      const info = playerInfoForNick(nick);
      if (info && info.steamid) return info.steamid;
      if (State.accountByName && State.accountByName[key]) return State.accountByName[key];
    }
    const hero = normName(resolveHero(record));
    if (hero && State.accountByHero && State.accountByHero[hero]) return State.accountByHero[hero];
    return "";
  }

  // 用昵称匹配 Players API / TopBar 映射补英雄名(行内读不到时兜底;失败返回空串)
  function resolveHero(record) {
    syncSharedIdentity();
    const hero = normName(record.hero);
    if (hero) return normalizeHeroName(hero);
    const hid = String(record.heroId || "").trim();
    if (hid && HERO_ID_TO_NAME[hid]) return HERO_ID_TO_NAME[hid];
    const nick = String(record.sender || "").trim();
    const key = normName(nick);
    if (!key || key === UNKNOWN_NAME) return "";
    const info = playerInfoForNick(nick);
    if (info && info.hero) return info.hero;
    if (State.topbarHeroByName && State.topbarHeroByName[key]) return State.topbarHeroByName[key];
    if (State.heroByName && State.heroByName[key]) return State.heroByName[key];
    return "";
  }


  // 根据昵称补显示昵称:HUD 行先按英雄反查 TopBar,自己的消息用本地昵称。
  function resolveSender(record) {
    syncSharedIdentity();
    const sender = String(record.sender || "").trim();
    if (sender && sender !== UNKNOWN_NAME) return sender;
    const hero = normName(resolveHero(record));
    if (hero && State.topbarNameByHero && State.topbarNameByHero[hero]) return State.topbarNameByHero[hero];
    if (hero && State.nameByHero && State.nameByHero[hero]) return State.nameByHero[hero];
    if (record.isOwn) return localPlayerName() || UNKNOWN_NAME;
    return UNKNOWN_NAME;
  }

  // 用昵称匹配 Players API 补英雄数字 ID(失败返回空串)
  function resolveHeroId(record) {
    const hid = String(record.heroId || "").trim();
    if (hid) return hid;
    const hero = normName(resolveHero(record));
    if (hero && HERO_NAME_TO_ID[hero]) return HERO_NAME_TO_ID[hero];
    const nick = String(record.sender || "").trim();
    if (!nick || nick === UNKNOWN_NAME) return "";
    const info = playerInfoForNick(nick);
    return (info && info.heroId) ? info.heroId : "";
  }

  // 尽力获取当前比赛 ID(Deadlock Panorama 无统一文档,多候选探测;失败用时间戳)
  // 多候选探测当前比赛 ID(每次调用都执行;Deadlock Panorama API 版本差异大,
  // 常见命名/返回格式都试一遍。拿不到返回空串,由 getMatchId 兜底 session_)
  function readConvarString(name) {
    try {
      if (typeof Convars !== "undefined" && Convars.GetStr) {
        const v = Convars.GetStr(name, "");
        if (v) return String(v).trim();
      }
    } catch{}
    return "";
  }

  function probeMatchId() {
    let id = "";
    const clean = function (v) {
      const s = String(v || "").trim();
      return (s && !/^0+$/.test(s)) ? s : "";
    };
    // Convars 优先:Deadlock 连接日志会输出 match_id=<match number>,引擎通常同时
    // 暴露同名 convar;Panorama 全局对象在当前版本会抛 Code generation 错误。
    try {
      const convars = [
        "match_id", "matchid", "MatchID", "matchId",
        "citadel_match_id", "host_matchid", "server_matchid", "sv_matchid",
        "lobby_id", "citadel_lobby_id",
      ];
      for (const key of convars) {
        const v = readConvarString(key);
        id = clean(v);
        if (id) return id;
      }
    } catch{}
    try {
      if (typeof GameStateAPI !== "undefined") {
        // 常见无参 API 名(大小写变体;返回 string 或 { match_id|matchId|id })
        const fns = ["GetMatchID", "GetMatchId", "GetLiveMatchID", "GetLiveMatchId", "GetMatchInfo"];
        for (const fn of fns) {
          try {
            if (typeof GameStateAPI[fn] === "function") {
              const v = GameStateAPI[fn]();
              if (v && typeof v === "object") id = clean(v.match_id || v.matchId || v.matchid || v.id);
              else id = clean(v);
              if (id) return id;
            }
          } catch{}
        }
        // GetGameInfo / GetServerInfo:遍历键,取含 match/game_id/server 的字符串字段
        for (const fn of ["GetGameInfo", "GetServerInfo"]) {
          try {
            if (typeof GameStateAPI[fn] === "function") {
              const info = GameStateAPI[fn]();
              if (info && typeof info === "object") {
                id = clean(info.match_id || info.matchId || info.matchid);
                if (id) return id;
                try {
                  for (const k of Object.keys(info)) {
                    const v = info[k];
                    if (v && typeof v !== "object" && /match|game_id|server/i.test(k)) {
                      id = clean(v);
                      if (id) return id;
                    }
                  }
                } catch{}
              }
            }
          } catch{}
        }
      }
    } catch{}
    // Game / GameUI 命名空间(Deadlock 特有;与 Dota 的 GameStateAPI 并存)
    for (const ns of [typeof Game !== "undefined" ? Game : null, typeof GameUI !== "undefined" ? GameUI : null]) {
      if (!ns) continue;
      for (const fn of ["GetMatchID", "GetMatchId"]) {
        try {
          if (typeof ns[fn] === "function") {
            const v = ns[fn]();
            if (v && typeof v === "object") id = clean(v.match_id || v.matchId || v.matchid || v.id);
            else id = clean(v);
            if (id) return id;
          }
        } catch{}
      }
    }
    // GameInterfaceAPI 设置键(多候选)
    try {
      if (typeof GameInterfaceAPI !== "undefined" && GameInterfaceAPI.GetSettingString) {
        const keys = ["matchid", "match_id", "MatchID", "matchId", "citadel_match_id", "CitadelMatchID", "live_match_id"];
        for (const key of keys) {
          try {
            const v = GameInterfaceAPI.GetSettingString(key, "");
            if (v) {
              id = clean(v);
              if (id) return id;
            }
          } catch{}
        }
      }
    } catch{}
    return "";
  }

  // 一次性诊断:探测失败时把可用 API 方法名列到控制台,便于在未知游戏版本上定位正确的比赛 ID API
  let matchIdDiagLogged = false;
  function logMatchIdDiagnostics() {
    if (matchIdDiagLogged) return;
    matchIdDiagLogged = true;
    try {
      const names = [];
      const scan = function (ns, prefix) {
        if (!ns) return;
        try {
          for (const k of Object.keys(ns)) {
            if (typeof ns[k] === "function" && /match|game|server|map/i.test(k)) names.push(prefix + k);
          }
        } catch{}
      };
      scan(typeof GameStateAPI !== "undefined" ? GameStateAPI : null, "GameStateAPI.");
      scan(typeof GameInterfaceAPI !== "undefined" ? GameInterfaceAPI : null, "GameInterfaceAPI.");
      scan(typeof Game !== "undefined" ? Game : null, "Game.");
      scan(typeof GameUI !== "undefined" ? GameUI : null, "GameUI.");
      diagLog("matchId diagnostic: " + (names.length ? names.join(" | ") : "(no match-related API found)"));
    } catch{}
  }

  function getMatchId() {
    // 已缓存真实比赛 ID:直接返回(不进比赛时一直是 session_ 兜底)
    if (State.matchId && State.matchId.indexOf("session_") !== 0) return State.matchId;
    // 每次重新探测:大厅/组队阶段通常拿不到,进入比赛后一旦拿到真实 ID 就切换文件名
    const id = probeMatchId();
    if (id) {
      State.matchId = id;
      return id;
    }
    if (!State.matchId) {
      State.matchId = "session_" + String(Math.floor(nowMs() / 1000));
      logMatchIdDiagnostics();
    }
    return State.matchId;
  }

  function log(msg) {
    try {
      $.Msg(LOG_PREFIX + " " + msg);
    } catch{}
  }

  // 诊断日志:带 key 去重,同 key 5s 内只打一次(防 hot-path 刷屏)
  const _diagKeys = new Map(); // key -> lastMs
  const DIAG_THROTTLE_MS = 5000;
  function diagLog(key, msg) {
    // 兼容旧单参调用(key 为空则不节流):新提交只改写了部分调用点,单参漏改会输出 undefined
    if (msg === undefined) { msg = key; key = ""; }
    const now = nowMs();
    const prev = _diagKeys.get(key);
    if (key && prev && now - prev < DIAG_THROTTLE_MS) return;
    _diagKeys.set(key, now);
    // 只走 console.log:桥端 tail 会把它写进 bridge.log(格式与旧 /api/v1/diag 一致)。
    // 刻意不再走 BTIPC —— 位信道是 10 字节/轮,一条诊断要好几秒,会把单槽翻译队列堵死。
    try { $.Msg(LOG_PREFIX + " [diag] " + msg); } catch{}
  }
  // 仅执行一次的诊断日志(无节流)
  const _diagOnceKeys = new Set();
  function diagOnce(key, msg) {
    if (_diagOnceKeys.has(key)) return;
    _diagOnceKeys.add(key);
    try { $.Msg(LOG_PREFIX + " [diag] " + msg); } catch{}
  }

  // ================= 悬浮窗出站通道(console.log) =================
  // 2026/10/01 的 Deadlock 更新移除了 `$.AsyncWebRequest`(调用即抛错);HTML 面板对 http/data/file
  // 不加载(2026-10-24 更正:真因是证书链,受信任 https 可加载,本版未实现——见 docs/architecture.md §10)。
  // 游戏内发请求因此不可用;唯一活着的出向通道是 游戏 -> console.log:这里把每条最终落档的
  // 聊天(已去重、已解析 sender)打一行带标记的 JSON,本地桥增量 tail 该文件,
  // 翻译后推给游戏外的悬浮窗显示。
  // 注意:payload 用 JSON.stringify 保证单行(换行会被转义),桥端按标记切分后直接 JSON.parse。
  const OVERLAY_CHAT_MARKER = "[LCT-CHAT]";
  function emitOverlayChat(entry) {
    if (!entry) return;
    try {
      $.Msg(OVERLAY_CHAT_MARKER + JSON.stringify({
        o: entry.isOwn ? 1 : 0,
        n: String(entry.sender || "").slice(0, 64),
        c: String(entry.channel || "").slice(0, 32),
        h: String(entry.hero || "").slice(0, 32),
        k: String(entry.kind || "chat").slice(0, 16),
        t: String(entry.text || "").slice(0, 400),
      }));
    } catch{}
  }

  // djb2 哈希:用于生成稳定的译文 Label id(滚动回收后重建用)
  function hashString(str) {
    let h = 5381;
    const s = String(str || "");
    for (let i = 0; i < s.length; i += 1) {
      h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
    }
    return h.toString(36);
  }

  // ================= 配置(游戏侧 UI 偏好) =================

  const UI_DEFAULTS = {
    enabled: true,
    provider: "bing", // 默认公共免费服务商;microsoft 需填 Azure Key
    displayMode: "bilingual", // bilingual | translation_only
    outgoing: "off", // off | translation | bilingual
    outgoingTarget: "en",
    targetLanguage: "zh-Hans",
    force: false,
    timeoutMs: 15000,
    chatLog: true, // 聊天日志开关(按比赛 ID 存本地)
    translateOwn: true, // 自己的发言也翻译(默认开)
    hudLinger: true, // 顶栏气泡驻留:译文在途/刚送达时不让官方气泡消失
    hudLingerSeconds: 8, // 译文送达后驻留时长(秒);0 = 送达后不驻留,只在途保活
  };

  const UI_CONVAR = "lct_ui";

  function loadUiConfig() {
    const cfg = Object.assign({}, UI_DEFAULTS);
    let raw = "";
    try {
      if (typeof Convars !== "undefined" && Convars.GetStr) raw = Convars.GetStr(UI_CONVAR, "");
    } catch{}
    if (!raw) {
      try {
        raw = $.GetContextPanel().GetAttributeString(UI_CONVAR, "");
      } catch{}
    }
    if (raw) {
      try {
        Object.assign(cfg, JSON.parse(raw));
      } catch{}
    }
    return cfg;
  }

  function saveUiConfig() {
    try {
      const json = JSON.stringify(State.cfg);
      $.GetContextPanel().SetAttributeString(UI_CONVAR, json);
    } catch{}
    try {
      if (typeof Convars !== "undefined") {
        if (Convars.RegisterConVar) Convars.RegisterConVar(UI_CONVAR, "{}", 0, "LinguaChat UI settings");
        if (Convars.SetValue) Convars.SetValue(UI_CONVAR, json);
      }
    } catch{}
  }

  // 消息行 steamid 兜底:行面板读不到时用资料卡采集的昵称 -> steamid 映射
  function steamIdByName(sender) {
    if (!sender || sender === UNKNOWN_NAME) return "";
    const key = normName(sender);
    if (key && State.accountByName && State.accountByName[key]) return State.accountByName[key];
    return "";
  }

  // 聊天行 hero 兜底:行面板读不到时用顶栏/资料卡映射(昵称 -> 英雄)
  function fallbackHeroForSender(sender) {
    if (!sender || sender === UNKNOWN_NAME) return "";
    const key = normName(sender);
    if (key) {
      if (State.topbarHeroByName && State.topbarHeroByName[key]) return State.topbarHeroByName[key];
      if (State.heroByName && State.heroByName[key]) return State.heroByName[key];
    }
    return "";
  }

  // ================= 消息读取与过滤 =================

  function readMessageRow(row) {
    // 大厅聊天行(hudchat:ChatLineContainer 直挂 ChatLinesPanel,无 MessageSource/MessageContents)
    if (hasClass(row, LOBBY_ROW_CLASS)) {
      const lineLabel = findClass(row, LOBBY_LINE_CLASS);
      const text = safeText(lineLabel) || collectText(row);
      if (!text) return null;
      const sender = safeText(findClass(row, LOBBY_PERSONA_CLASS)) || UNKNOWN_NAME;
      const prefix = safeText(findClass(row, LOBBY_PREFIX_CLASS));
      const isOwn = hasClass(row, "IsSelf") || !!findChild(row, LOCAL_CLIENT_ID);
      return {
        sender: sender,
        channel: prefix || "lobby",
        text: text,
        isOwn: isOwn,
        hero: readHeroFromRow(row) || fallbackHeroForSender(sender),
        heroId: readHeroIdFromRow(row),
        steamid: readSteamIdFromRow(row) || steamIdByName(sender),
        lobby: true,
        quick: false,
      };
    }
    // HUD 顶栏行:无 MessageSource,文本在 MessageText(气泡内),sender 未知
    const isHudRow = hasClass(row, "ChatMessage") && !!findClass(row, HUD_BUBBLE_CLASS);
    if (isHudRow) {
      const textLabel = findChild(row, HUD_TEXT_ID);
      const text = safeText(textLabel) || collectText(row);
      if (!text) return null;
      const isOwn = hasClass(row, "IsSelf") || !!findChild(row, LOCAL_CLIENT_ID);
      if (!State.hudRowDiagLogged) {
        State.hudRowDiagLogged = true;
        try {
          let rowClasses = "";
          try { if (typeof row.GetPanelClassList === "function") rowClasses = String(row.GetPanelClassList().join(",")); } catch{}
          diagLog("hud row diag: senderName=" + safeText(findClass(row, SENDER_NAME_CLASS)) + " bubble=" + (!!findClass(row, HUD_BUBBLE_CLASS)) + " heroBadge=" + (!!findChild(row, "HeroBadge")) + " heroImage=" + (!!findChild(row, "HeroImage")) + " classes=" + rowClasses + " ping=" + hasClass(row, "Ping") + " pingText=" + safeText(findChild(row, "PingLabel")));
        } catch{}
      }
      // 新版气泡行若带 SenderName 直接读;否则保持 <unknown> 走 recentRows 回填
      const inlineSender = safeText(findClass(row, SENDER_NAME_CLASS)) || "";
      const sender = inlineSender || UNKNOWN_NAME;
      // Ping/快捷行判定只用「行类名 + PingLabel 确实有文字」,不用 findChild 结构存在性:
      // 新版顶栏气泡每行都挂着 HeroBadge/HeroImage 等结构性子节点,findChild 必命中 → v2.2.0
      // 的 `quick: findChild("TargetHeroImage")` 把顶栏所有普通聊天都误判成快捷发言跳过,
      // 导致气泡不再出译文(2026-11-02 用户实机报告,聊天框仍秒翻译而顶栏没有)。
      const hudPingLabel = findChild(row, "PingLabel");
      const hudQuick = !!(hasClass(row, "Ping") || hasClass(row, "PingRepeatable") || hasClass(row, "PingRepeated") || (hudPingLabel && safeText(hudPingLabel)));
      return { sender: sender, channel: "hud", text: text, isOwn: isOwn, hero: readHeroFromRow(row) || fallbackHeroForSender(sender), heroId: readHeroIdFromRow(row), steamid: readSteamIdFromRow(row) || steamIdByName(sender), hud: true, quick: hudQuick };
    }
    const source = findChild(row, MESSAGE_SOURCE_ID);
    const contents = findChild(row, MESSAGE_CONTENTS_ID);
    const sender =
      safeText(findClass(source, SENDER_NAME_CLASS)) ||
      safeText(findClass(row, SENDER_NAME_CLASS)) ||
      UNKNOWN_NAME;
    const channel =
      safeText(findClass(source, CHANNEL_NAME_CLASS)) ||
      safeText(findClass(row, CHANNEL_NAME_CLASS));
    const text = collectText(contents);
    if (!text) return null;
    const isOwn = hasClass(row, "IsSelf") || !!findChild(row, LOCAL_CLIENT_ID);
    const bottomPingLabel = findChild(row, "PingLabel");
    const bottomQuick = !!(hasClass(row, "Ping") || hasClass(row, "PingRepeatable") || hasClass(row, "PingRepeated") || (bottomPingLabel && safeText(bottomPingLabel)) || (contents && hasClass(contents, "Ping")));
    return {
      sender: sender,
      channel: channel,
      text: text,
      isOwn: isOwn,
      hero: readHeroFromRow(row) || fallbackHeroForSender(sender),
      heroId: readHeroIdFromRow(row),
      steamid: readSteamIdFromRow(row) || steamIdByName(sender),
      quick: bottomQuick,
    };
  }

  function makeSignature(record) {
    return [record.channel || "", record.sender || "", record.text || ""].join("\x00");
  }

  // 译文只取决于原文 + 目标语言,与发送者/频道无关。HUD 顶栏和左下聊天常是同一句的
  // 两份 DOM 副本;按这个 key 去重可避免同一条消息占用两次 BTIPC 单槽。
  function translationTextKey(text) {
    return targetLanguage() + "\x00" + String(text || "").trim();
  }

  function trimTextCache() {
    while (State.textCache.size > CACHE_LIMIT) {
      const firstKey = State.textCache.keys().next().value;
      if (firstKey === undefined) break;
      State.textCache.delete(firstKey);
    }
  }

  function addPendingTextAlias(key, row, sig, record) {
    try { if (isValid(row)) row.__lctPendingAt = nowMs(); } catch{} // linger:该行的译文开始等待
    const pending = State.pendingText.get(key);
    if (!pending) return false;
    for (let i = 0; i < pending.length; i += 1) {
      if (pending[i].row === row && pending[i].sig === sig) return true;
    }
    pending.push({ row: row, sig: sig, record: record });
    return true;
  }

  function isTargetLanguageText(text) {
    const t = String(State.cfg.targetLanguage || "zh-Hans").toLowerCase();
    if (t.indexOf("zh") === 0) return CJK_RE.test(text);
    return false;
  }

  // 主语言子标签是否相同(如 zh-Hans 与 zh-CN 视为同语言)
  function sameLanguage(a, b) {
    const pa = String(a || "").toLowerCase().split("-")[0];
    const pb = String(b || "").toLowerCase().split("-")[0];
    return !!pa && pa === pb;
  }

  // 是否含有"字母"(不限拉丁字母)。
  // 不能用 /^[\d\s\W_]+$/ 判"纯数字/符号":JS 的 \W 把西里尔、希腊、假名等非 ASCII
  // 字母全算成符号,俄语 "нет" 会被误判成纯符号而跳过翻译。这里按码位显式列出主要
  // 文字系统的字母区段(拉丁/希腊/西里尔/希伯来/阿拉伯/天城文/泰文/日文/中文/韩文)。
  function hasLetterChar(text) {
    const s = String(text || "");
    for (let i = 0; i < s.length; i += 1) {
      const c = s.charCodeAt(i);
      if ((c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a)) return true; // 拉丁
      if (c < 0x80) continue;
      if (c >= 0xc0 && c <= 0x24f && c !== 0xd7 && c !== 0xf7) return true; // 拉丁扩展(带重音等)
      if (c >= 0x370 && c <= 0x52f) return true; // 希腊 + 西里尔
      if (c >= 0x590 && c <= 0x6ff) return true; // 希伯来 + 阿拉伯
      if (c >= 0x900 && c <= 0x97f) return true; // 天城文
      if (c >= 0xe00 && c <= 0xe7f) return true; // 泰文
      if (c >= 0x3040 && c <= 0x30ff) return true; // 日文假名
      if ((c >= 0x3400 && c <= 0x4dbf) || (c >= 0x4e00 && c <= 0x9fff)) return true; // 中文
      if ((c >= 0x1100 && c <= 0x11ff) || (c >= 0xac00 && c <= 0xd7af)) return true; // 韩文
    }
    return false;
  }

  function shouldSkip(record) {
    const text = record.text;
    if (!text || text.length < 2) return true;
    if (text.charAt(0) === "/") return true; // 指令消息
    if (record.quick) return true; // 快捷发言/地图标记:引擎已按各客户端语言本地化,再翻一遍没有意义
    if (!hasLetterChar(text)) return true; // 纯数字/符号/表情
    if (record.isOwn && State.cfg.translateOwn === false) return true; // 可配置:默认翻译自己的消息
    if (!State.cfg.force && isTargetLanguageText(text)) return true; // 已为目标语言
    return false;
  }

  // ================= 译文注入 =================

  function isHudRow(row) {
    return hasClass(row, "ChatMessage") && !!findClass(row, HUD_BUBBLE_CLASS);
  }

  function isLobbyRow(row) {
    return hasClass(row, LOBBY_ROW_CLASS);
  }

  // 大厅行(flow-children:right 气泡)无法直接追加"下方"译文:
  // 首次遇到时把行内容包进 LCTLobbyWrap(横向),行自身改纵向流,译文挂在 wrap 下方。
  // 若运行时无 SetParent(极少见),放弃重构,译文内联显示(仍可见)。
  function ensureLobbyLayout(row) {
    if (row.__lctLobbyWrapped) {
      // 行可能被游戏回收复用:wrap 若已被清掉,需要重建
      if (findClass(row, "LCTLobbyWrap")) return true;
      row.__lctLobbyWrapped = false;
    }
    if (findClass(row, "LCTLobbyWrap")) {
      row.__lctLobbyWrapped = true;
      return true;
    }
    try {
      const wrap = $.CreatePanel("Panel", row, "LCTLobbyWrap" + nowMs());
      wrap.AddClass("LCTLobbyWrap");
      let guard = 0;
      while (childCount(row) > 1 && guard < 24) {
        const child = childAt(row, 0);
        if (!isValid(child) || child === wrap) break;
        if (typeof child.SetParent !== "function") break;
        try {
          child.SetParent(wrap);
        } catch{
          break;
        }
        guard += 1;
      }
      if (childCount(row) > 1) {
        // 移动失败:回滚,保持原行布局
        try { wrap.DeleteAsync(0); } catch{}
        return false;
      }
      try {
        row.style.flowChildren = "down";
      } catch{}
      row.__lctLobbyWrapped = true;
      return true;
    } catch{
      return false;
    }
  }

  // 大厅行译文挂载点:行本身(wrap 之后作为第二个子面板,纵向显示)
  function lobbyLabelHost(row) {
    ensureLobbyLayout(row);
    return row;
  }

  function transLabelId(sig) {
    return "LCTTrans" + hashString(sig);
  }

  function getTransLabel(row, sig) {
    // 深遍历找译文标签(HUD 行挂在 MessageContents 下,普通行挂在 MessageBody 下,统一从行根找)
    return findChild(row, transLabelId(sig));
  }

  // HUD 行译文挂载点:MessageContents(ChatBubble 正下方)。
  // 理由:游戏 CSS 确认 MessageContents 是 flow-children:down,译文位置确定在气泡下方;
  // 直接挂 ChatBubble 会进横向流(气泡+头像+译文并排),译文被挤到气泡右侧外部看不清。
  function hudLabelHost(row) {
    const contents = findChild(row, MESSAGE_CONTENTS_ID);
    if (contents) return contents;
    return findClass(row, HUD_BUBBLE_CLASS) || row;
  }

  function applyTransLabelStyle(label, isError) {
    try {
      const st = label.style || {};
      if (isError) {
        st.color = "#ff9b94";
        st.backgroundColor = "rgba(40, 10, 12, 0.85)";
        st.border = "1px solid rgba(255, 120, 110, 0.4)";
      } else {
        st.color = "#8fd8ff";
        st.backgroundColor = "rgba(8, 12, 20, 0.85)";
        st.border = "1px solid rgba(143, 216, 255, 0.35)";
      }
      st.borderRadius = "4px";
      st.padding = "2px 7px";
      st.fontSize = "13px";
      st.marginTop = "3px";
      st.marginLeft = "58px";
      st.maxWidth = "290px";
      st.fontStyle = "italic";
      st.textShadow = "0px 1px 2px rgba(0, 0, 0, 0.9)";
      st.whiteSpace = "normal";
    } catch{}
  }

function injectTranslation(row, sig, text) {
if (!isValid(row)) return;
const hud = isHudRow(row);
if (hud) { try { row.__lctTransAt = nowMs(); } catch{} } // linger:驻留窗口起点(注入时刻)
const lobby = isLobbyRow(row);
    // HUD 行:译文 label 挂到 MessageContents(ChatBubble 正下方);大厅行:行内容下方;普通行:MessageBody 下
    const body = hud ? hudLabelHost(row) : (lobby ? lobbyLabelHost(row) : (findClass(row, MESSAGE_BODY_CLASS) || row));
    let label = getTransLabel(row, sig);
    if (!isValid(label)) {
      try {
        label = $.CreatePanel("Label", body, transLabelId(sig));
        label.AddClass(hud ? TRANS_LABEL_HUD_CLASS : (lobby ? TRANS_LABEL_LOBBY_CLASS : TRANS_LABEL_CLASS));
      } catch{
        return;
      }
    } else {
      try {
        label.RemoveClass(TRANS_ERROR_CLASS);
      } catch{}
    }
    try {
      label.text = String(text);
    } catch{}
    applyTransLabelStyle(label, false);
    // 保证 HUD 译文永远排在 ChatBubble 之后,而不是受子节点创建/复用时序影响。
    if (hud) {
      const bubble = findClass(row, HUD_BUBBLE_CLASS);
      if (isValid(bubble) && typeof label.MoveChildAfter === "function") {
        try { label.MoveChildAfter(bubble); } catch{}
      }
    }
    // 只显示译文模式:隐藏原文(快捷对话/Ping 行保留气泡,避免消息"消失")
    // HUD 顶栏行/大厅行不折叠:气泡本身短暂显示,折叠会连译文一起隐藏
    if (!hud && !lobby && State.cfg.displayMode === "translation_only") {
      const contents = findChild(row, MESSAGE_CONTENTS_ID);
      if (contents) {
        let isPing = false;
        try {
          isPing = hasClass(contents, "Ping") || !!findChild(contents, "PingLabel");
        } catch{}
        if (!isPing) {
          try {
            contents.style.visibility = "collapse";
          } catch{}
        }
      }
    }
  }

  // 游戏内错误提示只给人看一句话:技术细节(端点名/HTTP 状态/原始报错)留给
  // logs/bridge.log 与网页设置页。以前直接把整串 "openai 全部端点失败: deepseek:
  // API Key 无效(401): Authentication Fails ..." 塞进顶栏气泡下方的半透明红框,
  // 又长又压在角色身上,用户反馈很难看(2026-12-11)。
  function friendlyTransError(message) {
    const m = String(message || "");
    if (/\(401\)|API Key 无效|auth header/i.test(m)) return { kind: "auth", text: "翻译 Key 失效,请在设置里换一个" };
    if (/\(403\)|无权限|quota/i.test(m)) return { kind: "auth", text: "翻译 Key 被拒/欠费,请在设置里换一个" };
    if (/\(429\)|频繁|rate limit/i.test(m)) return { kind: "rate", text: "翻译服务太忙,稍后再试" };
    if (/\(408\)|超时|timeout|ETIMEDOUT|ECONNRESET|ENOTFOUND|EAI_AGAIN|连不上/i.test(m)) return { kind: "net", text: "连不上翻译服务,检查网络/代理" };
    if (/\(400\)|Model Not Exist|模型名/i.test(m)) return { kind: "model", text: "翻译模型名不对,请在设置里换模型" };
    if (/没填 Key|未配 Key|noUsableKey|no_key/i.test(m)) return { kind: "nokey", text: "翻译端点没配 Key,请在设置里添加" };
    return { kind: "other", text: "翻译服务暂时不可用" };
  }

  // 同类错误 30s 内只提示一次:否则每条聊天都挂一个红框,整块面板糊满
  const TRANS_ERROR_NOTICE_GAP_MS = 30000;
  const transErrorNoticeAt = {};

  function injectError(row, sig, message) {
    if (!isValid(row)) return;
    const f = friendlyTransError(message);
    log("translate error [" + f.kind + "]: " + String(message || "").slice(0, 160));
    const nowE = nowMs();
    if (nowE - (transErrorNoticeAt[f.kind] || 0) < TRANS_ERROR_NOTICE_GAP_MS) return;
    transErrorNoticeAt[f.kind] = nowE;
    const hud = isHudRow(row);
    const lobby = isLobbyRow(row);
    const body = hud ? hudLabelHost(row) : (lobby ? lobbyLabelHost(row) : (findClass(row, MESSAGE_BODY_CLASS) || row));
    let label = getTransLabel(row, sig);
    if (!isValid(label)) {
      try {
        label = $.CreatePanel("Label", body, transLabelId(sig));
        label.AddClass(hud ? TRANS_LABEL_HUD_CLASS : (lobby ? TRANS_LABEL_LOBBY_CLASS : TRANS_LABEL_CLASS));
      } catch{
        return;
      }
    }
    try {
      label.AddClass(TRANS_ERROR_CLASS);
      label.text = "⚠ " + f.text;
      applyTransLabelStyle(label, true);
    } catch{}
  }

  // 滚动回收重建:已翻译过的行重新出现时,从缓存恢复译文
  function restoreFromCache(row, sig) {
    const cached = State.cache.get(sig);
    if (!cached) return false;
    if (getTransLabel(row, sig)) return true;
    injectTranslation(row, sig, cached.translation);
    return true;
  }

  // ================= 翻译队列与桥接 =================

  function targetLanguage() {
    // 游戏内设置面板已移除,目标语言只从配置(桥 config.json / 本地存档)读取。
    const lang = State.cfg.targetLanguage || "zh-Hans";
    return lang === "custom" ? "zh-Hans" : lang;
  }

  // 发送目标语言
  function resolveOutgoingTarget() {
    const lang = State.cfg.outgoingTarget || "en";
    return lang === "custom" ? "en" : lang;
  }

  function enqueue(row, sig, record) {
    const textKey = translationTextKey(record.text);
    if (addPendingTextAlias(textKey, row, sig, record)) return;
    try { row.__lctPendingAt = nowMs(); } catch{}
    State.pendingText.set(textKey, [{ row: row, sig: sig, record: record }]);
    State.queue.push({
      kind: "chat", row: row, sig: sig, record: record, attempts: 0,
      textKey: textKey, test: !!row.__lctTestForce,
    });
    pumpQueue();
  }

  function enqueueOutgoing(text, done, target) {
    // 超时兜底:翻译超过 OUTGOING_TIMEOUT_MS 未返回,按原文发送,避免用户等待/重复按键。
    // 计时放在 dispatchJob(任务真正开始处理时),排队等待不计入——
    // 否则连续快速发 3 条时,第 3 条还在排队就已超时,直接发原文。
    // (done 只允许触发一次:正常返回或超时,谁先到谁生效)
    let settled = false;
    const once = function (translated, detected) {
      if (settled) return;
      settled = true;
      done(translated, detected);
    };
    // 出站优先:插队到前面,不让用户的发送等在大量入站翻译后面
    // target 非空 = 本条消息的语言覆盖(//sd 俄语 / //ru),否则按设置页的出站目标语言
    State.queue.unshift({ kind: "outgoing", row: null, sig: null, record: { text: text }, target: target || null, attempts: 0, done: once, enqueuedAt: nowMs() });
    pumpQueue();
  }

  function enqueueBridge(op, data, done) {
    State.queue.push({ kind: "bridge", op: op, data: data, row: null, sig: null, attempts: 0, done: done, enqueuedAt: nowMs() });
    pumpQueue();
  }

  // bridge 任务的最长让位时间:连续聊天时不能让配置/身份上报永远排不上队
  const BRIDGE_STARVE_MS = 10000;

  function btipcChannelBusy() {
    try { return typeof BTIPC !== "undefined" && BTIPC.busy(); } catch{ return false; }
  }

  function pumpQueue() {
    while (State.queue.length > 0 && State.activeRequests < MAX_ACTIVE_REQUESTS) {
      // BTIPC 是物理单槽。即使 activeRequests 因某次回调异常暂时失真,也不能让
      // 新任务撞上在途 transfer 后被 busy 快速失败。
      if (btipcChannelBusy()) break;
      let readyIndex = -1;
      // bridge(config / 身份 / health)让位给 chat 与 outgoing:BTIPC 一次传输要好几秒,
      // 若让 bridge 先占住单槽,用户消息会明显卡顿甚至排队超时按原文发。
      let bridgeIndex = -1;
      for (let i = 0; i < State.queue.length; i += 1) {
        const job = State.queue[i];
        if (job.retryAt && nowMs() < job.retryAt) continue;
        if (job.kind === "bridge") {
          if (bridgeIndex === -1) bridgeIndex = i;
          // 让位太久(连续聊天)则放行,避免饿死
          if (nowMs() - (job.enqueuedAt || 0) > BRIDGE_STARVE_MS) { readyIndex = i; break; }
          continue;
        }
        readyIndex = i;
        break;
      }
      if (readyIndex === -1) readyIndex = bridgeIndex;
      if (readyIndex === -1) break;
      const job = State.queue.splice(readyIndex, 1)[0];
      State.activeRequests += 1;
      dispatchJob(job);
    }
  }

  function buildBridgeUrl(job, origin) {
    const id = "r" + (++State.requestSeq).toString(36);
    job.id = id;
    const base = origin || ("http://" + BRIDGE_HOST + ":" + BRIDGE_PORT);
    if (job.kind === "bridge") {
      return (
        base +
        "/bridge?id=" + id +
        "&op=" + job.op +
        "&d=" + job.data
      );
    }
    const text = encodeURIComponent(job.record.text);
    const source = encodeURIComponent("auto");
    const target = encodeURIComponent(job.target || (job.kind === "outgoing" ? resolveOutgoingTarget() : targetLanguage()));
    const tm = job.kind === "outgoing" ? outgoingTimeoutMs() : (State.cfg.timeoutMs || 15000);
    return (
      base +
      "/bridge?id=" + id +
      "&op=translate&text=" + text +
      "&source=" + source +
      "&target=" + target +
      "&timeoutMs=" + tm
    );
  }

  // HTML 桥面板:必须在 chat.xml 里用 <HTML id="LCTBridgePanel"> 声明,
  // 这里只做查找;运行时 $.CreatePanel("HTML",...) 不会得到可用的 HTML 面板。
  // 2026/10/01 Deadlock 更新后这条通道在本版不可用,实测结论:
  //   - 面板确实会被渲染(对局中实测布局 3x3,不再是 0x0),但 SetURL 到 http/data/file
  //     都不加载:panel.title 永远 undefined;⚠ 2026-10-24 更正:真因是证书链拒绝
  //     (error:-202 = ERR_CERT_AUTHORITY_INVALID),受信任的本机自签 https 可加载
  //     (上游 BabelTower 2026-10-15 实车,下行 <1s;本版未实现,见 architecture.md §10);
  //   - 桥端 logs/bridge.log 里面板导航请求 /bridge 的历史计数为 0;
  //   - 同版本 $.AsyncWebRequest 调用即抛 "AsyncWebRequest has been removed."
  // 本版因此直接禁用 http 面板通道(让"发消息"不再空等超时);
  // https 面板通道是另一条独立通道(见下),两者共用同一个 <HTML id="LCTBridgePanel">。
  const PANEL_CHANNEL_ENABLED = false;

  // ---- https 面板通道(2026-10-24) ----
  // 原理(参考上游 BabelTower docs/btipc-https-v1.md,本仓库独立实现):
  //   隐藏 HTML 面板加载 https://localhost:<port>/bridge?id=..&op=..
  //   → 页面同源 fetch /api/v1/* 拿到整条结果 → 一次写进 document.title
  //   → 游戏侧轮询 title(0.1s)读回。下行 = 一个 RTT + 翻译耗时,替代位信道的
  //     N 帧 × 600ms。
  // 前提:本机自签证书被信任(scripts/gen_bridge_cert.ps1 -Trust + 完全重启 Steam),
  //       桥端 core/bridge_https.js 在 8792 做 TLS 终结。任一不满足 → 探针判死 → BTIPC。
  // 开关:HTTPS_PANEL_ENABLED=false 可一键全量退回 BTIPC(现场排障用)。
  const HTTPS_PANEL_ENABLED = true;
  const HTTPS_PANEL_SCHEME = "https://localhost:";
  const HTTPS_PROBE_TIMEOUT_MS = 3000; // 首次导航 + 页面加载 + fetch 的判活窗口
  const HTTPS_PROBE_DELAY_MS = 1200; // 等 boot 的扫描循环先跑起来
  const HTTPS_HARD_DEAD_STREAK = 3; // 连续硬失败多少次后本会话放弃 https


  function ensurePanel() {
    // 两种面板通道共用同一个声明式 HTML 面板:http(已死)或 https(受信任证书)。
    if (!PANEL_CHANNEL_ENABLED && !HTTPS_PANEL_ENABLED) return null;
    if (isValid(State.panel) && typeof State.panel.SetURL === "function") return State.panel;
    const root = getRoot();
    if (!root) return null;
    State.panel = findChild(root, BRIDGE_PANEL_ID);
    if (isValid(State.panel)) {
      try { State.panelParent = State.panel.GetParent ? State.panel.GetParent() : null; } catch{}
      if (!State.panelLogged) {
        State.panelLogged = true;
        log("bridge panel found; SetURL=" + (typeof State.panel.SetURL === "function" ? "yes" : "NO"));
      }
      if (typeof State.panel.SetURL !== "function") return null;
      return State.panel;
    }
    if (!State.panelLogged) {
      State.panelLogged = true;
      log("bridge panel NOT found (id=" + BRIDGE_PANEL_ID + "); check chat.xml");
    }
    return null;
  }

  // ---- https 面板通道(参考上游 BabelTower docs/btipc-https-v1.md 的语义,独立实现) ----
  function httpsOrigin() {
    return HTTPS_PANEL_SCHEME + (Number(State.httpsPort) || 8792);
  }

  // 探针:导航一次 ?op=health,拿到 ok 才把本会话切到 https。
  // 必须"探一次定生死":证书没被信任时每条请求都先撞一次超时,比 BTIPC 还慢。
  function probeHttpsPanel() {
    if (!HTTPS_PANEL_ENABLED) return;
    if (!State.httpsCapable) { log("https panel: bridge says not ready, stay on BTIPC"); return; }
    if (State.httpsProbeDone) return;
    State.httpsProbeDone = true;
    const panel = ensurePanel();
    if (!panel) { State.httpsProbeDone = false; return; } // 面板还没挂上:留给下一次
    const id = "p" + (++State.requestSeq).toString(36);
    const url = httpsOrigin() + "/bridge?id=" + id + "&op=health";
    setPending(id, function (payload) {
      if (payload && payload.ok) {
        State.httpsPanelOk = true;
        State.httpsHardFails = 0;
        markBridgeUp();
        if (payload.provider) State.bridgeProvider = payload.provider;
        if (payload.version) State.bridgeVersion = payload.version;
        log("https panel: ALIVE (" + httpsOrigin() + ") — one RTT downlink");
      } else {
        State.httpsPanelOk = false;
        log("https panel: not usable (" + ((payload && payload.error) || "unknown") +
          ") — stay on BTIPC; run scripts/gen_bridge_cert.ps1 -Trust then FULLY restart Steam");
      }
      refreshBridgeStatus();
    }, HTTPS_PROBE_TIMEOUT_MS, { probe: true });
    try { panel.SetURL(url); } catch (e) {
      log("https panel: probe SetURL failed: " + ((e && e.message) || String(e)));
    }
  }

  function scheduleHttpsProbe() {
    if (!HTTPS_PANEL_ENABLED || State.httpsProbeDone || !State.httpsCapable) return;
    try { $.Schedule(HTTPS_PROBE_DELAY_MS / 1000, probeHttpsPanel); } catch{}
  }

  // 硬失败 = 请求从未到达桥(页面没加载 / 面板不可用) → 交回 BTIPC 重做,不消耗 attempts;
  // 软失败 = 页面活了但慢 → 按既有语义结算(出站发原文),不再拖 3~27s。
  // bad_bridge_payload 也按硬失败处理:document.title 有长度上限,超长译文会被截断,
  // 交回 BTIPC 至少能把整条送回来(慢一点,但不丢)。
  function isHttpsHardFail(err) {
    const s = String(err || "");
    return s === "bridge_nav_failed" || s === "bridge_offline" || s === "bridge_load_failed" ||
      s === "bridge_panel_unavailable" || s === "superseded" || s === "panel_reset" ||
      s === "bad_bridge_payload";
  }

  function demoteHttps(job, reason) {
    if (job._httpsDemoted) return;
    job._httpsDemoted = true;
    // 交接前必须撤掉出站超时句柄:否则它稍后触发会二次 done/finishJob,击穿单槽
    if (job._timeout) { try { clearTimeout(job._timeout); } catch{} job._timeout = null; }
    if (job._timedOut) return;
    log("https panel -> BTIPC demote (" + reason + ")");
    dispatchViaBtipc(job);
  }

  function dispatchViaHttpsPanel(job) {
    const panel = ensurePanel();
    if (!panel) { demoteHttps(job, "bridge_panel_unavailable"); return; }
    const url = buildBridgeUrl(job, httpsOrigin());
    const tm = job.kind === "outgoing" ? outgoingTimeoutMs() : (State.cfg.timeoutMs || 15000);
    let settled = false;
    const onResult = function (payload) {
      if (settled) return;
      settled = true;
      const err = payload && !payload.ok ? String(payload.error || "") : "";
      if (isHttpsHardFail(err)) {
        State.httpsHardFails += 1;
        log("https panel: hard fail #" + State.httpsHardFails + "/" + HTTPS_HARD_DEAD_STREAK + " (" + err + ")");
        if (State.httpsPanelOk && State.httpsHardFails >= HTTPS_HARD_DEAD_STREAK) {
          State.httpsPanelOk = false;
          log("https panel: dead (" + HTTPS_HARD_DEAD_STREAK + " consecutive hard fails) — BTIPC only this session");
          setStatus("https 面板通道不可用,已退回 BTIPC(较慢)");
          refreshBridgeStatus();
        }
        demoteHttps(job, err);
        return;
      }
      if (!err) State.httpsHardFails = 0;
      handleBridgePayload(job, payload || { ok: false, error: "bad_bridge_payload" });
    };
    try { panel.SetURL(url); } catch{
      demoteHttps(job, "bridge_nav_failed");
      return;
    }
    setPending(job.id, onResult, Math.min(tm + 1000, 12000));
  }



  // 统一桥响应处理(直连通道与 HTML 面板 fallback 共用)
  function handleBridgePayload(job, payload) {
    if (job.kind === "outgoing") {
      // 已超时:done+finishJob 已由超时回调完成,这里直接退出
      if (job._timedOut) return;
      if (job._timeout) { try { clearTimeout(job._timeout); } catch{} job._timeout = null; }
      if (payload && payload.ok && payload.translation) {
        job.done(payload.translation, payload.detectedLanguage || null);
        finishJob();
      } else {
        job.attempts += 1;
        if (job.attempts < 2) {
          job.retryAt = nowMs() + 600;
          State.queue.unshift(job);
          $.Schedule(0.6, pumpQueue);
          finishJob();
          log("outgoing retry (1): " + String(job.record.text || "").slice(0, 40));
        } else {
          job.done(null, null);
          finishJob();
        }
      }
    } else if (job.kind === "bridge") {
      job.done(payload || { ok: false, error: "bad_bridge_payload" });
      finishJob();
    } else if (payload.ok) {
      handleResult(job, payload);
    } else {
      failJob(job, payload.error || "unknown_error");
    }
  }



  // 桥侧即时返回的操作(健康探测/日志/诊断/配置):用短超时。
  // 否则一次断线会把面板在途请求卡住十几秒(健康探测每 5s 一轮,全被 pending 挡掉),
  // 自愈检测要等好几个周期才发现面板已僵死。

  const OUTGOING_TIMEOUT_MIN_MS = 8000; // 用户可配出站超时的下限。
  // 为什么从 3000 提到 8000:位信道单程 2~4s(60B 约 4s),3s 下限会让正常翻译被掐断后
  // 按原文发送,用户看到的就是"发送前翻译没效果"。
  const OUTGOING_TIMEOUT_MAX_MS = 120000;

  // 出站翻译超时:优先用设置面板的"超时(ms)",未配置才回退 OUTGOING_TIMEOUT_MS。
  // 旧实现出站固定用常量,所以改"延迟时间"对发送毫无效果。
  function outgoingTimeoutMs() {
    const v = State.cfg ? Number(State.cfg.timeoutMs) : 0;
    // 桥端把 timeoutMs 当「翻译总预算」(主服务商 55% + 回退链)。位信道往返本身要 2~4 秒,
    // 所以本地看门狗必须比桥预算宽一点:否则桥刚跑到 Bing 回退、这边已经放弃发原文 ——
    // 用户看到的就是「Key 失效也不切免费翻译」(2026-12-11 反馈)。
    if (v > 0) return Math.max(OUTGOING_TIMEOUT_MIN_MS, Math.min(OUTGOING_TIMEOUT_MAX_MS, v + 6000));
    return OUTGOING_TIMEOUT_MS;
  }

  // ================= BTIPC:唯一的双向通道 =================
  // 协议规格见 docs/btipc-v1.md。不依赖任何 HTTP API:
  //   上行 = console.log 里一行 "[LCT] BTIPC REQ w=.. id=.. len=.. crc=.. b64=.."
  //   下行 = 128 个隐藏 Image 面板逐轮 SetImage("/btipc/dl?...");桥按位回 200(有 PNG)/ 404(空体),
  //          只有 200 会触发 ImageLoaded —— 引擎的图片加载就是那个"入站原语"。
  // 分层铁律:业务代码 -> BTIPC API -> 面板位传输;业务侧禁止直接拼 /btipc URL。
  // BTIPC 单次请求的总超时:要覆盖慢 provider(0.5~2s)+ 风暴期慢闭合,故远大于单轮 T_CLOSE。
  // 定义在外层,游戏侧业务侧(dispatchViaBtipc)与 BTIPC 内部共用同一个值。
  const BTIPC_REQ_TIMEOUT_MS = 30000;

  const BTIPC = (function () {
    const PANEL_COUNT = 128; // 16 字节 x 8
    const FRAME_BYTES = 16;
    const PAYLOAD_PER_FRAME = 10;
    const PANEL_PREFIX = "BTIPCD";
    const MAX_PAYLOAD = 680; // UTF-8 字节上限(受 console.log 整行 <=1000 约束)
    const T_CLOSE_MS = 600; // 单轮闭合窗口(实测 P99.9)
    const STORM_T_CLOSE_MS = 2500; // 风暴期宽闭合
    const STORM_TRIGGER = 2; // 连续 CRC fail 轮数 -> 进风暴
    const STORM_ROUNDS = 4; // 风暴持续轮数
    const T_HARD_MS = 12000; // 单轮硬超时(兜底,正常永远走不到)
    const CRC_DEAD = 8; // 同一帧累计 fail 上限
    const BUSY_BACKOFF_MS = 180; // BUSY 轮询节奏:桥端翻译通常 0.6~1s,500ms 会白等掉一整轮
    // 桥端 tail 已改 fs.watch(≈50ms 读到 REQ),首拍不必再等 1.2s。
    // 若 watch 失效退回 1.5s 轮询,首轮会是全 0/BUSY —— 由 4 轮全 0 的 bridge_down 判据与
    // 幂等重投兜底,不会误判也不会丢帧。
    const INITIAL_SHOT_DELAY_MS = 300;
    const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

    let panels = [];
    let transfer = null; // 当前在途传输(同一时刻仅一个)

    // ---- CRC-16/CCITT-FALSE(poly 0x1021 / init 0xFFFF) ----
    // 与桥端 core/btipc/crc16.js 逐字节一致;两侧改动必须同步。
    function crc16(arr) {
      let crc = 0xffff;
      for (let i = 0; i < arr.length; i += 1) {
        crc = (crc ^ ((arr[i] & 0xff) << 8)) & 0xffff;
        for (let b = 0; b < 8; b += 1) {
          if (crc & 0x8000) crc = ((crc << 1) ^ 0x1021) & 0xffff;
          else crc = (crc << 1) & 0xffff;
        }
      }
      return crc & 0xffff;
    }

    function hex(n, width) {
      let s = (n >>> 0).toString(16);
      while (s.length < width) s = "0" + s;
      return s.slice(-width) || "0";
    }

    // ---- UTF-8(用普通数组,不依赖 TypedArray) ----
    function utf8Encode(str) {
      const out = [];
      const s = String(str || "");
      for (let i = 0; i < s.length; i += 1) {
        const c = s.charCodeAt(i);
        if (c < 0x80) {
          out.push(c);
        } else if (c < 0x800) {
          out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
        } else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
          const c2 = s.charCodeAt(i + 1);
          if (c2 >= 0xdc00 && c2 <= 0xdfff) {
            const cp = 0x10000 + ((c - 0xd800) << 10) + (c2 - 0xdc00);
            out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
            i += 1;
          } else {
            out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
          }
        } else {
          out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
        }
      }
      return out;
    }

    function utf8Decode(bytes) {
      let out = "";
      let i = 0;
      const n = bytes.length;
      while (i < n) {
        const b = bytes[i];
        let cp = 0;
        let extra = 0;
        if (b < 0x80) { cp = b; extra = 0; }
        else if ((b & 0xe0) === 0xc0) { cp = b & 0x1f; extra = 1; }
        else if ((b & 0xf0) === 0xe0) { cp = b & 0x0f; extra = 2; }
        else if ((b & 0xf8) === 0xf0) { cp = b & 0x07; extra = 3; }
        else { i += 1; continue; }
        if (i + extra >= n) break;
        let bad = false;
        for (let k = 1; k <= extra; k += 1) {
          const cb = bytes[i + k];
          if ((cb & 0xc0) !== 0x80) { bad = true; break; }
          cp = (cp << 6) | (cb & 0x3f);
        }
        if (bad) { i += 1; continue; }
        if (cp > 0xffff) {
          const v = cp - 0x10000;
          out += String.fromCharCode(0xd800 + (v >> 10), 0xdc00 + (v & 0x3ff));
        } else {
          out += String.fromCharCode(cp);
        }
        i += extra + 1;
      }
      return out;
    }

    function b64Encode(bytes) {
      let out = "";
      for (let i = 0; i < bytes.length; i += 3) {
        const has1 = i + 1 < bytes.length;
        const has2 = i + 2 < bytes.length;
        const b0 = bytes[i];
        const b1 = has1 ? bytes[i + 1] : 0;
        const b2 = has2 ? bytes[i + 2] : 0;
        out += B64.charAt(b0 >> 2);
        out += B64.charAt(((b0 & 3) << 4) | (b1 >> 4));
        out += has1 ? B64.charAt(((b1 & 15) << 2) | (b2 >> 6)) : "=";
        out += has2 ? B64.charAt(b2 & 63) : "=";
      }
      return out;
    }

    // ---- 位 <-> 帧(面板 p 携带全局第 p 位,LSB 在前) ----
    function frameFromBits(bits) {
      const bytes = [];
      for (let k = 0; k < FRAME_BYTES; k += 1) {
        let v = 0;
        for (let b = 0; b < 8; b += 1) {
          if (bits[k * 8 + b]) v |= 1 << b;
        }
        bytes.push(v);
      }
      return bytes;
    }

    // CRC 输入 = B0..B3 + B6..B15 = 固定 14 字节(不含 CRC 自身)
    function decodeFrame(bytes) {
      const b0 = bytes[0];
      const b3 = bytes[3];
      const inp = [bytes[0], bytes[1], bytes[2], bytes[3]];
      for (let i = 6; i < FRAME_BYTES; i += 1) inp.push(bytes[i]);
      const want = ((bytes[4] & 0xff) << 8) | (bytes[5] & 0xff);
      const got = crc16(inp);
      const len = b3 & 0x7f;
      return {
        crcOk: want === got,
        end: (b0 & 0x80) !== 0,
        seq: b0 & 0x7f,
        valid: (b3 & 0x80) !== 0,
        len: len,
        lenOk: len <= PAYLOAD_PER_FRAME,
        payload: bytes.slice(6, FRAME_BYTES),
      };
    }

    // ---- 面板 ----
    function panelIndexFromArg(arg) {
      if (arg === null || arg === undefined) return -1;
      for (let i = 0; i < panels.length; i += 1) {
        if (panels[i] && panels[i] === arg) return i;
      }
      // 有些版本回传的是面板 id 字符串/带 id 的对象,退化按后缀解析
      let id = "";
      try { id = String(arg.id || arg); } catch{ id = ""; }
      if (id.indexOf(PANEL_PREFIX) === 0) {
        const n = parseInt(id.slice(PANEL_PREFIX.length), 10);
        if (!isNaN(n) && n >= 0 && n < PANEL_COUNT) return n;
      }
      return -1;
    }

    // bit = 1 的唯一符号:桥回 200 时引擎会 fire 这个事件
    function onImageLoaded(arg) {
      const t = transfer;
      if (!t || t.done) return;
      const idx = panelIndexFromArg(arg);
      if (idx < 0) return;
      t.fired[idx] = 1;
    }

    function ensurePanels() {
      if (panels.length === PANEL_COUNT && isValid(panels[0])) return true;
      const root = getRoot();
      if (!root) return false;
      const made = [];
      for (let i = 0; i < PANEL_COUNT; i += 1) {
        let p = null;
        try { p = $.CreatePanel("Image", root, PANEL_PREFIX + i); } catch{ p = null; }
        if (!isValid(p)) return false;
        // 引擎只为"真的会被渲染"的面板发起图片加载:必须留可见尺寸,不能用 visibility:collapse
        try {
          p.style.width = "2px";
          p.style.height = "2px";
          p.style.opacity = "0.01";
          p.style.position = "0px 0px 0px";
        } catch{}
        try {
          // 事件白名单里的 ImageLoaded;RegisterEventHandler 恰好 3 参,第 2 参可传面板对象
          $.RegisterEventHandler("ImageLoaded", p, onImageLoaded);
        } catch{}
        made.push(p);
      }
      panels = made;
      log("BTIPC panels ready (" + PANEL_COUNT + ")");
      return true;
    }

    // ---- REQ 行上行 ----
    function sendReq(t) {
      const bytes = utf8Encode(t.text);
      const line = "[LCT] BTIPC REQ w=" + t.win +
        " id=" + t.idHex +
        " len=" + bytes.length +
        " crc=" + hex(crc16(bytes), 4) +
        " b64=" + b64Encode(bytes);
      try { $.Msg(line); } catch{}
    }

    // ---- 轮次 ----
    function shootAll(t) {
      const url = "http://" + BRIDGE_HOST + ":" + BRIDGE_PORT + "/btipc/dl" +
        "?w=" + t.win + "&r=" + t.round;
      for (let i = 0; i < PANEL_COUNT; i += 1) {
        const p = panels[i];
        if (!isValid(p)) continue;
        // t 必须每次 SHOT 都不同:同一个 URL 撞引擎缓存后不再触发 ImageLoaded,
        // 会让"同轮重投"变成必然失败(实测过 frameFails 1->9 的死循环)。
        const u = url + "&p=" + i + "&t=" + t.win + "-" + t.idHex + "-" + t.round + "-" + t.shotSeq;
        try { p.SetImage(u); } catch{}
      }
    }

    function startRound() {
      const t = transfer;
      if (!t || t.done) return;
      t.shotSeq += 1;
      t.fired = [];
      t.roundClosed = false;
      t.shotAt = nowMs();
      const wide = t.stormLeft > 0;
      if (wide) t.stormLeft -= 1;
      const tcl = wide ? STORM_T_CLOSE_MS : T_CLOSE_MS;
      shootAll(t);
      const r = t.round;
      try {
        $.Schedule(tcl / 1000, function () { closeRound(r); });
      } catch{}
      // T_HARD 兜底:即便 T_CLOSE 定时器没能跑起来也必须闭合,绝不无限等
      try {
        $.Schedule(T_HARD_MS / 1000, function () { closeRound(r); });
      } catch{}
    }

    function assembleAndSettle() {
      const t = transfer;
      if (!t || t.done) return;
      const out = [];
      let last = -1;
      for (let i = 0; i < t.frames.length; i += 1) {
        if (t.frames[i]) last = i;
      }
      for (let i = 0; i <= last; i += 1) {
        const f = t.frames[i];
        if (!f) continue;
        const take = Math.min(f.len, PAYLOAD_PER_FRAME);
        for (let k = 0; k < take; k += 1) out.push(f.payload[k]);
      }
      settleOk(utf8Decode(out));
    }

    function closeRound(r) {
      const t = transfer;
      if (!t || t.done || t.round !== r || t.roundClosed) return; // 过期定时器
      t.roundClosed = true;

      const bytes = frameFromBits(t.fired);
      const parsed = decodeFrame(bytes);

      // 全 0 轮 = 该窗口在桥端根本不存在(桥没收到 REQ,或桥没在跑)。
      // 这一判据可靠:合法的 BUSY 帧带了 request_id 与 CRC 位,绝不可能是全 0。
      // 目的:桥不在时不要耗满 CRC_DEAD(8 轮 + 风暴 ≈ 13s)把单槽队列堵死。
      let allZero = true;
      for (let i = 0; i < FRAME_BYTES; i += 1) {
        if (bytes[i] !== 0) { allZero = false; break; }
      }
      if (allZero) {
        // 4 轮余量:首轮要覆盖"桥的 tail(800ms 间隔)还没读到 REQ 行"的窗口期
        t.zeroRounds = (t.zeroRounds || 0) + 1;
        if (t.zeroRounds >= 4) {
          settleFail({ kind: "bridge_down", message: "连续 " + t.zeroRounds + " 轮全 0(桥无此窗口)" });
          return;
        }
      } else {
        t.zeroRounds = 0;
      }

      // CRC 覆盖 seq/id/VALID/LEN,所以这一步同时排除了轮次错位与位丢失
      if (!parsed.crcOk || !parsed.lenOk) {
        t.frameFails += 1;
        t.stormFails += 1;
        if (t.stormFails >= STORM_TRIGGER && t.stormLeft <= 0) t.stormLeft = STORM_ROUNDS;
        if (t.frameFails > CRC_DEAD) {
          settleFail({ kind: "crc_dead", message: "CRC fail x" + t.frameFails });
          return;
        }
        log("BTIPC: r=" + r + " seq=-1 RETRY (" + t.frameFails + ")");
        startRound(); // 同 r 重投,桥端幂等重发同帧
        return;
      }
      t.frameFails = 0;
      t.stormFails = 0;

      if (!parsed.valid) {
        // BUSY:翻译还没好。退避后推进轮次(与"收到数据帧"共用同一条时间线)
        log("BTIPC: r=" + r + " BUSY");
        try {
          $.Schedule(BUSY_BACKOFF_MS / 1000, function () {
            const cur = transfer;
            if (!cur || cur.done || cur.round !== r) return;
            cur.round = r + 1;
            startRound();
          });
        } catch{}
        return;
      }

      const dt = nowMs() - t.shotAt;
      log("BTIPC: r=" + r + " seq=" + parsed.seq + " len=" + parsed.len + " dt=" + dt +
        (parsed.end ? " END" : " OK"));
      t.frames[parsed.seq] = parsed;
      if (parsed.end) {
        assembleAndSettle();
        return;
      }
      t.round = r + 1;
      startRound();
    }

    function settleOk(text) {
      const t = transfer;
      if (!t || t.done) return;
      t.done = true;
      transfer = null;
      log("BTIPC: DONE w=" + t.win + " bytes=" + utf8Encode(text).length + " total=" + (nowMs() - t.startedAt) + "ms");
      // 真实流量即健康信号:这次成功了,桥就是在线的
      State.bridgeUp = true;
      State.bridgeLastError = "";
      refreshBridgeStatus();
      try { t.onDone(text); } catch{}
    }

    function settleFail(err) {
      const t = transfer;
      if (!t || t.done) return;
      t.done = true;
      transfer = null;
      const kind = (err && err.kind) || "unknown";
      log("BTIPC: FAIL w=" + t.win + " kind=" + kind);
      // 桥状态以真实流量为准。只有"通道层面"的失败才算桥不在:
      // preempted(被出站抢占)/ cancelled / too_long 都是本地原因,不代表桥离线。
      if (kind === "bridge_down" || kind === "crc_dead" || kind === "timeout" || kind === "dispatch_threw") {
        State.bridgeUp = false;
        State.bridgeLastError = kind;
        refreshBridgeStatus();
      }
      try { t.onFail(err || { kind: "unknown", message: "" }); } catch{}
    }

    // ---- 对外 API ----
    // request(text, { timeoutMs, onDone(text), onFail({kind,message}) }) -> bool
    // 返回 false 表示同步拒绝(onFail 已经回调过)。
    function request(text, opts) {
      const o = opts || {};
      const onDone = typeof o.onDone === "function" ? o.onDone : function () {};
      const onFail = typeof o.onFail === "function" ? o.onFail : function () {};
      if (transfer && !transfer.done) {
        onFail({ kind: "busy", message: "已有在途传输" });
        return false;
      }
      const payload = utf8Encode(String(text === null || text === undefined ? "" : text));
      if (payload.length > MAX_PAYLOAD) {
        onFail({ kind: "too_long", message: payload.length + " > " + MAX_PAYLOAD });
        return false;
      }
      if (!ensurePanels()) {
        onFail({ kind: "bridge_down", message: "无法创建轮询面板" });
        return false;
      }
      const now = nowMs();
      const timeoutMs = o.timeoutMs || BTIPC_REQ_TIMEOUT_MS;
      const t = {
        win: hex(now & 0xffffff, 6),
        idHex: hex(now & 0xffff, 4),
        text: String(text === null || text === undefined ? "" : text),
        startedAt: now,
        round: 1,
        shotSeq: 0,
        frames: [],
        fired: [],
        roundClosed: false,
        shotAt: now,
        frameFails: 0,
        stormFails: 0,
        stormLeft: 0,
        done: false,
        tag: o.tag || "",
        onDone: onDone,
        onFail: onFail,
      };
      transfer = t;
      log("BTIPC: REQ w=" + t.win + " id=" + t.idHex + " bytes=" + payload.length);
      sendReq(t);
      // 首拍延迟:桥的 tail 间隔 1s,REQ 行可能晚于首拍到达 -> 首轮全 404 会误触风暴
      try {
        $.Schedule(INITIAL_SHOT_DELAY_MS / 1000, function () {
          if (transfer === t && !t.done) startRound();
        });
      } catch{}
      try {
        $.Schedule(timeoutMs / 1000, function () {
          if (transfer === t && !t.done) settleFail({ kind: "timeout", message: "REQ 超时" });
        });
      } catch{}
      return true;
    }

    function cancel() {
      const t = transfer;
      if (!t || t.done) return;
      settleFail({ kind: "cancelled", message: "已取消" });
    }

    function busy() {
      return !!(transfer && !transfer.done);
    }

    // 抢占在途传输。用途:出站翻译有用户交互(按了回车在等),入站翻译是尽力而为 ——
    // 位信道单程 2~4s 且是单飞,不抢占的话出站会排在入站后面,很容易撞上超时后按原文发。
    // 只抢占**不同 tag** 的传输;被抢占方会拿到 {kind:"preempted"},由上层决定重排。
    function preempt(tag) {
      const t = transfer;
      if (!t || t.done) return false;
      if (t.tag === tag) return false;
      settleFail({ kind: "preempted", message: "被 " + tag + " 抢占" });
      return true;
    }

    // 当前在途传输的 tag(诊断用)
    function currentTag() {
      return transfer && !transfer.done ? transfer.tag : "";
    }

    // 测试/诊断用
    function _state() {
      return { panels: panels.length, busy: busy(), round: transfer ? transfer.round : 0 };
    }
    function _reset() {
      transfer = null;
      panels = [];
    }

    return {
      request: request,
      cancel: cancel,
      busy: busy,
      preempt: preempt,
      currentTag: currentTag,
      _state: _state,
      _reset: _reset,
      crc16: crc16,
      utf8Encode: utf8Encode,
      utf8Decode: utf8Decode,
      b64Encode: b64Encode,
      decodeFrame: decodeFrame,
      frameFromBits: frameFromBits,
      onImageLoaded: onImageLoaded,
    };
  })();

  // BTIPC 上行信封(见 docs/btipc-v1.md 4.1)
  //   translate  -> "t=<target>\n<原文>"
  //   bridge op  -> "op=<op>\n<JSON>"
  // 目标语言不在安全字符集时不发信封,整条按裸文本(桥用默认目标语言,总比译反方向好)。
  function btipcEnvelope(job) {
    if (job.kind === "bridge") {
      // job.data 是 bridgePost 里 encodeURIComponent(JSON.stringify(...)) 的产物
      // (旧通道把 payload 塞在 GET 的 query 里,必须编码)。BTIPC 传的是原始字节,
      // 所以这里必须先解码,否则桥端的 JSON.parse 一定失败。
      let body = String(job.data === undefined || job.data === null ? "{}" : job.data);
      try {
        if (typeof decodeURIComponent === "function") body = decodeURIComponent(body);
      } catch{}
      return "op=" + job.op + "\n" + body;
    }
    const target = String(job.target || (job.kind === "outgoing" ? resolveOutgoingTarget() : targetLanguage()));
    if (/^[A-Za-z0-9-]{1,16}$/.test(target)) return "t=" + target + "\n" + job.record.text;
    return String(job.record.text);
  }

  // BTIPC 分发:成功走统一出口 handleBridgePayload,失败按 job 类型降级
  function dispatchViaBtipc(job) {
    // 失败统一收口。绝不能把 job 悬着:队列是单槽的(MAX_ACTIVE_REQUESTS=1),
    // 悬住一个后续消息就全部停摆(实测踩过:dispatchJob 抛异常被扫描循环吞掉)。
    function settleFailure(kind, message) {
      log("btipc fail (" + kind + "): " + String(message || ""));
      // "preempted" 不能带 btipc_ 前缀:failJob 对 btipc_* 视为"桥那一侧不在"而**不重试**,
      // 但被抢占的入站翻译必须重排(那条消息还没译到)。其余 btipc_* 保持原语义。
      const err = kind === "preempted" ? "preempted" : ("btipc_" + kind);
      if (job.kind === "outgoing") {
        setOutgoingHint("");
        // 与超时回调同一约定:done 只允许触发一次
        if (job._timedOut) return;
        if (job._timeout) { try { clearTimeout(job._timeout); } catch{} job._timeout = null; }
        job.done(null, null);
        finishJob();
      } else if (job.kind === "bridge") {
        job.done({ ok: false, error: err });
        finishJob();
      } else {
        failJob(job, err);
      }
    }

    try {
      const text = btipcEnvelope(job);
      const isOutgoing = job.kind === "outgoing";
      const timeoutMs = isOutgoing
        ? outgoingTimeoutMs()
        : (State.cfg.timeoutMs || 15000) + BTIPC_REQ_TIMEOUT_MS;
      if (isOutgoing) {
        // 用户在等:抢占在途的入站翻译(被抢的那条会自动重排),并给出可见反馈 ——
        // 位信道单程 2~4s,没有提示的话用户会以为"没反应"而重复按回车。
        try { BTIPC.preempt("outgoing"); } catch{}
        setOutgoingHint("翻译中…约 2~4 秒");
      }
      BTIPC.request(text, {
        tag: isOutgoing ? "outgoing" : "inbound",
        timeoutMs: timeoutMs,
        onDone: function (reply) {
          if (job.kind === "outgoing") setOutgoingHint("");
          if (job.kind === "bridge") {
            let payload = null;
            try { payload = JSON.parse(reply); } catch{ payload = null; }
            handleBridgePayload(job, payload || { ok: false, error: "bad_bridge_payload" });
            return;
          }
          // 译文:桥侧翻译失败时会降级回原文(无法与"原文恰好等于译文"区分),统一按成功交付
          handleBridgePayload(job, { ok: true, translation: reply, detectedLanguage: null });
        },
        onFail: function (err) {
          settleFailure((err && err.kind) || "unknown", (err && err.message) || "");
        },
      });
    } catch (e) {
      settleFailure("dispatch_threw", (e && e.message) || String(e));
    }
  }

  function dispatchJob(job) {
    // 出站翻译排队超过 15s 未轮到(队列被其他请求占满)直接发原文,避免输入卡死
    if (job.kind === "outgoing" && job.enqueuedAt && nowMs() - job.enqueuedAt > 25000) {
      job.done(null, null);
      finishJob();
      log("outgoing dropped: queued too long, sending original");
      return;
    }
    // 出站翻译超时计时从此刻(开始处理)算起;排队等待不计入
    if (job.kind === "outgoing") {
      const otm = outgoingTimeoutMs();
      let scheduled = false;
      try {
        job._timeout = setTimeout(function () {
          if (!job._timedOut) {
            job._timedOut = true;
            job.done(null, null);
            finishJob();
          }
        }, otm);
        scheduled = true;
      } catch{}
      if (!scheduled) {
        // Panorama 无 setTimeout 时用 $.Schedule 兑底(秒级;_timedOut 保证单次)
        try {
          $.Schedule(Math.max(1, Math.round(otm / 1000)), function () {
            if (!job._timedOut) {
              job._timedOut = true;
              job.done(null, null);
              finishJob();
            }
          });
        } catch{}
      }
    }
    // 通道选择:https 面板(快,<1s)→ BTIPC 位泵(兜底,零摩擦可用)。
    // http 面板与 $.AsyncWebRequest 两条老通道在本版不可用(实现仍在文件里,不参与分发)。
    if (HTTPS_PANEL_ENABLED && State.httpsPanelOk) {
      dispatchViaHttpsPanel(job);
      return;
    }
    dispatchViaBtipc(job);
  }

  // ================= 统一桥请求状态机 =================
  // 同一时刻只有一个在途请求(聊天翻译串行 + 面板操作互斥)。
  // 读回双通道:
  //   1. HTML 面板事件(HTMLChangedTitle 等,主通道,DLCT 同款机制)
  //   2. panel.title 轮询(兜底)

  const BRIDGE_EVENT_CANDIDATES = [
    "HTMLContentLoaded", "HTMLLoadPage", "HTMLStartRequest", "HTMLFinishRequest",
    "HTMLURLChanged", "HTMLChangedTitle", "HTMLTitle",
  ];

  function setPending(id, onResult, timeoutMs, opts) {
    if (State.pending) {
      const old = State.pending;
      State.pending = null;
      try {
        old.onResult({ ok: false, error: "superseded" });
      } catch{}
    }
    State.pending = {
      id: id,
      onResult: onResult,
      deadline: nowMs() + (timeoutMs || 15000),
      sawAlive: false,
      probe: !!(opts && opts.probe),
    };
    startTitlePolling();
  }

  function extractEventText(arg) {
    if (arg == null) return "";
    try {
      if (typeof arg === "string") return arg;
    } catch{}
    try {
      if (typeof arg.title === "string") return arg.title;
    } catch{}
    try {
      if (typeof arg.url === "string") return arg.url;
    } catch{}
    try {
      if (typeof arg.src === "string") return arg.src;
    } catch{}
    try {
      if (typeof arg.text === "string") return arg.text;
    } catch{}
    try {
      if (typeof arg.GetAttributeString === "function") {
        return String(
          arg.GetAttributeString("title", "") ||
          arg.GetAttributeString("url", "") ||
          arg.GetAttributeString("src", "") ||
          ""
        );
      }
    } catch{}
    return "";
  }

  function tryResolveFromText(text) {
    const pending = State.pending;
    if (!pending) return false;
    const marker = TITLE_PREFIX + pending.id;
    const hay = String(text || "");
    const idx = hay.indexOf(marker);
    if (idx === -1) return false;
    let payload = null;
    try {
      payload = JSON.parse(hay.slice(idx + marker.length));
    } catch{}
    if (!payload) return false;
    State.pending = null;
    pending.onResult(payload);
    return true;
  }

  function onBridgeEvent(a, b, c, d) {
    if (tryResolveFromText(extractEventText(a))) return;
    if (tryResolveFromText(extractEventText(b))) return;
    if (tryResolveFromText(extractEventText(c))) return;
    if (tryResolveFromText(extractEventText(d))) return;
    // 页面加载完成标记
    const t = String(extractEventText(a) || extractEventText(b) || "");
    if (t === TITLE_ALIVE) {
      markBridgeUp();
      if (State.pending) State.pending.sawAlive = true;
    }
  }

  function ensureBridgeEvents() {
    if (State.eventsRegistered) return;
    State.eventsRegistered = true;
    for (let i = 0; i < BRIDGE_EVENT_CANDIDATES.length; i += 1) {
      try {
        $.RegisterForUnhandledEvent(BRIDGE_EVENT_CANDIDATES[i], onBridgeEvent);
      } catch{}
    }
    log("bridge events registered");
  }

  function markBridgeUp() {
    if (!State.bridgeUp) {
      State.bridgeUp = true;
      log("bridge online");
    }
    // 通道已恢复:自愈计数归零,下次再僵死时从第 1 级重新开始
    if (State.panelFailStreak || State.panelResetLevel) {
      State.panelFailStreak = 0;
      State.panelResetLevel = 0;
      State.panelWarned = false;
    }
  }

  function startTitlePolling() {
    if (State.polling) return;
    State.polling = true;
    $.Schedule(TITLE_POLL_SECONDS, pollTitle);
  }

  function readBridgeTitle() {
    const panel = State.panel;
    if (!isValid(panel)) return null;
    // 主通道:页面 document.title;备选:属性 / GetTitle()
    try {
      if (typeof panel.title === "string" && panel.title) return panel.title;
    } catch{}
    try {
      const attr = panel.GetAttributeString ? panel.GetAttributeString("title", "") : "";
      if (attr) return attr;
    } catch{}
    try {
      if (typeof panel.GetTitle === "function") {
        const t = panel.GetTitle();
        if (t) return String(t);
      }
    } catch{}
    return null;
  }

  function pollTitle() {
    State.polling = false;
    const pending = State.pending;
    if (!pending) return;
    const title = readBridgeTitle();
    if (title === TITLE_ALIVE) {
      markBridgeUp();
      pending.sawAlive = true;
    } else if (title && title.indexOf(TITLE_PREFIX + pending.id) === 0) {
      // 轮询通道命中:标题 = 前缀 + id + JSON
      let payload = null;
      try {
        payload = JSON.parse(title.slice((TITLE_PREFIX + pending.id).length));
      } catch{}
      State.pending = null;
      pending.onResult(payload || { ok: false, error: "bad_bridge_payload" });
      return;
    }
    // 超时处理
    if (nowMs() >= pending.deadline) {
      State.pending = null;
      let err = "timeout";
      if (pending.probe) {
        // 探针:页面连 alive 都没回 → 通道不可用(证书未信任 / https 进程没起来)
        err = pending.sawAlive ? "bad_bridge_payload" : "bridge_nav_failed";
      } else if (State.httpsPanelOk) {
        // https:页面没加载 = 硬失败(交回 BTIPC);页面活了但慢 = 软失败(按原语义结算)
        err = pending.sawAlive ? "bridge_timeout" : "bridge_nav_failed";
      } else if (!State.bridgeUp && !pending.sawAlive) {
        warnBridgeOffline();
        err = "bridge_offline";
      }
      pending.onResult({ ok: false, error: err });
      // 面板僵死检测:页面连 lct-alive 都没回 => 这次导航根本没发生,连续失败后自动重置面板
      if (!pending.probe && !pending.sawAlive) notePanelFailure(err);
      return;
    }
    $.Schedule(TITLE_POLL_SECONDS, pollTitle);
  }

  function warnBridgeOffline() {
    if (State.panelWarned) return;
    State.panelWarned = true;
    log("bridge unreachable: this game build removed Panorama HTTP (AsyncWebRequest + HTML panel)");
    setStatus("本版游戏已移除 HTTP 能力,翻译暂不可用(桥本身仍在运行)");
  }

  // ---- 桥面板自愈 ----
  // 现象:HTML 面板导航失败后(桥不可达)可能就此僵死:SetURL 不抛错、也不再发出
  // 任何请求,HTMLChangedTitle 永不触发,bridgeUp 一直为 false。
  // 对策:只用"清空到 about:blank 再重新导航"这一招——它对声明式面板是安全的。
  // 注意:不要用 $.CreatePanel("HTML", ...) 重建面板。项目已确认运行时创建的 HTML
  // 面板不可用,一旦把 State.panel 换成它(或删掉原面板),就会把唯一可用的面板弄丢,
  // 反而永久性地把通道弄坏。
  const PANEL_FAIL_BEFORE_RESET = 2; // 连续失败几次后开始自愈
  const PANEL_RESET_MIN_GAP_MS = 6000; // 自愈最小间隔
  const PANEL_RESET_SLOW_GAP_MS = 45000; // 长期失败后的慢节奏,避免刷屏
  const PANEL_RESET_MAX_LEVEL = 3;

  function notePanelFailure(err) {
    // 面板通道已被引擎废除(PANEL_CHANNEL_ENABLED=false):自愈没有任何意义,
    // 只会每 6s 打一条 "bridge self-heal" 刷屏,直接停掉。
    if (!PANEL_CHANNEL_ENABLED) return;
    State.panelFailStreak += 1;
    if (State.panelFailStreak < PANEL_FAIL_BEFORE_RESET) return;
    resetBridgeChannel(String(err || "offline"));
  }

  function resetBridgeChannel(reason) {
    const t = nowMs();
    const slow = State.panelResetLevel >= PANEL_RESET_MAX_LEVEL;
    const gap = slow ? PANEL_RESET_SLOW_GAP_MS : PANEL_RESET_MIN_GAP_MS;
    if (t - State.panelResetAt < gap) return;
    State.panelResetAt = t;
    State.panelResetLevel += 1;

    // 丢弃在途请求,避免旧 pending 和重置后的新导航串台
    if (State.pending) {
      const oldPending = State.pending;
      State.pending = null;
      try { oldPending.onResult({ ok: false, error: "panel_reset" }); } catch{}
    }
    State.bridgeUp = false;
    State.canHttp = null; // 下次 dispatchJob 重新探测直连通道

    const panel = ensurePanel();
    try { if (isValid(panel)) panel.SetURL("about:blank"); } catch{}
    log("bridge self-heal #" + State.panelResetLevel + " [blank] (" + reason + ")");

    // 重置后立即重新探测:通道已恢复的话这一轮就能连上
    $.Schedule(0.6, function () {
      State.panelFailStreak = 0;
      try { pumpQueue(); } catch{}
      try { healthCheck(); } catch{}
    });
  }

  function handleResult(job, payload) {
    if (payload.ok && payload.translation) {
      const translation = String(payload.translation);
      const textKey = job.textKey || translationTextKey(job.record.text);
      State.cache.set(job.sig, { translation: translation });
      State.textCache.set(textKey, { translation: translation });
      trimCache();
      trimTextCache();

      // 同一原文可能同时存在于左下聊天与 HUD 顶栏。首个请求完成后,把所有仍存活
      // 的副本一起补上译文,避免重复占用 BTIPC 单槽。
      const pending = State.pendingText.get(textKey) || [];
      State.pendingText.delete(textKey);
      let aliveHudAlias = false; // 同文是否有存活的 HUD 行译文(避免与胶囊重复)
      for (let i = 0; i < pending.length; i += 1) {
        const alias = pending[i];
        if (!alias || (alias.row === job.row && alias.sig === job.sig)) continue;
        if (!isValid(alias.row) || alias.row.__lctSig !== alias.sig) continue;
        State.cache.set(alias.sig, { translation: translation });
        injectTranslation(alias.row, alias.sig, translation);
        if (alias.record && alias.record.channel === "hud") aliveHudAlias = true;
      }

      // 行可能已被回收复用:只有行仍持有同一条消息时才注入,避免旧译文贴到新消息
      if (isValid(job.row) && job.row.__lctSig === job.sig) {
        injectTranslation(job.row, job.sig, translation);
        if (job.record.channel === "hud") aliveHudAlias = true;
        log("translated [" + (job.record.channel || "chat") + "] " + job.record.sender + ": " + translation.slice(0, 60));
      } else {
        // 诊断:翻译成功但行已失效(游戏可能在 2 秒内清理了顶栏消息行)
        log("translated skipped: row=" + (isValid(job.row) ? "valid" : "GONE") + " sig=" + ((job.row && job.row.__lctSig === job.sig) ? "match" : "MISMATCH") + " text=" + String(job.record.text || "").slice(0, 30));
        if (job.test) tryRecreateHudTranslation(job, translation);
        // 顶栏真实行被游戏回收 → 译文落入顶栏驻留胶囊(hudLinger 开且驻留秒数>0);
        // 同文还有存活 HUD 行时不再挂胶囊,避免两处重复显示
        else if (job.record.channel === "hud" && !aliveHudAlias && State.cfg.hudLinger !== false && hudLingerMs() > 0) {
          fillLingeringCapsule(textKey, translation, job.record, Number(job.row && job.row.__lctHudIdx) || 0);
        }
      }
      finishJob();
    } else {
      failJob(job, payload.error || "unknown_error");
    }
  }

  // HUD 顶栏行被游戏快速清理(外来构造行无内部状态)时,在顶栏 chat 根面板下挂独立译文浮层
  // (不挂在 #Messages 下、不带 ChatMessage 类,避开游戏消息清理器),显示 5 秒后自删。
  function tryRecreateHudTranslation(job, translation) {
    try {
      if (job.record.channel !== "hud") return;
      resolveHudMessages();
      if (State.hudMessages.length === 0) return;
      const container = State.hudMessages[0]; // #Messages
      if (!isValid(container)) return;
      // 浮层挂在 Messages 的父级(CitadelHudTopBarChat 根)下,而非 Messages 内
      const parent = container.GetParent ? container.GetParent() : null;
      if (!isValid(parent)) return;
      const overlay = $.CreatePanel("Panel", parent, "LCTOverlay" + nowMs());
      overlay.AddClass("LCTTransOverlay");
      const label = $.CreatePanel("Label", overlay, "");
      label.AddClass("LCTTransOverlayText");
      label.text = String(translation || "");
      log("HUD test: recreated translation overlay (original row was cleaned up)");
      // 5 秒后自删(译文浮层仅用于测试验证通路,不长期占用)
      $.Schedule(5.0, function () {
        try {
          if (isValid(overlay)) overlay.DeleteAsync(0);
        } catch{}
      });
    } catch (e) {
      log("HUD test: recreate failed: " + (e && e.message ? e.message : String(e)));
    }
  }

  // ================= 顶栏气泡驻留(hudLinger) =================
  // 游戏端 C++ 给顶栏行加 Expired class、并按自己的计时器回收行;计时器没法 patch,
  // 只能在 poll 里逐轮反应:
  // 1) keep-alive:译文在途(或刚送达、仍在驻留窗口)的行被加 Expired 时移除该类 →
  //    官方气泡不会在翻译没显示出来前就淡出;
  // 2) 驻留胶囊:行已被 C++ 整行删掉时,在顶栏 chat 根下挂「原文 + 译文(或翻译中…)」
  //    胶囊,驻留窗口结束后自动淡出删除(lingeringCapsules 按 textKey 管理,上限 LINGER_CAP)。
  const LINGER_CAP = 6; // 同时驻留胶囊上限(超出挤掉最旧的)
  const PENDING_LINGER_CAP_MS = 30000; // 在途译文未送达时气泡最长保活(防翻译失败/通道没了永远挂着)

  function hudLingerMs() {
    const s = Number((State.cfg || {}).hudLingerSeconds);
    if (!Number.isFinite(s) || s < 0) return 0;
    return Math.min(s, 60) * 1000;
  }

  function lingerHudRows() {
    if (!State.cfg || State.cfg.hudLinger === false) return;
    const now = nowMs();
    const lingerMs = hudLingerMs();
    // 1) keep-alive:在途 / 刚送达的行不被 Expired 淡出
    for (let i = 0; i < State.hudMessages.length; i += 1) {
      const messages = State.hudMessages[i];
      if (!isValid(messages)) continue;
      const n = childCount(messages);
      for (let j = 0; j < n; j += 1) {
        const row = childAt(messages, j);
        if (!isValid(row)) continue;
        try { row.__lctHudIdx = i; } catch{} // 胶囊挂到对应阵营一侧顶栏
        const pending = !!row.__lctPendingAt && !row.__lctTransAt && (now - row.__lctPendingAt) < PENDING_LINGER_CAP_MS;
        const fresh = !!row.__lctTransAt && lingerMs > 0 && (now - row.__lctTransAt) <= lingerMs;
        if ((pending || fresh) && hasClass(row, "Expired")) {
          try { row.RemoveClass("Expired"); } catch{}
        }
      }
    }
    // 2) 在途胶囊:该原文所有 HUD 行都已被回收、译文还在途 → 先亮「翻译中…」胶囊
    if (lingerMs === 0) return;
    for (const [textKey, aliases] of State.pendingText) {
      let record = null;
      let idx = 0;
      let aliveHud = false;
      for (const a of aliases || []) {
        if (!a || !a.record || a.record.channel !== "hud") continue;
        record = a.record;
        idx = Number(a.row && a.row.__lctHudIdx) || 0;
        if (isValid(a.row)) aliveHud = true;
      }
      if (record && !aliveHud) ensureLingeringCapsule(textKey, record, idx);
    }
  }

  function ensureLingeringCapsule(textKey, record, hudIdx) {
    const existed = State.lingeringCapsules.get(textKey);
    if (existed && isValid(existed.panel)) return existed;
    try {
      let parent = null;
      const c = State.hudMessages[hudIdx] || State.hudMessages[0];
      if (isValid(c) && typeof c.GetParent === "function") parent = c.GetParent();
      if (!isValid(parent)) parent = getRoot();
      if (!isValid(parent)) return null;
      if (State.lingeringCapsules.size >= LINGER_CAP) {
        const oldestKey = State.lingeringCapsules.keys().next().value;
        const oldest = oldestKey !== undefined ? State.lingeringCapsules.get(oldestKey) : null;
        if (oldestKey !== undefined) State.lingeringCapsules.delete(oldestKey);
        if (oldest && isValid(oldest.panel)) { try { oldest.panel.DeleteAsync(0); } catch{} }
      }
      const cap = $.CreatePanel("Panel", parent, "LCTLingering" + nowMs());
      cap.AddClass("LCTLingeringCapsule");
      const orig = $.CreatePanel("Label", cap, "");
      orig.AddClass("LCTLingeringOrig");
      orig.text = String(record && record.text || "").slice(0, 120);
      const tr = $.CreatePanel("Label", cap, "");
      tr.AddClass("LCTLingeringText");
      tr.text = "翻译中…";
      State.lingeringCapsules.set(textKey, { panel: cap, orig: orig, text: tr, filled: false, deleteAt: 0, fading: false });
      log("linger: pending capsule (" + (record && record.sender || "?") + "): " + String(record && record.text || "").slice(0, 30));
      return State.lingeringCapsules.get(textKey);
    } catch (e) {
      log("linger: capsule create failed: " + ((e && e.message) || e));
      return null;
    }
  }

  function fillLingeringCapsule(textKey, translation, record, hudIdx) {
    let cap = State.lingeringCapsules.get(textKey);
    if (!cap || !isValid(cap.panel)) cap = ensureLingeringCapsule(textKey, record, hudIdx);
    if (!cap || !isValid(cap.panel) || cap.fading) return;
    cap.filled = true;
    try { cap.text.text = String(translation || ""); } catch{}
    cap.deleteAt = nowMs() + hudLingerMs();
    log("linger: capsule filled: " + String(translation || "").slice(0, 40));
  }

  function sweepLingeringCapsules() {
    if (State.lingeringCapsules.size === 0) return;
    const now = nowMs();
    for (const [textKey, cap] of State.lingeringCapsules) {
      if (!isValid(cap.panel)) { State.lingeringCapsules.delete(textKey); continue; }
      // 未填充且译文已不再在途(通道 gone / 已释放)→ 直接撤掉,别让「翻译中…」挂着
      if (!cap.filled && !State.pendingText.has(textKey)) {
        try { cap.panel.DeleteAsync(0); } catch{}
        State.lingeringCapsules.delete(textKey);
        continue;
      }
      // 已填充且驻留窗口走完 → 淡出后删除
      if (cap.filled && !cap.fading && cap.deleteAt > 0 && now >= cap.deleteAt) {
        cap.fading = true;
        try { cap.panel.AddClass("LCTLingeringFade"); } catch{}
        const p = cap.panel;
        const tk = textKey;
        $.Schedule(0.6, function () {
          try { if (isValid(p)) p.DeleteAsync(0); } catch{}
          State.lingeringCapsules.delete(tk);
        });
      }
    }
  }

  // 通道不存在类错误:本版游戏(2026-10-01)移除了 $.AsyncWebRequest、面板对 http 不加载
  // (2026-10-24 更正:真因是证书链,受信任 https 可加载,本版未实现——见 docs/architecture.md §10),
  // 所以这类失败对**每一行**聊天都会发生,再在行上挂"翻译失败: xxx"只是刷屏;
  // 译文由 BTIPC/悬浮窗显示, 状态栏也已一次性提示过通道问题(warnBridgeOffline)。
  const CHANNEL_GONE_ERRORS = [
    "bridge_panel_unavailable",
    "bridge_offline",
    "bridge_load_failed",
    "no_asyncwebrequest",
    "panel_reset",
    "superseded",
  ];
  function isChannelGone(error) {
    const e = String(error || "");
    for (let i = 0; i < CHANNEL_GONE_ERRORS.length; i++) {
      if (e === CHANNEL_GONE_ERRORS[i]) return true;
    }
    // busy 是本地单槽竞争,不是桥离线。把它当成 channel gone 会永久漏掉这条消息。
    if (e === "btipc_busy") return false;
    // BTIPC 的失败一律是"桥那一侧不在"(通道本身没坏,坏的是对端):
    // 出站按原文发送、聊天行不挂红标(译文仍由游戏外悬浮窗兜底展示)。
    if (e.indexOf("btipc_") === 0) return true;
    return false;
  }

  // 失败/重试:统一由 failJob 释放活动槽(finishJob),避免队列卡死
  function failJob(job, error) {
    if (job.kind === "chat" && error === "btipc_busy") {
      job.busyAttempts = (job.busyAttempts || 0) + 1;
      if (job.busyAttempts <= BUSY_RETRY_LIMIT) {
        job.retryAt = nowMs() + RETRY_DELAY_SECONDS * 1000;
        State.queue.unshift(job);
        $.Schedule(RETRY_DELAY_SECONDS, pumpQueue);
        log("busy requeue (" + job.busyAttempts + "): " + String(job.record.text || "").slice(0, 40));
        finishJob();
        return;
      }
      error = "btipc_busy_timeout";
    }
    if (job.kind === "chat" && isChannelGone(error)) {
      if (job.textKey) State.pendingText.delete(job.textKey);
      // 不重试(重试永远不会成功)、不注入错误标签;保留 seen 去重, 避免同一行被反复重扫
      log("channel gone, skip in-game translate: " + String(error));
      finishJob();
      return;
    }
    job.attempts += 1;
    if (job.attempts < RETRY_LIMIT) {
      job.retryAt = nowMs() + RETRY_DELAY_SECONDS * 1000;
      State.queue.unshift(job);
      $.Schedule(RETRY_DELAY_SECONDS, pumpQueue);
      log("retry (" + job.attempts + "): " + String(error).slice(0, 80));
    } else {
      // 失败后允许同一文本在新行上重试(旧行已注入错误;seen 去重不应永久吞掉重试)
      if (job.kind === "chat" && job.textKey) State.pendingText.delete(job.textKey);
      if (job.kind === "chat" && job.sig) {
        try { State.seen.delete(job.sig); } catch{}
      }
      if (isValid(job.row) && job.row.__lctSig === job.sig) {
        injectError(job.row, job.sig, String(error || "unknown_error").slice(0, 120));
      }
      log("failed: " + String(error).slice(0, 80));
    }
    finishJob();
  }

  function finishJob() {
    State.activeRequests = Math.max(0, State.activeRequests - 1);
    pumpQueue();
  }

  function trimCache() {
    while (State.cache.size > CACHE_LIMIT) {
      const firstKey = State.cache.keys().next().value;
      if (firstKey === undefined) break;
      State.cache.delete(firstKey);
    }
  }

  // ---- 聊天日志(按比赛 ID 划分,经桥写入本地 logs/chat/) ----

  // 最近完整日志去重缓存:文本 -> { t, isOwn }(剔除 HUD 重复行与挂起条目的重复记录)
  function pruneRecentLogs() {
    if (!State.recentLogs || State.recentLogs.size === 0) return;
    const cutoff = nowMs() - LOG_DEDUP_WINDOW_MS;
    const keys = [];
    const it = State.recentLogs.keys();
    let k = it.next();
    while (!k.done) {
      keys.push(k.value);
      k = it.next();
    }
    for (let i = 0; i < keys.length; i += 1) {
      const rec = State.recentLogs.get(keys[i]);
      if (!rec || rec.t < cutoff) State.recentLogs.delete(keys[i]);
    }
  }

  function recentLogHit(text, isOwn, sender) {
    pruneRecentLogs();
    const t = String(text || "").trim();
    if (!t) return false;
    const rec = State.recentLogs.get(t);
    if (!rec) return false;
    if (rec.isOwn !== !!isOwn) return false;
    // 已落盘的是 <unknown> 兜底条目:不算完整行,不能拦住晚到的带 sender 完整行
    if (sender && sender !== UNKNOWN_NAME && !rec.sender) return false;
    if (sender && sender !== UNKNOWN_NAME && rec.sender && rec.sender !== sender) return false;
    return nowMs() - rec.t <= LOG_DEDUP_WINDOW_MS;
  }

  function rememberRecentLog(text, isOwn, sender) {
    pruneRecentLogs();
    const t = String(text || "").trim();
    if (!t) return;
    State.recentLogs.set(t, { t: nowMs(), isOwn: !!isOwn, sender: String(sender || "") });
    if (State.recentLogs.size > LOG_DEDUP_LIMIT) {
      const firstKey = State.recentLogs.keys().next().value;
      if (firstKey !== undefined) State.recentLogs.delete(firstKey);
    }
  }

  // 快速发言文本归一化:去多余空白 + 去尾部感叹号/问号等标点。
  // 气泡与左下聊天行对同一消息的文本略有差异(如 "撤退" vs "撤退!"),归一化后按同一条处理。
  function normalizeQuickText(text) {
    return String(text || "").replace(/\s+/g, " ").replace(/[！!？?。，,．.、]+$/g, "").trim().toLowerCase();
  }

  // 记录一条已知 sender 的完整行(供后续 HUD 气泡/未知行回填 sender)
  function rememberRecentRow(entry) {
    const sender = String(entry.sender || "").trim();
    if (!sender || sender === UNKNOWN_NAME) return;
    const norm = normalizeQuickText(entry.text);
    if (!norm) return;
    const cutoff = nowMs() - HUD_SENDER_MATCH_MS;
    while (State.recentRows.length && State.recentRows[0].t < cutoff) State.recentRows.shift();
    State.recentRows.push({
      norm: norm,
      sender: sender,
      hero: String(entry.hero || ""),
      heroId: String(entry.heroId || ""),
      steamid: String(entry.steamid || ""),
      isOwn: !!entry.isOwn,
      channel: String(entry.channel || ""),
      t: nowMs(),
    });
    if (State.recentRows.length > RECENT_ROWS_LIMIT) {
      State.recentRows.splice(0, State.recentRows.length - RECENT_ROWS_LIMIT);
    }
  }

  // 在最近完整行中找同文本(归一化)的已知 sender;isOwn 一致者优先
  function matchKnownSender(record) {
    const norm = normalizeQuickText(record.text);
    if (!norm) return null;
    const cutoff = nowMs() - HUD_SENDER_MATCH_MS;
    let best = null;
    for (let i = State.recentRows.length - 1; i >= 0; i -= 1) {
      const r = State.recentRows[i];
      if (r.t < cutoff) continue;
      if (r.norm !== norm) continue;
      if (!best) best = r;
      else if (best.isOwn !== !!record.isOwn && r.isOwn === !!record.isOwn) best = r;
    }
    return best;
  }

  // 最近完整行中是否已存在同文本(归一化)同 sender 的行(用于跳过重复落盘)
  function recentRowHit(record) {
    const norm = normalizeQuickText(record.text);
    if (!norm) return false;
    const cutoff = nowMs() - HUD_SENDER_MATCH_MS;
    const sender = String(record.sender || "");
    // <unknown> 按通配处理:占位条目兜底落盘前检查时不要求 sender 一致
    const senderKey = (sender && sender !== UNKNOWN_NAME) ? sender : "";
    for (let i = State.recentRows.length - 1; i >= 0; i -= 1) {
      const r = State.recentRows[i];
      if (r.t < cutoff) continue;
      if (r.norm !== norm) continue;
      if (r.isOwn !== !!record.isOwn) continue;
      if (senderKey && r.sender && senderKey !== r.sender) continue;
      return true;
    }
    return false;
  }

  // HUD 占位被完整行顶掉后的长窗口去重:同一文本的 HUD 副本行在窗口内不再挂起,
  // 避免 15s 去重窗口过期后 HUD 行仍留在 DOM 被重扫,又生成 <unknown> 重复条目
  function pruneHudSatisfied() {
    if (!State.hudSatisfied || State.hudSatisfied.size === 0) return;
    const cutoff = nowMs() - HUD_SATISFIED_WINDOW_MS;
    const keys = [];
    const it = State.hudSatisfied.keys();
    let k = it.next();
    while (!k.done) { keys.push(k.value); k = it.next(); }
    for (let i = 0; i < keys.length; i += 1) {
      if (State.hudSatisfied.get(keys[i]) < cutoff) State.hudSatisfied.delete(keys[i]);
    }
  }

  function hudSatisfiedHit(text, isOwn) {
    pruneHudSatisfied();
    const key = normalizeQuickText(text) + "\x00" + (isOwn ? "1" : "0");
    const t = State.hudSatisfied && State.hudSatisfied.get(key);
    if (!t) return false;
    return nowMs() - t <= HUD_SATISFIED_WINDOW_MS;
  }

  function hudSatisfiedRemember(text, isOwn) {
    pruneHudSatisfied();
    const key = normalizeQuickText(text) + "\x00" + (isOwn ? "1" : "0");
    if (!key || key.charAt(0) === "\x00") return;
    State.hudSatisfied.set(key, nowMs());
    if (State.hudSatisfied.size > LOG_DEDUP_LIMIT) {
      const firstKey = State.hudSatisfied.keys().next().value;
      if (firstKey !== undefined) State.hudSatisfied.delete(firstKey);
    }
  }

  // 挂起条目键:文本+是否自己+发送者
  // 发送者参与键:不同人说的同一句话各自留档,不会被合并漏记;
  // HUD 顶栏行无发送者,统一按空串,便于左下聊天完整行到达时顶掉同文本的 HUD 占位。
  function pendingKey(text, isOwn, sender) {
    const s = String(sender || "");
    return String(text || "").trim() + "\x00" + (isOwn ? "1" : "0") + "\x00" + (s === UNKNOWN_NAME ? "" : s);
  }

  // 是否存在同文本同归属的挂起条目(不看发送者:HUD 顶栏行是左下行的重复展示,
  // 任意发送者的同文本挂起都视为同一消息的副本)
  function pendingExists(text, isOwn) {
    const wantText = String(text || "").trim();
    const wantOwn = isOwn ? "1" : "0";
    for (const k of Object.keys(State.pendingLogs)) {
      const parts = k.split("\x00");
      if ((parts[0] || "") === wantText && (parts[1] || "0") === wantOwn) return true;
    }
    return false;
  }

  function buildLogEntry(record) {
    const kind = record.quick ? "quick" : (record.hud ? "hud" : (record.lobby ? "lobby" : "chat"));
    return {
      t: new Date().toISOString(),
      kind: kind,
      sender: resolveSender(record),
      hero: resolveHero(record),
      heroId: resolveHeroId(record),
      steamid: resolveSteamId(record),
      channel: String(record.channel || ""),
      isOwn: !!record.isOwn,
      text: String(record.text || "").slice(0, 2000),
    };
  }


  // 挂起一条字段未填充完整的记录:等完整版到达后丢弃,或超时后兜底落盘(不丢消息)
  // 重复扫描同一行时不刷新首次挂起时间,避免持续重扫导致永不落盘。
  // 键含发送者:不同发送者的同文本互不覆盖,各自留档;
  // 同发送者合并,空占位(HUD 副本/未补全行)被带名字的完整行顶掉时继承挂起时间。
  function deferLog(record) {
    const entry = buildLogEntry(record);
    const key = pendingKey(entry.text, entry.isOwn, entry.sender);
    const senderPart = key.slice(key.lastIndexOf("\x00") + 1);
    let t = nowMs();
    for (const k of Object.keys(State.pendingLogs)) {
      const existing = State.pendingLogs[k];
      if (!existing) continue;
      const parts = k.split("\x00");
      if ((parts[0] || "") !== entry.text) continue;
      if ((parts[1] || "0") !== (entry.isOwn ? "1" : "0")) continue;
      const otherPart = parts[2] || "";
      if (otherPart === senderPart || !otherPart) {
        t = existing.t || t;
        delete State.pendingLogs[k];
      }
      // 两个都有名字且不同:不同玩家的同文本,各自留档,不合并。
    }
    State.pendingLogs[key] = { entry: entry, t: t };
  }

  // 清掉挂起条目:精确键(文本+是否自己+发送者),外加同文本的空发送者占位键
  // (HUD 副本/未补全行),避免完整行落盘后 HUD 占位超时又补一条重复。
  function dropPending(text, isOwn, sender) {
    const keys = [pendingKey(text, isOwn, sender)];
    const placeholder = pendingKey(text, isOwn, "");
    if (keys[0] !== placeholder) keys.push(placeholder);
    let removed = false;
    for (let i = 0; i < keys.length; i += 1) {
      if (State.pendingLogs[keys[i]]) {
        delete State.pendingLogs[keys[i]];
        removed = true;
      }
    }
    // 占位被完整行顶掉:登记长窗口去重,防止同一 HUD/未补全行超时后重扫再次挂起
    if (removed) hudSatisfiedRemember(text, isOwn);
  }

  // 挂起超过等待窗口的记录兜底落盘(此时通常已无完整版,宁留 <unknown> 不漏消息)
  // 兜底条目不写入 recentLogs:HUD 去重只针对"已有完整普通记录"的重复行,
  // 避免把 HUD-only 快速指令的不同次触发误去重
  function flushPendingLogs() {
    const cutoff = nowMs() - PENDING_LOG_TIMEOUT_MS;
    for (const key of Object.keys(State.pendingLogs)) {
      const item = State.pendingLogs[key];
      if (item && item.t <= cutoff) {
        // 兜底落盘前再查一次:完整行已到(同文本,占位 sender 未知按通配)
        // -> 丢弃占位,避免 <unknown> 与完整行重复
        if (recentRowHit(item.entry) || recentLogHit(item.entry.text, item.entry.isOwn, item.entry.sender)) {
          delete State.pendingLogs[key];
          continue;
        }
        State.logBuffer.push(item.entry);
        emitOverlayChat(item.entry); // 兜底落档同样走悬浮窗通道
        delete State.pendingLogs[key];
      }
    }
  }

  function pushEntry(entry) {
    State.logBuffer.push(entry);
    // 悬浮窗通道:既是聊天日志的唯一落档点(已去重、sender 已解析),也在这里打一行
    // 带标记的日志给桥端 tail,避免在扫描热路径上重复做一次去重。
    emitOverlayChat(entry);
    rememberRecentLog(entry.text, entry.isOwn, entry.sender);
    rememberRecentRow(entry);
    if (State.logBuffer.length >= 30) flushChatLog();
    else if (!State.logFlushing) {
      State.logFlushing = true;
      $.Schedule(3.0, flushChatLog);
    }
  }

  function pushChatLog(record) {
    if (State.cfg && State.cfg.chatLog === false) return;
    const text = String(record.text || "").slice(0, 2000);
    if (!text) return;
    let sender = String(record.sender || "").trim();

    // HUD 顶栏行是左下聊天行的重复展示:
    // - 同文本最近已有完整记录 -> 跳过,避免 <unknown>/hud 重复条目
    // - 气泡行无 sender:先用最近完整行(归一化文本)回填 sender/hero/steamid,
    //   回填后若同文本已记录则不再重复落盘
    // - 已挂起同文本 -> 跳过(等完整版或超时兜底)
    // - 否则挂起等待补全,避免与晚到的完整普通行重复
    if (record.hud) {
      if (recentLogHit(text, record.isOwn)) return;
      if (hudSatisfiedHit(text, record.isOwn)) return;
      if (!sender || sender === UNKNOWN_NAME) {
        const known = matchKnownSender(record);
        if (known) {
          record = Object.assign({}, record, {
            sender: known.sender,
            isOwn: record.isOwn || known.isOwn,
            channel: (known.channel && record.channel === "hud") ? known.channel : record.channel,
            hero: record.hero || known.hero,
            heroId: record.heroId || known.heroId,
            steamid: record.steamid || known.steamid,
          });
          sender = String(record.sender || "");
        }
      }
      // 自己的 HUD 消息:补本地玩家昵称,让英雄/SteamID 能按昵称解析
      // (仅 isOwn 时补;他人消息补本地昵称会造成错误归属)
      if (record.isOwn && (!sender || sender === UNKNOWN_NAME)) {
        const ownName = localPlayerName();
        if (ownName) record = Object.assign({}, record, { sender: ownName });
      }
      // 已由完整行记录过(同一消息) -> 跳过气泡副本
      if (recentRowHit(record)) return;
      if (pendingExists(text, record.isOwn)) return;
      deferLog(record);
      return;
    }

    // 普通行尚未填充完整(sender 为空):先按文本回填已知 sender,再挂起等字段就绪,
    // 避免先落 <unknown> 再补完整行的重复。后续扫描同一行会继续更新挂起条目;
    // 超时由 flushPendingLogs 兜底落盘。
    // (英雄/SteamID 当前版本无法解析,身份字段就绪后由完整记录路径落盘)
    if (!sender || sender === UNKNOWN_NAME) {
      const known = matchKnownSender(record);
      if (known) {
        record = Object.assign({}, record, {
          sender: known.sender,
          isOwn: record.isOwn || known.isOwn,
          channel: record.channel || known.channel,
          hero: record.hero || known.hero,
          heroId: record.heroId || known.heroId,
          steamid: record.steamid || known.steamid,
        });
        sender = String(record.sender || "");
      }
    }
    // 自己的普通行消息也补本地昵称(HUD 分支之外;他人消息补本地昵称会造成错误归属)
    if (record.isOwn && (!sender || sender === UNKNOWN_NAME)) {
      const ownName = localPlayerName();
      if (ownName) record = Object.assign({}, record, { sender: ownName });
    }

    if (!sender || sender === UNKNOWN_NAME) {
      deferLog(record);
      return;
    }
    // 同一消息在多个容器各有一条行(左下/顶栏/气泡):同文本同 sender 最近已落盘则跳过
    if (recentLogHit(text, record.isOwn, sender)) return;
    dropPending(text, record.isOwn, sender);
    pushEntry(buildLogEntry(record));
  }

  function flushChatLog() {
    State.logFlushing = false;
    flushPendingLogs(); // 超时的挂起条目先兜底进缓冲,一并发送
    // 按时间排序:挂起条目超时兜底会打乱顺序(先记录的占位可能晚于后记录的完整行落盘)
    State.logBuffer.sort(function (a, b) {
      const ta = String(a.t || "");
      const tb = String(b.t || "");
      return ta < tb ? -1 : ta > tb ? 1 : 0;
    });
    const lines = State.logBuffer.splice(0, 50);
    if (!lines.length) return;
    // 刻意**不再**把这些消息记录 POST 给桥:桥端已经从 [LCT-CHAT] 通道(tail console.log)
    // 把每条聊天写进 logs/chat 了,这里的内容完全重复。而 BTIPC 位信道是 10 字节/轮,
    // 一条消息(~200B)要 20 帧 ≈ 13s —— 挂在单槽队列上会把翻译彻底饿死(实测踩过)。
    // 身份/roster 记录仍走 bridgePost("log")(见 probeSteamIdRoster 附近):
    // 那些字段 [LCT-CHAT] 带不了,且频率很低。
  }

  // ---- 桥健康探测 + 状态渲染 ----
  // 起因(实测): healthCheck 只在启动时跑过一次,而当时 `op=health` 在桥端**并不存在** ——
  // 那行 `op=health\n{}` 落进了"裸文本"分支,被当成待翻译文本发出去;回来的是一段译文,
  // JSON.parse 必然失败,于是「桥状态」开局被写成"不可用(游戏已移除 HTTP)"后再也没更新过。
  // 现在状态有两个来源:①每次真实 BTIPC 传输的结果(见 BTIPC 的 settleOk/settleFail)
  // ②打开设置面板时主动探一次。
  // 注意:health 与翻译共用串行队列;队列忙时跳过本次 ping,避免 health 阻塞发消息/测试
  function healthCheck() {
    if (State.queue.length > 0 || State.pending) return;
    bridgePost("health", {}, function (res) {
      if (res && res.ok) {
        if (!State.bridgeUp) log("bridge online (health)");
        State.bridgeUp = true;
        State.bridgeProvider = res.provider || "";
        State.bridgeVersion = res.version || "";
        State.bridgeLastError = "";
        State.bridgeOfflineSince = 0;
        State.panelFailStreak = 0;
        State.panelResetLevel = 0;
        State.panelWarned = false;
      } else {
        State.bridgeUp = false;
        State.bridgeLastError = String((res && res.error) || "offline").slice(0, 60);
        if (!State.bridgeOfflineSince) {
          State.bridgeOfflineSince = nowMs();
          log("bridge unreachable (health): " + State.bridgeLastError);
          setStatus("翻译通道不可用:桥未响应(" + State.bridgeLastError + ")");
        }
      }
      refreshBridgeStatus();
    });
  }

  // 桥状态文案。数据来自真实流量,所以在面板打开前就已经是最新的。
  function bridgeStatusText() {
    if (State.bridgeUp) {
      let s = "在线 · 服务商 " + (State.bridgeProvider || State.cfg.provider || "bing");
      if (State.bridgeVersion) s += " · 桥 v" + State.bridgeVersion;
      return s;
    }
    const why = State.bridgeLastError ? bridgeErrorText(State.bridgeLastError) : "尚未连上";
    return "不在线 · " + why;
  }

  // 把 BTIPC 的错误码翻译成人话(原来的文案写死了"游戏已移除 HTTP",那是早已不成立的旧结论)
  function bridgeErrorText(kind) {
    const k = String(kind || "");
    if (k === "bridge_down") return "桥进程没在跑(或 console.log 未被读到)";
    if (k === "crc_dead") return "连续校验失败,通道不稳";
    if (k === "timeout") return "桥响应超时";
    if (k === "dispatch_threw") return "分发异常";
    if (k === "offline") return "桥未启动";
    return k || "未知原因";
  }

  function refreshBridgeStatus() {
    setBridgeStatus(bridgeStatusText());
  }

  function setBridgeStatus(text) {
    const label = findChild(getRoot(), "LCTBridgeStatus");
    if (label) {
      try {
        label.text = "桥状态: " + String(text || "");
      } catch{}
    }
    // 状态灯:绿=在线 / 红=已知错误 / 灰=尚未连上
    const dot = findChild(getRoot(), "LCTBridgeDot");
    if (dot) {
      let color = "#6b7684";
      if (State.bridgeUp) color = "#7fd8a8";
      else if (State.bridgeLastError) color = "#e0755f";
      try { dot.style.color = color; } catch{}
    }
  }

  // ================= 聊天扫描 =================

  function resolveChatMessages() {
    const root = getRoot();
    if (!root) return null;
    if (!isValid(State.chat)) State.chat = findChild(root, CHAT_ROOT_ID);
    const chat = State.chat;
    const messages = findChild(chat, CHAT_MESSAGES_ID) || findChild(root, CHAT_MESSAGES_ID);
    if (isValid(messages) && messages !== State.messages) {
      State.messages = messages;
      State.scannedCount = 0;
    }
    if (isValid(State.messages) && !State.bootLogged) {
      State.bootLogged = true;
      log("loaded v" + VERSION + "; watching ChatMessages");
    }
    return isValid(State.messages) ? State.messages : null;
  }

  // 回收复用清理:聊天行被游戏复用时,清除本 mod 残留(旧译文标签 + 原文折叠样式)
  function resetRowModState(row) {
    try {
      const contents = findChild(row, MESSAGE_CONTENTS_ID);
      if (contents && contents.style) {
        contents.style.visibility = "visible";
      }
    } catch{}
    // 收集译文标签所在容器(普通行:MessageBody;HUD 行:MessageContents)
    const containers = [];
    const body = findClass(row, MESSAGE_BODY_CLASS);
    if (isValid(body)) containers.push(body);
    const contents = findChild(row, MESSAGE_CONTENTS_ID);
    if (isValid(contents)) containers.push(contents);
    const bubble = findClass(row, HUD_BUBBLE_CLASS);
    if (isValid(bubble)) containers.push(bubble);
    containers.push(row);
    for (const container of containers) {
      if (!isValid(container)) continue;
      const count = childCount(container);
      for (let i = count - 1; i >= 0; i -= 1) {
        const child = childAt(container, i);
        if (!isValid(child)) continue;
        if (!hasClass(child, TRANS_LABEL_CLASS) && !hasClass(child, TRANS_LABEL_HUD_CLASS) && !hasClass(child, TRANS_LABEL_LOBBY_CLASS)) continue;
        try {
          child.DeleteAsync(0);
        } catch{
          try {
            child.RemoveAndDeleteChildren();
          } catch{}
        }
      }
    }
  }

  function processRow(row) {
    if (!isValid(row)) return false;
    const record = readMessageRow(row);
    if (!record) return false;
    if (record.isOwn && record.sender && record.sender !== UNKNOWN_NAME) State.selfName = String(record.sender).trim();
    if (!record.hud) logRowIdentityDiagnostic(row, record);
    const sig = makeSignature(record);
    const textKey = translationTextKey(record.text);

    // 已处理过的行:若签名变化说明被回收复用,重置处理状态
    const prevSig = row.__lctSig;
    if (row.__lctProcessed && prevSig === sig) {
      const skipTranslation = shouldSkip(record);
      const cachedText = skipTranslation ? null : State.textCache.get(textKey);
      if (cachedText) { injectTranslation(row, sig, cachedText.translation); return false; }
      // 已处理过的行如果还有挂起日志(等字段补全),继续尝试补齐。
      if (State.pendingLogs && State.pendingLogs[pendingKey(record.text, record.isOwn, record.sender)]) {
        pushChatLog(record);
      }
      if (!skipTranslation) addPendingTextAlias(textKey, row, sig, record);
      // 尝试从缓存恢复译文(聊天滚动回收场景)
      if (State.cache.has(sig)) restoreFromCache(row, sig);
      return false;
    }
    if (prevSig !== sig) {
      row.__lctProcessed = false;
      resetRowModState(row);
    }
    row.__lctSig = sig;
    row.__lctProcessed = true;

    const skipTranslation = shouldSkip(record);

    const cachedText = skipTranslation ? null : State.textCache.get(textKey);
    if (cachedText) {
      State.seen.add(sig);
      pushChatLog(record);
      injectTranslation(row, sig, cachedText.translation);
      return false;
    }
    if (!skipTranslation && State.pendingText.has(textKey)) {
      State.seen.add(sig);
      pushChatLog(record);
      addPendingTextAlias(textKey, row, sig, record);
      return false;
    }

    if (State.seen.has(sig)) {
      if (State.cache.has(sig)) restoreFromCache(row, sig);
      // 测试行:相同文本也强制重新翻译(seen 去重会吞掉重复测试)
      if (row.__lctTestForce) {
        State.seen.delete(sig);
        row.__lctTestForce = false;
      } else {
        return false;
      }
    }
    State.seen.add(sig);
    while (State.seen.size > SEEN_LIMIT) {
      const first = State.seen.values().next().value;
      if (first === undefined) break;
      State.seen.delete(first);
    }

    // 聊天日志采集(所有新消息都记,不随 shouldSkip 过滤——指令/自己的消息也要留档)
    pushChatLog(record);

    if (skipTranslation) return false;
    if (State.cache.has(sig)) {
      injectTranslation(row, sig, State.cache.get(sig).translation);
      return false;
    }
    enqueue(row, sig, record);
    return true;
  }

  function processRange(messages, start, end) {
    let touched = false;
    for (let i = Math.max(0, start); i < end; i += 1) {
      if (processRow(childAt(messages, i))) touched = true;
    }
    return touched;
  }

  function scanChatMessagesOnce() {
    const messages = resolveChatMessages();
    if (!messages) {
      State.messages = null;
      State.scannedCount = 0;
      return false;
    }
    const count = childCount(messages);
    if (count < State.scannedCount) State.scannedCount = 0; // 聊天清空/重建
    let touched = false;
    if (State.scannedCount === 0 && count > BOOTSTRAP_TAIL_SCAN_LIMIT) {
      touched = processRange(messages, count - BOOTSTRAP_TAIL_SCAN_LIMIT, count) || touched;
    } else {
      touched = processRange(messages, State.scannedCount, count) || touched;
    }
    State.scannedCount = count;
    // 低延迟:每次额外扫末尾几条(发送者名/内容可能延迟填充)
    touched = processRange(messages, Math.max(0, count - LOW_LATENCY_TAIL_SCAN_LIMIT), count) || touched;
    return touched;
  }

  // ================= 大厅聊天扫描(hudchat.vxml) =================
  // 大厅/组队聊天容器:ChatLinesPanel(旧版 hudchat 结构;当前版本若无此面板则静默跳过)
  function resolveLobbyMessages() {
    const root = getRoot();
    if (!root) return null;
    if (!isValid(State.lobbyMessages)) {
      State.lobbyMessages = findChild(root, CHAT_LINES_PANEL_ID);
      if (isValid(State.lobbyMessages)) {
        State.lobbyScanned = 0;
        log("watching lobby chat (ChatLinesPanel)");
      }
    }
    return isValid(State.lobbyMessages) ? State.lobbyMessages : null;
  }

  function scanLobbyOnce() {
    const messages = resolveLobbyMessages();
    if (!messages) return false;
    const count = childCount(messages);
    if (count < State.lobbyScanned) State.lobbyScanned = 0; // 清空/重建
    let touched = false;
    if (State.lobbyScanned === 0 && count > BOOTSTRAP_TAIL_SCAN_LIMIT) {
      touched = processRange(messages, count - BOOTSTRAP_TAIL_SCAN_LIMIT, count) || touched;
    } else {
      touched = processRange(messages, State.lobbyScanned, count) || touched;
    }
    State.lobbyScanned = count;
    touched = processRange(messages, Math.max(0, count - LOW_LATENCY_TAIL_SCAN_LIMIT), count) || touched;
    return touched;
  }

  // ================= HUD 顶栏聊天扫描(citadel_hud_top_bar_chat) =================

  // 解析 HUD 顶栏聊天的 Messages 容器(Team1Chat/Team2Chat 两个实例)
  // 注意:CitadelHudTopBarChat 是面板 type 不是 class,FindChildrenWithClassTraverse 找不到,
  // 必须用布局里写死的 id(Team1Chat/Team2Chat)查找,class 遍历仅作兜底。
  function resolveHudMessages() {
    const root = getRoot();
    if (!root) return;
    const found = [];
    const seen = new Set(); // 用 Set 去重(对象 key 会转 [object Object] 导致误判)
    const tryAdd = (chat) => {
      if (!isValid(chat) || seen.has(chat)) return;
      const messages = findChild(chat, HUD_MESSAGES_ID);
      if (isValid(messages)) { seen.add(chat); found.push(messages); }
    };
    // 主路径:固定 id(游戏布局写死)
    for (const id of HUD_CHAT_IDS) {
      tryAdd(findChild(root, id));
    }
    // 兜底:class 遍历(万一游戏改了 id)
    const chats = root.FindChildrenWithClassTraverse
      ? (() => { try { return root.FindChildrenWithClassTraverse(HUD_CHAT_CLASS) || []; } catch{ return []; } })()
      : [];
    for (const chat of chats) tryAdd(chat);
    // 面板树变化时重建列表(游戏可能动态增删顶栏聊天实例)
    let changed = found.length !== State.hudMessages.length;
    if (!changed) {
      for (let i = 0; i < found.length; i += 1) {
        if (found[i] !== State.hudMessages[i]) { changed = true; break; }
      }
    }
    if (changed) {
      State.hudMessages = found;
      State.hudScanned = found.map(() => 0);
      State.hudRowsLogged = false;
      // 每次面板树变化都打印(菜单 0 个 -> 进局 2 个,日志能明确看到发现时机)
      log("watching HUD top bar chat (" + found.length + ")");
    }
    // 首轮 resolve 若 0 个:打印诊断(根面板 id/class),仅一次避免刷屏
    if (found.length === 0 && !State.hudLogged) {
      State.hudLogged = true;
      let cls = "?";
      try { if (root.GetPanelClassList) cls = root.GetPanelClassList().join(","); } catch{}
      log("HUD chat not found yet: root=" + (root.id || "?") + " classes=[" + cls + "] (retrying each poll)");
    }
  }

  function scanHudTopBarOnce() {
    resolveHudMessages();
    let touched = false;
    let hudRowsSeen = false;
    for (let i = 0; i < State.hudMessages.length; i += 1) {
      const messages = State.hudMessages[i];
      if (!isValid(messages)) continue;
      const count = childCount(messages);
      if (count > 0) hudRowsSeen = true;
      if (count < State.hudScanned[i]) State.hudScanned[i] = 0;
      const start = State.hudScanned[i];
      touched = processRange(messages, start, count) || touched;
      // 低延迟:每次额外扫末尾几条
      touched = processRange(messages, Math.max(0, count - LOW_LATENCY_TAIL_SCAN_LIMIT), count) || touched;
      State.hudScanned[i] = count;
    }
    // 每代容器首次见行打印一次,确认扫描循环存活且能看到 HUD 行
    if (hudRowsSeen && !State.hudRowsLogged) {
      State.hudRowsLogged = true;
      diagLog("hud scan: rows present (" + State.hudMessages.length + " containers)");
    }
    // linger:keep-alive + 驻留胶囊(独立 try/catch,失败不中断扫描循环)
    try { lingerHudRows(); } catch (e) { pollScanError("lingerHudRows", e); }
    try { sweepLingeringCapsules(); } catch (e) { pollScanError("sweepLingeringCapsules", e); }
    return touched;
  }

  function scanChatMessages() {
    try {
      refreshTopbarIdentity();
      pollSteamIdRoster();
      scanPostGameScoreboard();
      // 注意:两个扫描都必须执行,不能用 || 短路——
      // 左下角聊天有活动时 scanChatMessagesOnce() 返回 true 会跳过 HUD 扫描
      // 每个扫描独立 try/catch:单次异常不中断循环,并记录错误归属便于定位
      let pollHadError = false;
      let touchedChat = false;
      let touchedHud = false;
      let touchedLobby = false;
      try { touchedChat = scanChatMessagesOnce(); } catch (e) { pollHadError = true; pollScanError("scanChatMessagesOnce", e); }
      try { touchedHud = scanHudTopBarOnce(); } catch (e) { pollHadError = true; pollScanError("scanHudTopBarOnce", e); }
      try { touchedLobby = scanLobbyOnce(); } catch (e) { pollHadError = true; pollScanError("scanLobbyOnce", e); }
      const touched = touchedChat || touchedHud || touchedLobby;
      const hasWork = touched || State.queue.length > 0 || State.pending;
      if (!pollHadError && State.pollErrMsg) { // 本轮无错误才清除标记(否则节流被同轮清空抵消,每轮刷屏)
        State.pollErrMsg = "";
        State.pollErrCount = 0;
      }
      $.Schedule(hasWork ? FAST_POLL_SECONDS : SLOW_POLL_SECONDS, scanChatMessages);
    } catch (e) {
      pollScanError("scanChatMessages", e);
      $.Schedule(SLOW_POLL_SECONDS, scanChatMessages); // 兑底:循环永不因异常中断
    }
  }

  function pollScanError(where, e) {
    const msg = String((e && e.message) || e);
    State.pollErrCount = (State.pollErrCount || 0) + 1;
    if (State.pollErrMsg !== msg) {
      State.pollErrMsg = msg;
      diagLog("poll error in " + where + ": " + msg);
      log("poll error in " + where + ": " + msg + " (loop kept alive)");
    } else if (State.pollErrCount % 20 === 1) {
      diagLog("poll error (x" + State.pollErrCount + ") in " + where + ": " + msg);
    }
  }


  // !lcttest 测试命令:向 HUD 顶栏聊天注入一条构造消息(与真实行同构),
  // 走正常扫描+翻译流程。无队友/无 bot 时验证 HUD 通路的唯一手段。
  function injectHudTestMessage(text) {
    try {
      resolveHudMessages();
      if (State.hudMessages.length === 0) {
        log("HUD test: no HUD chat container found yet (in-match?)");
        return;
      }
      const container = State.hudMessages[0]; // Team1Chat 的 Messages
      const row = $.CreatePanel("Panel", container, "LCTTestRow" + nowMs());
      row.AddClass("ChatMessage");
      const contents = $.CreatePanel("Panel", row, "MessageContents");
      const bubble = $.CreatePanel("Panel", contents, "");
      bubble.AddClass("ChatBubble");
      const tc = $.CreatePanel("Panel", bubble, "");
      tc.AddClass("TextContainer");
      const textPanel = $.CreatePanel("Label", tc, "MessageText");
      textPanel.text = String(text);
      row.__lctTestForce = true; // 每次测试都强制重新翻译(不被 seen 去重吞掉)
      log("HUD test: injected '" + String(text).slice(0, 40) + "' into HUD chat (" + State.hudMessages.length + " containers)");
      // 关键:行可能被游戏 1 秒内清理,立即同步扫描一次抢在清理前发出翻译请求
      try { scanHudTopBarOnce(); } catch (e) { log("HUD test: immediate scan failed: " + (e && e.message ? e.message : String(e))); }
      // 诊断:1s/3s 后检查行是否存活、可见性、是否已注入译文(定位行被删/隐藏/翻译时序问题)
      const checkRow = row;
      $.Schedule(1.0, function () {
        if (!isValid(checkRow)) { log("HUD test: row GONE at 1s"); return; }
        let vis = "?";
        try { vis = String(checkRow.style.visibility); } catch{}
        let expired = false;
        try { expired = checkRow.BHasClass("Expired"); } catch{}
        const hasLabel = findClass(checkRow, TRANS_LABEL_HUD_CLASS);
        log("HUD test: row alive@1s vis=" + vis + " expired=" + expired + " label=" + (hasLabel ? "yes" : "no"));
      });
      $.Schedule(3.0, function () {
        if (!isValid(checkRow)) { log("HUD test: row GONE at 3s"); return; }
        let vis = "?";
        try { vis = String(checkRow.style.visibility); } catch{}
        const hasLabel = findClass(checkRow, TRANS_LABEL_HUD_CLASS);
        log("HUD test: row alive@3s vis=" + vis + " label=" + (hasLabel ? "yes" : "no"));
      });
    } catch (e) {
      log("HUD test failed: " + (e && e.message ? e.message : String(e)));
    }
  }

  // ================= 发送接管(命令 / 发送前翻译) =================

  // 触发原版发送:派发 CitadelChatInputSubmitted 事件,必须传入输入面板参数
  // (DLCT/poker 同款机制;传 null 原版处理器不会发送)
  function submitEventName() {
    try {
      if (findChild(getRoot(), CHAT_LINES_PANEL_ID)) return "CitadelChatTextSubmitted";
    } catch{}
    return "CitadelChatInputSubmitted";
  }

  function triggerStockSubmit(input) {
    try {
      if (!input || !input.text) input = State.input || findChild(getRoot(), CHAT_INPUT_ID);
      if (!input) return;
      $.DispatchEvent(submitEventName(), input);
    } catch (e) {
      log("submit dispatch failed: " + (e && e.message ? e.message : String(e)));
    }
  }

  // ================= 单条消息发送语言覆盖 =================
  // 聊天框里直接写 `//sd 俄语 正文` 或 `//ru 正文`,只让这一条按指定语言发出(仅发译文)。
  // 桥端 runTranslate 的 targetLanguage 本来就是逐请求传入,所以这里只做解析与透传。
  const LANG_ALIASES = {
    "zh": "zh-Hans", "zh-hans": "zh-Hans", "zh-cn": "zh-Hans", "cn": "zh-Hans", "chinese": "zh-Hans",
    "中文": "zh-Hans", "汉语": "zh-Hans", "简体": "zh-Hans", "简体中文": "zh-Hans",
    "zh-hant": "zh-Hant", "zh-tw": "zh-Hant", "tw": "zh-Hant",
    "繁体": "zh-Hant", "繁体中文": "zh-Hant",
    "en": "en", "english": "en", "英语": "en", "英文": "en",
    "ja": "ja", "japanese": "ja", "日语": "ja", "日文": "ja",
    "ko": "ko", "korean": "ko", "韩语": "ko", "韩文": "ko",
    "ru": "ru", "russian": "ru", "俄语": "ru", "俄文": "ru",
    "fr": "fr", "french": "fr", "法语": "fr", "法文": "fr",
    "de": "de", "german": "de", "德语": "de", "德文": "de",
    "es": "es", "spanish": "es", "西语": "es", "西班牙语": "es",
    "pt": "pt", "portuguese": "pt", "葡语": "pt", "葡萄牙语": "pt",
    "it": "it", "italian": "it", "意语": "it", "意大利语": "it",
    "pl": "pl", "polish": "pl", "波兰语": "pl",
    "uk": "uk", "ukrainian": "uk", "乌克兰语": "uk",
    "ar": "ar", "arabic": "ar", "阿拉伯语": "ar",
    "tr": "tr", "turkish": "tr", "土耳其语": "tr",
    "th": "th", "thai": "th", "泰语": "th",
    "vi": "vi", "vietnamese": "vi", "越南语": "vi",
    "id": "id", "indonesian": "id", "印尼语": "id",
  };

  function langFromToken(token) {
    return LANG_ALIASES[String(token || "").toLowerCase()] || null;
  }

  // 返回 { target, body } | { error } | null(不是语言指令,按普通聊天处理)
  function parseLangOverride(text) {
    const s = String(text || "").trim();
    if (s.indexOf("//") !== 0) return null;
    const rest = s.slice(2);
    const sp = rest.search(/\s/);
    const first = (sp === -1 ? rest : rest.slice(0, sp)).toLowerCase();
    const afterFirst = sp === -1 ? "" : rest.slice(sp + 1).trim();
    // 显式形式 `//sd <语言> <正文>`:语言不认识时明确报错,不把前缀当正文发出去
    if (first === "sd") {
      const sp2 = afterFirst.search(/\s/);
      const langTok = (sp2 === -1 ? afterFirst : afterFirst.slice(0, sp2)).toLowerCase();
      const body = sp2 === -1 ? "" : afterFirst.slice(sp2 + 1).trim();
      if (!langTok) return { error: "用法: //sd <语言> <正文>" };
      const target = langFromToken(langTok);
      if (!target) return { error: "未知语言: " + langTok };
      if (!body) return { error: "缺少正文: //sd " + langTok + " <正文>" };
      return { target: target, body: body };
    }
    // 短形式 `//ru <正文>`:命中语言别名 → 按该语言发;未知 token → 按设置页的方式翻译正文
    const target = langFromToken(first);
    if (!target) {
      if (!afterFirst) return null; // 只有 `//xxx`、没有正文:当普通聊天原样发
      return { useSettings: true, body: afterFirst };
    }
    return { target: target, body: afterFirst };
  }

  function clearInput() {
    try {
      const input = State.input || findChild(getRoot(), CHAT_INPUT_ID);
      if (input) input.text = "";
    } catch{}
  }

  // 统一提交处理;带防重(函数调用 + 事件监听双通道可能同时触发)
  function handleChatSubmit(input) {
    const now = nowMs();
    if (State.lastSubmitAt && now - State.lastSubmitAt < 150) return;
    State.lastSubmitAt = now;

    if (!input || typeof input.text !== "string") {
      input = State.input || findChild(getRoot(), CHAT_INPUT_ID);
    }
    if (!input) return;
    State.input = input;

    const raw = safeText(input);
    const trimmed = String(raw).trim();
    if (!trimmed) return;

    // 设置面板开关(只认 /tr)。
    const cmd = trimmed.toLowerCase();
    if (cmd === "/tr") {
      log("cmd: " + cmd + " -> toggle settings panel");
      LCTToggleSettings();
      clearInput();
      return;
    }

    // !lcttest 测试命令:向 HUD 顶栏聊天注入一条英文消息(不真实发送)
    // 用途:无队友/无 bot 时验证 HUD 扫描+翻译通路;进训练场即可测
    if (trimmed === "!lcttest" || trimmed.indexOf("!lcttest ") === 0) {
      const testText = trimmed.length > 9 ? trimmed.slice(9).trim() : "hello can you push mid";
      injectHudTestMessage(testText);
      clearInput();
      return;
    }

    // 单条消息语言覆盖: //sd 俄语 正文 / //ru 正文(只影响这一条,且只发译文)
    const langOverride = parseLangOverride(trimmed);
    if (langOverride) {
      if (langOverride.error) {
        // 保留输入内容让用户改正,不发送:否则 `//sd 火星语 ...` 会整条发出去
        setStatus(langOverride.error);
        return;
      }
      const ovBody = String(langOverride.body).trim();
      const ovTarget = langOverride.target;
      // 翻译被关闭 / 桥已确认离线:发去掉前缀的正文,绝不把指令本身发出去
      if (State.cfg.enabled === false || (!State.bridgeUp && State.bridgeOfflineSince)) {
        setStatus(State.cfg.enabled === false ? "翻译已关闭,已按原文发送" : "翻译通道不可用,已按原文发送");
        clearInput();
        try { input.text = ovBody; } catch{}
        triggerStockSubmit(input);
        clearInput();
        return;
      }
      if (State.outgoingPending === ovBody) {
        log("lang override dedupe: same text pending, ignored: " + ovBody.slice(0, 40));
        return;
      }
      State.outgoingPending = ovBody;
      setOutgoingHint("翻译成 " + ovTarget + "…");
      clearInput();
      translateOutgoing(ovBody, function (translated, detected) {
        State.outgoingPending = null;
        setOutgoingHint("");
        const trText = String(translated || "").trim();
        if (!trText) {
          diagLog("outfail", "PANORAMA: lang override: translation unavailable (timeout/error), sending original body");
          setStatus("翻译不可用,已按原文发送");
        }
        // 覆盖语义固定为「只发译文」;原文已是目标语言时原样发送正文
        let send = (trText && !sameLanguage(detected, ovTarget)) ? trText : ovBody;
        const MAX_SEND_CHARS = 400;
        if (send.length > MAX_SEND_CHARS) send = send.slice(0, MAX_SEND_CHARS) + "…";
        if (send !== ovBody) setStatus("已按 " + ovTarget + " 发送: " + String(send).slice(0, 40));
        log("lang override " + ovTarget + " detected=" + (detected || "-") + " -> " + send.slice(0, 80));
        const cur = safeText(input);
        try { input.text = send; } catch{}
        triggerStockSubmit(input);
        if (cur !== "" && cur !== ovBody) {
          try { input.text = cur; } catch{}
        } else {
          clearInput();
        }
      }, ovTarget);
      return;
    }

    // //<未知 token> <正文>:按设置页的出站方式(off/translation/bilingual + 默认目标语言)
    // 翻译「正文」后发送,前缀本身绝不发进聊天。`useSettings` 只换掉要发送的文本,
    // 其余逻辑与普通回车完全一致。
    const outgoingText = (langOverride && langOverride.useSettings) ? String(langOverride.body).trim() : trimmed;

    // 发送前翻译(off=发原文 / translation=仅译文 / bilingual=原文|译文)
    // 若检测到消息已是目标语言(sameLanguage),则按原文发送,不做无用翻译
    const outgoingMode = State.cfg.outgoing || "off";
    // 用 diagLog(**会被桥记录**)而不是 log():log() 走的是 `[LCT]` 前缀,而桥只采集
    // `[diag] PANORAMA:`,所以 log() 的输出在 bridge.log 里完全看不到 ——
    // 上一轮就是因此把"没日志"误判成"没执行",这里必须走可采集的通道。
    diagLog("outgate", "PANORAMA: outgoing gate mode=" + outgoingMode +
      " enabled=" + (!!State.cfg.enabled) + " bridgeUp=" + (!!State.bridgeUp) +
      " offlineSince=" + (!!State.bridgeOfflineSince) +
      " prefixOverride=" + (outgoingText !== trimmed));
    if (State.cfg.enabled && outgoingMode !== "off" && outgoingText.charAt(0) !== "/") {
      // 已确认桥离线时不要卡着不发:否则按回车"没反应",而且 outgoingPending
      // 去重会把之后每一次回车全部吞掉(表现就是"打 hello 按回车发不出去")。
      // 离线状态下翻译本来就不可能成功,直接按原文发送。
      if (!State.bridgeUp && State.bridgeOfflineSince) {
        log("outgoing: bridge unreachable, sending original without waiting");
        setStatus("翻译通道不可用,已按原文发送");
        try { input.text = outgoingText; } catch{}
        triggerStockSubmit(input);
        return;
      }
      const outTarget = resolveOutgoingTarget();
      // 防重复发送:同一文本翻译中,重复按 Enter 直接忽略(避免队列积压发多条)
      // 不同文本则排队(前一文本的翻译结果已提交,不冲突)
      if (State.outgoingPending === outgoingText) {
        log("outgoing dedupe: same text pending, ignored: " + outgoingText.slice(0, 40));
        return;
      }
      State.outgoingPending = outgoingText;
      // 立即清空输入框:视觉反馈"已发送",不再误以为没发出去而重复按键
      clearInput();
      translateOutgoing(outgoingText, function (translated, detected) {
        State.outgoingPending = null;
        let send = outgoingText;
        if (translated && translated !== outgoingText && !sameLanguage(detected, outTarget)) {
          const trText = String(translated).trim();
          if (outgoingMode === "translation") send = trText;
          else if (outgoingMode === "bilingual") send = outgoingText + " | " + trText;
          // 超长消息保护:游戏聊天发送有长度上限,拼接过长会被截断/失败;
          // 优先保留原文,译文超限部分截断加省略号
          const MAX_SEND_CHARS = 400;
          if (send.length > MAX_SEND_CHARS) {
            if (outgoingMode === "bilingual") {
              const budget = Math.max(0, MAX_SEND_CHARS - outgoingText.length - 3);
              send = outgoingText + " | " + (trText.length > budget ? trText.slice(0, budget) + "…" : trText);
            } else {
              send = send.slice(0, MAX_SEND_CHARS) + "…";
            }
          }
          setStatus("已发送译文: " + String(send).slice(0, 40));
        } else if (!translated) {
          // 翻译不可用/超时:按原文发送,但必须留可采集的日志,否则用户看到原文会以为服务商坏了
          diagLog("outfail", "PANORAMA: outgoing: translation unavailable (timeout/error), sending original");
          setStatus("翻译不可用,已按原文发送");
        } else if (translated === outgoingText || sameLanguage(detected, outTarget)) {
          // 目标语言与原文相同(en->en 等):不发无用译文
          log("outgoing: no-op (detected=" + (detected || "unknown") + " == target), sending original");
          setStatus("原文已是目标语言,按原文发送");
        }
        log("outgoing mode=" + outgoingMode + " detected=" + (detected || "-") + " -> " + send.slice(0, 80));
        // 覆盖前先捕获当前输入框内容:若用户已输入新消息,不能丢失
        const cur = safeText(input);
        try {
          input.text = send;
        } catch{}
        triggerStockSubmit(input);
        if (cur !== "" && cur !== trimmed) {
          // 用户已输入新内容:恢复它,让用户自行提交
          try {
            input.text = cur;
          } catch{}
        } else {
          clearInput();
        }
      });
      return;
    }

    // 常规发送:确保文本就位后触发原版发送(与 DLCT commitChatText 行为一致)
    try {
      input.text = outgoingText;
    } catch{}
    triggerStockSubmit(input);
    clearInput();
  }

  function translateOutgoing(text, done, target) {
    // ⚠️ 这里原本有一道"直连不可用就必须存在 HTML 面板"的闸门:
    //     const usable = detectAsyncWebRequest() || !!ensurePanel();
    //     if (!usable) { done(null, null); return; }
    // 那是 2026/10/01 之前两条老通道(AsyncWebRequest / 隐藏 HTML 面板)的残留,
    // 而现在通道已换成 BTIPC,与面板毫无关系。留着它的后果是**每一次出站翻译都在这里被
    // 静默拦掉**:done(null,null) → 上层走"翻译不可用"分支 → 按原文发送。
    // 表现正是"发送前翻译没效果、发出去的是中文",且因为只 log() 而毫无痕迹。
    // (第六十七轮从 bridgePost 里清掉了同一道闸门,漏了这个副本。)
    enqueueOutgoing(text, done, target);
  }

  // ================= 设置面板 =================

  // 出站翻译的可见进度提示。位信道单程 2~4 秒,没有反馈用户会以为"按了没反应"而重复回车。
  // 标签在 chat.xml 的 ChatControls 里(输入框右侧);空文本时折叠,不占位。
  function setOutgoingHint(text) {
    const el = findChild(getRoot(), "LCTOutgoingHint");
    if (!el) return;
    try {
      el.text = text || "";
      el.style.visibility = text ? "visible" : "collapse";
    } catch{}
  }

  function setStatus(text) {
    const label = findChild(getRoot(), STATUS_LABEL_ID);
    if (label) {
      try {
        label.text = text || "";
      } catch{}
    }
  }

  // 把桥返回的配置应用到游戏侧 UI 状态(出站翻译/开关/服务商等;顺带记录各服务商 Key 状态)。
  // 供设置面板打开与游戏启动同步共用,保证 config.json 的手改配置能生效。
  // 用户显式设置过的字段(持久化在 lct_ui):桥 config.json 同步时不再覆盖这些字段,
  // 避免用户在 /tr 面板里的选择被 config.json 默认值(如 displayMode=bilingual)覆盖。
  function uiTouched(field) {
    const arr = State.cfg && State.cfg._userTouched;
    return Array.isArray(arr) && arr.indexOf(field) >= 0;
  }

  function applyBridgeUiConfig(c) {
    if (!c) return false;
    let changed = false;
    if (c.ui) {
      if (!uiTouched("displayMode") && typeof c.ui.displayMode === "string") { State.cfg.displayMode = c.ui.displayMode; changed = true; }
      if (!uiTouched("outgoing") && typeof c.ui.outgoing === "string") { State.cfg.outgoing = c.ui.outgoing; changed = true; }
      if (!uiTouched("outgoingTarget") && typeof c.ui.outgoingTarget === "string") { State.cfg.outgoingTarget = c.ui.outgoingTarget; changed = true; }
      if (!uiTouched("targetLanguage") && typeof c.ui.targetLanguage === "string") { State.cfg.targetLanguage = c.ui.targetLanguage; changed = true; }
      if (!uiTouched("enabled") && typeof c.ui.enabled === "boolean") { State.cfg.enabled = c.ui.enabled; changed = true; }
      if (!uiTouched("force") && typeof c.ui.force === "boolean") { State.cfg.force = c.ui.force; changed = true; }
      if (!uiTouched("provider") && typeof c.ui.provider === "string") { State.cfg.provider = c.ui.provider; changed = true; }
      if (!uiTouched("timeoutMs") && typeof c.ui.timeoutMs === "number") { State.cfg.timeoutMs = c.ui.timeoutMs; changed = true; }
      if (!uiTouched("hudLinger") && typeof c.ui.hudLinger === "boolean") { State.cfg.hudLinger = c.ui.hudLinger; changed = true; }
      if (!uiTouched("hudLingerSeconds") && Number.isFinite(Number(c.ui.hudLingerSeconds))) { State.cfg.hudLingerSeconds = Number(c.ui.hudLingerSeconds); changed = true; }
    }
    // op=ui 直接回 keys;保留旧形状(hasApiKey)的兼容分支,便于与 /api/v1/config 复用
    const k = c.keys || {};
    State.cfg._providerKeys = {
      microsoft: !!(k.microsoft || (c.microsoft && c.microsoft.hasApiKey)),
      openai: !!(k.openai || (c.openai && c.openai.hasApiKey)),
      deepl: !!(k.deepl || (c.deepl && c.deepl.hasApiKey)),
      google: !!(k.google || (c.google && c.google.hasApiKey)),
    };
    // v2.3.0 多端点摘要(op=ui 带 openaiRows):游戏内「服务商」页只读展示 + 调顺序/整行开关
    if (Array.isArray(c.openaiRows)) {
      State.cfg.openaiRows = c.openaiRows.map(function (r) {
        return { id: r.id, name: r.n, builtin: !!r.bc, k: r.k || 0, ke: r.ke || 0, on: !!r.on };
      });
      State.cfg._oaiTouched = false;
    }
    // https 面板通道能力由桥声明(证书存在 && https.enabled)。没声明就不探,
    // 保证"证书没装"的用户一条死请求都不发。
    if (typeof c.httpsPanel === "boolean") State.httpsCapable = c.httpsPanel;
    if (typeof c.httpsPort === "number" && c.httpsPort > 0) State.httpsPort = c.httpsPort;
    return changed;
  }

  // 启动时从桥同步 UI 设置(失败重试,避免桥尚未就绪时丢同步)。
  // ⚠️ 必须用 `op=ui`(小包,约 230B)**不能**用 `op=config`:整份 masked 配置 1312 字节
  // = 132 帧,超过协议 128 帧(1280B)上限,游戏侧永远收不到 —— 实测踩过这个坑,
  // 表现为 config.json 里明明写着 outgoing=translation,游戏却一直用默认的 off。
  function syncUiFromBridge(attempt) {
    bridgePost("ui", {}, function (res) {
      if (res && res.ok && res.ui) {
        const changed = applyBridgeUiConfig(res);
        if (changed) saveUiConfig();
        // 桥声明 https 就绪 → 探一次定生死(判死则整局留在 BTIPC)
        scheduleHttpsProbe();
      } else if (attempt < 3) {
        $.Schedule(5.0, function () { syncUiFromBridge(attempt + 1); });
      }
    });
  }

  function bridgePost(op, payload, done) {
    const data = encodeURIComponent(JSON.stringify(payload || {}));
    // 只走 BTIPC。原来这里还有一道"直连不可用就必须要 HTML 面板"的闸门,那是
    // 2026/10/01 之前两条老通道的残留 —— 面板通道已死,留着只会让桥任务被误拒。
    enqueueBridge(op, data, done);
  }

  // ================= 设置面板(从 v2.0.0 恢复,适配 BTIPC) =================
  // 面板的 XML 标记在 chat.xml(LCTSettingsPanel / LCTSettingsButton),这里只管逻辑。
  // 与 v2.0.0 的差别:
  //   1) 打开面板**不再**向桥读整份配置 —— `op=config` 的应答 1313 字节 = 132 帧,
  //      超过协议 128 帧上限收不到。UI 偏好在开机时已由 `op=ui`(254B)同步进 State.cfg,
  //      面板直接从内存回填,秒开。
  //   2) 保存走 `op=config` 的**写**路径,桥端只回 {"ok":true}(极小),所以能收到回执。
  //   3) 端点类字段(region/baseUrl/model/deeplEndpoint)为空时**不下发** ——
  //      下发空串会把已配好的端点清掉(applyMaskedUpdate 对空串是按需清空的语义)。
  // 常用开关用 `/tr` 或输入框右侧的「译」按钮打开。
  const SETTINGS_PANEL_ID = "LCTSettingsPanel";
  const SETTINGS_VISIBLE_CLASS = "LCTVisible";

  function markUiTouched(field) {
    if (!State.cfg) return;
    if (!Array.isArray(State.cfg._userTouched)) State.cfg._userTouched = [];
    if (State.cfg._userTouched.indexOf(field) < 0) State.cfg._userTouched.push(field);
  }

  function updateKeyStateLabel() {
    const label = findChild(getRoot(), "LCTKeyState");
    if (!label) return;
    const prov = State.cfg.provider || "bing";
    let text = "未配置";
    if (prov === "bing") text = "免 Key";
    else if ((State.cfg._providerKeys || {})[prov]) text = "已保存";
    try { label.text = text; } catch{}
    try {
      if (text === "未配置") label.AddClass("LCTPillOff");
      else label.RemoveClass("LCTPillOff");
    } catch{}
  }

  // 启动时从桥同步 config.json 的 UI 设置(失败重试,避免桥尚未就绪时丢同步)

  // 关键:面板可能被**实例化多份** —— chat.xml 同时用于 HUD 与大厅/主菜单时就会这样,
  // 而 FindChildTraverse 只返回第一个。若读写都落在实例 A、用户看到的却是实例 B,
  // 表现就是"值确实改了(保存读的也是 A,所以落盘是新值)但界面没变"。
  // 这里统计实例数与各自可见性,并把结果记进可采集的日志,一次就能判定。
  function settingsPanelInstances() {
    let all = null;
    try {
      const r = getRoot();
      if (r && typeof r.FindChildrenWithClassTraverse === "function") {
        all = r.FindChildrenWithClassTraverse("LCTSettingsPanel");
      }
    } catch{}
    if (!all || !all.length) {
      const one = findChild(getRoot(), SETTINGS_PANEL_ID);
      return one ? [one] : [];
    }
    const out = [];
    for (let i = 0; i < all.length; i += 1) {
      if (isValid(all[i])) out.push(all[i]);
    }
    return out;
  }

  // 面板尺寸/位置/父容器尺寸一次性写入诊断日志 —— 之前"面板偏下/被裁"只能靠截图反推宿主盒子大小
  function logPanelGeometry(tag, panel) {
    try {
      const bits = [];
      bits.push("self=" + (panel.actuallayoutwidth || "?") + "x" + (panel.actuallayoutheight || "?"));
      let par = null;
      try { par = panel.GetParent ? panel.GetParent() : null; } catch{}
      const parOk = !!(par && isValid(par));
      bits.push("par=" + (parOk ? (panelIdOf(par) || String(par.paneltype || "?")) : "none"));
      if (parOk) bits.push("parSize=" + (par.actuallayoutwidth || "?") + "x" + (par.actuallayoutheight || "?"));
      try {
        const top = getRoot();
        if (isValid(top)) bits.push("rootSize=" + (top.actuallayoutwidth || "?") + "x" + (top.actuallayoutheight || "?"));
      } catch{}
      if (typeof panel.GetPositionWithinWindow === "function") {
        const p = panel.GetPositionWithinWindow();
        bits.push("win=" + Math.round(p.x) + "," + Math.round(p.y));
      }
      diagLog(tag, "PANORAMA: settings geometry " + bits.join(" "));
    } catch{}
  }

  function openSettingsPanel() {
    const panel = findChild(getRoot(), SETTINGS_PANEL_ID);
    if (!panel) {
      // 面板标记在 chat.xml。找不到通常意味着布局没生效 —— 改完 chat.xml 必须重建 VPK 并重启游戏
      log("settings: panel NOT FOUND (chat.xml 未生效?)");
      diagLog("nopanel", "PANORAMA: settings panel NOT FOUND (chat.xml 未生效?)");
      return;
    }
    // 实例统计:instances=1 说明多实例假设不成立,instances>1 就是"改的不是你看到的那个"
    try {
      const insts = settingsPanelInstances();
      let desc = "";
      for (let i = 0; i < insts.length; i += 1) {
        let vis = "?";
        try { vis = String(insts[i].visible); } catch{}
        let own = "?";
        try { own = insts[i].id || "(no id)"; } catch{}
        desc += " [" + i + " id=" + own + " visible=" + vis + "]";
      }
      diagLog("pinst", "PANORAMA: settings panel instances=" + insts.length + desc);
    } catch{}
    // /tr 用紧凑第一版(600×480 顶部分段);ESC 入口保持 800×620 左导航
    const chatMode = !(escHostedPanel && isValid(escHostedPanel));
    try {
      if (chatMode) panel.AddClass("LCTChatMode");
      else panel.RemoveClass("LCTChatMode");
    } catch{}
    diagLog("setmode", "PANORAMA: settings mode=" + (chatMode ? "chat" : "esc"));
    // /tr 路径也要挂全局根:否则面板留在 <CitadelChat>(350px 宽)里被裁,聊天收起时整块消失
    if (chatMode) hostSettingsPanel(panel);
    // 页脚:/tr 版把「完成并关闭」**换成**叉号(不是两个都给)。
    // 不单靠 CSS —— .LCTFinishBtn 类曾在 XML 里漏写,导致两个按钮同时出现,这里兜一层。
    try {
      const finishBtn = findChild(panel, "LCTFinishBtn");
      if (finishBtn) finishBtn.style.visibility = chatMode ? "collapse" : "visible";
      const chatCloseBtn = findChild(panel, "LCTChatCloseBtn");
      if (chatCloseBtn) chatCloseBtn.style.visibility = chatMode ? "visible" : "collapse";
    } catch{}
    diagLog("setfoot", "PANORAMA: settings footer finish=" + (chatMode ? "hidden" : "shown") + " closeX=" + (chatMode ? "shown" : "hidden"));
    try {
      panel.AddClass(SETTINGS_VISIBLE_CLASS);
    } catch{}
    try {
      if (typeof panel.SetHasClass === "function") panel.SetHasClass(SETTINGS_VISIBLE_CLASS, true);
    } catch{}
    // 可见性与子控件是否就位都记一行 —— 否则"面板打不开/点了没反应"完全无法从日志判断
    let vis = "?";
    try { vis = String(panel.style.visibility); } catch{}
    let saveBtn = false;
    try { saveBtn = !!findChild(panel, "LCTSaveBtn"); } catch{}
    let insideChat = false;
    try { insideChat = !!panel.BAscendantHasClass("CitadelChat"); } catch{}
    diagLog("setopen", "PANORAMA: settings opened vis=" + vis + " saveBtn=" + (saveBtn ? "yes" : "no") + " inChat=" + (insideChat ? "yes" : "no"));
    logPanelGeometry("setgeom", panel);
    syncPanelFromConfig();
    // 恢复上次所在的标签页;LCTShowTab 会同步页显隐、标签高亮和状态栏提示
    LCTShowTab(settingsTab || "common");
    // 面板直接吃内存里的 State.cfg —— **不**在打开时向桥读配置:
    // `op=config` 的应答 1313 字节 = 132 帧,超过协议 128 帧(1280B)上限,走位信道收不到。
    // UI 偏好在开机时已由 `op=ui`(254B)同步进来,这里无需再问桥,所以面板是秒开的。
    // 端点类字段(region / baseUrl / model / deeplEndpoint)刻意留空:空值保存时不下发,
    // 就不会把 config.json 里已配好的端点清掉(见 collectPanelConfig)。
    keyVisible = false;
    const showKeyLabel = findChild(panel, "LCTShowKeyLabel");
    if (showKeyLabel) { try { showKeyLabel.text = "显示"; } catch{} }
    if ((State.cfg._providerKeys || {})[State.cfg.provider || "bing"]) {
      setFieldText("LCTApiKey", "********");
    }
    setToggleText("LCTChatLog", State.cfg.chatLog !== false);
    updateKeyStateLabel();
    // 桥状态:先用已知值渲染(可能已是当前值),再主动探一次拿最新
    refreshBridgeStatus();
    try { healthCheck(); } catch{}
    // 焦点策略(2026-10-15 定稿):面板拿不到鼠标指针(聊天布局在 Tab 界面下层,
    // 引擎里也拿不到 free cursor),所以面板按**纯键盘**设计:打开即聚焦第一个控件,
    // 用 Tab / 方向键切换、Enter 确认、ESC 关闭 —— 全程不需要鼠标指针。
    try {
      if (hasClass(panel, SETTINGS_VISIBLE_CLASS)) {
        let focused = "";
        const focusId = settingsTab === "service" ? "LCTApiKey" : (settingsTab === "advanced" ? "LCTTimeout" : "LCTEnabled");
        const first = findChild(panel, focusId) || findChild(panel, "LCTEnabled");
        if (first && first.SetFocus) { first.SetFocus(); focused = "panel-first"; }
        else if (panel.SetFocus) { panel.SetFocus(); focused = "panel"; }
        diagLog("focus", "PANORAMA: settings focus -> " + (focused || "none") + " tab=" + settingsTab);
      }
    } catch{}
  }

  function closeSettingsPanel() {
    const panel = (escHostedPanel && isValid(escHostedPanel)) ? escHostedPanel : findChild(getRoot(), SETTINGS_PANEL_ID);
    if (panel) {
      try {
        panel.RemoveClass(SETTINGS_VISIBLE_CLASS);
      } catch{}
    }
    // 先隐藏,再把面板从 ESC 根挂回聊天布局,最后释放输入焦点
    restoreEscPanel();
    settingsOpen = false;
    // 关闭后必须释放输入焦点:面板里的 TextEntry(如"超时/延迟时间")若继续持焦,
    // WASD 会被当文本读,导致退出界面后人物无法移动。必须在隐藏面板之后调用。
    dropInputFocus();
  }

  // 防重:XML 的 onactivate 若与其它绑定同时命中,会"开了又关",从日志上也看不出开过
  let lastSettingsToggleAt = 0;
  // 开合状态**由 JS 记**,不用 hasClass 反查 —— 实测 hasClass(panel,"LCTVisible") 恒为 false
  // (日志里 toggle 每次都报 open),导致面板永远关不掉。以本地状态位为准更可靠。
  // 服务商字段现在由「服务商」标签页承载,不再折叠;保持 true 让 syncProviderRows 正常显示
  let uiAdvancedOpen = true;
  let settingsOpen = false;
  let settingsTab = "common";
  let keyVisible = false;

  // 常用 / 服务商 / 高级 标签页切换
  function LCTShowTab(tab) {
    const root = getRoot();
    const defs = [
      ["common", "LCTPageCommon", "LCTTabCommon"],
      ["service", "LCTPageService", "LCTTabService"],
      ["advanced", "LCTPageAdvanced", "LCTTabAdvanced"],
    ];
    for (let i = 0; i < defs.length; i += 1) {
      const on = defs[i][0] === tab;
      const page = findChild(root, defs[i][1]);
      const nav = findChild(root, defs[i][2]);
      if (page) {
        try { if (on) page.AddClass(SETTINGS_VISIBLE_CLASS); else page.RemoveClass(SETTINGS_VISIBLE_CLASS); } catch{}
      }
      if (nav) {
        try { if (on) nav.AddClass("LCTTabActive"); else nav.RemoveClass("LCTTabActive"); } catch{}
      }
    }
    settingsTab = tab;
    if (tab === "service") {
      syncProviderRows();
      syncProviderCards();
      syncOaiRows();
    } else if (tab === "advanced") {
      setStatus("高级选项一般保持默认");
    } else {
      setStatus("常用设置 · 改完点保存");
    }
  }

  function LCTToggleSettings() {
    const now = nowMs();
    if (lastSettingsToggleAt && now - lastSettingsToggleAt < 300) return;
    lastSettingsToggleAt = now;
    diagLog("settoggle", "PANORAMA: settings toggle: " + (settingsOpen ? "close" : "open"));
    if (settingsOpen) {
      settingsOpen = false;
      closeSettingsPanel();
    } else {
      // 上一次可能停留在 ESC 根里(ESC 菜单被关掉时还没轮到 poll 兜底),先挂回聊天布局
      if (escHostParent) restoreEscPanel();
      settingsOpen = true;
      openSettingsPanel();
    }
  }

  function LCTCloseSettings() {
    diagLog("closeclick", "PANORAMA: close clicked");
    settingsOpen = false;
    closeSettingsPanel();
  }

  function fieldValue(id) {
    const panel = findChild(getRoot(), SETTINGS_PANEL_ID);
    const field = panel ? findChild(panel, id) : null;
    return field ? safeText(field) : "";
  }

  function setFieldText(id, text) {
    const panel = findChild(getRoot(), SETTINGS_PANEL_ID);
    const field = panel ? findChild(panel, id) : null;
    if (field) {
      try {
        field.text = text;
      } catch{}
    }
  }

  // 下拉选项定义(value 与 chat.xml 菜单 onactivate 的实参一一对应,label 是选中后
  // 回显在值 Label 上的短文本)。⚠️ 此前这四个常量只被 syncPanelFromConfig /
  // LCTCycle / LCTPickLang 引用却**从未定义**,于是 labelFor(PROVIDER_OPTIONS, ...) 在第一行就抛
  // ReferenceError,syncPanelFromConfig 整个中断,setSelectText 一行都没执行 →
  // 各选择框停在 chat.xml 里的 XML 默认值("bing"/"zh-Hans"/"双语"/"关"/"en"),
  // 这正是"选了没反应、界面不变"的根因。补齐定义后回显即可生效。
  const PROVIDER_OPTIONS = [
    { value: "bing", label: "bing" },
    { value: "microsoft", label: "microsoft" },
    { value: "openai", label: "openai" },
    { value: "deepl", label: "deepl" },
    { value: "google", label: "google" },
  ];

  const LANGUAGE_OPTIONS = [
    { value: "zh-Hans", label: "zh-Hans" },
    { value: "zh-Hant", label: "zh-Hant" },
    { value: "en", label: "en" },
    { value: "ja", label: "ja" },
    { value: "ko", label: "ko" },
    { value: "fr", label: "fr" },
    { value: "de", label: "de" },
    { value: "es", label: "es" },
    { value: "custom", label: "custom" },
  ];

  const DISPLAY_MODES = [
    { value: "bilingual", label: "双语" },
    { value: "translation_only", label: "仅译文" },
  ];

  const OUTGOING_MODES = [
    { value: "off", label: "关" },
    { value: "translation", label: "仅译文" },
    { value: "bilingual", label: "双语" },
  ];

  function syncPanelFromConfig() {
    setFieldText("LCTApiKey", "");
    setFieldText("LCTRegion", "");
    setFieldText("LCTOpenaiBaseUrl", "");
    setFieldText("LCTOpenaiModel", "");
    setFieldText("LCTDeeplEndpoint", "");
    setFieldText("LCTFallback", "");
    setFieldText("LCTTargetLangCustom", "");
    setFieldText("LCTOutgoingTargetCustom", "");
    setFieldText("LCTTimeout", String(State.cfg.timeoutMs || 15000));
    syncProviderRows();
    syncProviderCards();
    setSelectText("LCTTargetLangSelect", labelFor(LANGUAGE_OPTIONS, State.cfg.targetLanguage || "zh-Hans"));
    setSelectText("LCTOutgoingTargetSelect", labelFor(LANGUAGE_OPTIONS, State.cfg.outgoingTarget || "en"));
    setToggleText("LCTEnabled", !!State.cfg.enabled);
    setToggleText("LCTForce", !!State.cfg.force);
    setToggleText("LCTTranslateOwn", State.cfg.translateOwn !== false);
    setToggleText("LCTChatLog", State.cfg.chatLog !== false);
    syncSegments();
    syncCustomInputs();
    closeSelectMenus();
    setStatus("");
  }

  // 取按钮内的"显示用 Label"。命名约定是 <按钮id>Label。
  // ⚠️ 实测在这个引擎版本里 `findChild(<Button>, "<id>Label")` **返回 null** ——
  // FindChildTraverse 不会深入 Button 的子节点。于是 setSelectText / setToggleText 双双
  // 静默失效,表现正是"选项点了 / 开关点了,值确实改了(保存落盘是新值),但界面上的字不变"。
  // 硬证据(同一次会话):从**根**找的 LCTKeyState 更新正常(显示"未配置"),
  // 而按钮内的 Label 一律不动;setToggleText 原来的 `|| toggle` 兜底更是把 text 设给了
  // Button 本身 —— 而 Button 不渲染 text,等于什么都没做。
  // 所以:①优先从**面板**按 id 找(label id 在面板内唯一)②再退回遍历按钮的直接子节点。
  function findButtonLabel(panel, btnId) {
    if (!panel) return null;
    const byId = findChild(panel, btnId + "Label");
    if (byId) return byId;
    const btn = findChild(panel, btnId);
    if (!btn) return null;
    try {
      const n = btn.GetChildCount();
      for (let i = 0; i < n; i += 1) {
        const c = btn.GetChild(i);
        if (c && isValid(c) && String(c.paneltype).indexOf("Label") >= 0) return c;
      }
    } catch{}
    return null;
  }

  function setSelectText(buttonId, text) {
    const panel = findChild(getRoot(), SETTINGS_PANEL_ID);
    const label = findButtonLabel(panel, buttonId);
    if (label) {
      try {
        label.text = text;
      } catch{
        diagLog("seltext_fail", "PANORAMA: setSelectText 赋值失败 " + buttonId);
      }
    } else {
      diagLog("seltext_" + buttonId, "PANORAMA: setSelectText 找不到标签 " + buttonId + "Label");
    }
  }

  function labelFor(options, value) {
    for (let i = 0; i < options.length; i += 1) {
      if (options[i].value === value) return options[i].label;
    }
    return String(value || "");
  }

  function cycleValue(options, current) {
    for (let i = 0; i < options.length; i += 1) {
      if (options[i].value === current) return options[(i + 1) % options.length].value;
    }
    return options[0].value;
  }

  const SELECT_MENU_IDS = [
    "LCTProviderMenu",
    "LCTTargetLangMenu",
    "LCTDisplayModeMenu",
    "LCTOutgoingMenu",
    "LCTOutgoingTargetMenu",
  ];

  function closeSelectMenus() {
    const root = getRoot();
    for (let i = 0; i < SELECT_MENU_IDS.length; i += 1) {
      const m = findChild(root, SELECT_MENU_IDS[i]);
      if (m) {
        try {
          m.RemoveClass(SETTINGS_VISIBLE_CLASS);
        } catch{}
      }
    }
  }

  // 自定义语言输入框显隐

  function syncCustomInputs() {
    const root = getRoot();
    const t = findChild(root, "LCTTargetLangCustom");
    const o = findChild(root, "LCTOutgoingTargetCustom");
    if (t) {
      try {
        if (State.cfg.targetLanguage === "custom") t.AddClass(SETTINGS_VISIBLE_CLASS);
        else t.RemoveClass(SETTINGS_VISIBLE_CLASS);
      } catch{}
    }
    if (o) {
      try {
        if (State.cfg.outgoingTarget === "custom") o.AddClass(SETTINGS_VISIBLE_CLASS);
        else o.RemoveClass(SETTINGS_VISIBLE_CLASS);
      } catch{}
    }
  }

  // API Key / 区域行显隐已按用户意见移除(行显隐机制不稳定,且非必需)

  function setToggleText(id, on) {
    const panel = findChild(getRoot(), SETTINGS_PANEL_ID);
    if (!panel) return;
    // Button 自身不渲染 text,必须更新内嵌 Label(命名约定:<按钮id>Label)
    const label = findButtonLabel(panel, id);
    if (label) {
      try { label.text = on ? "是" : "否"; } catch{}
      // 开/关用颜色区分,扫一眼就能看出状态
      try {
        if (on) label.AddClass("LCTOn");
        else label.RemoveClass("LCTOn");
      } catch{}
    }
    // 第一版开关是轨道 + 圆点:状态类加在 Button 上,Label 只做无头状态位
    const toggle = findChild(panel, id);
    if (toggle) {
      try {
        if (on) toggle.AddClass("LCTOn");
        else toggle.RemoveClass("LCTOn");
      } catch{}
    } else {
      diagLog("tg_" + id, "PANORAMA: setToggleText 找不到 " + id);
    }
  }

  function syncSegments() {
    const root = getRoot();
    const setSeg = function (id, on) {
      const b = findChild(root, id);
      if (!b) return;
      try {
        if (on) b.AddClass("LCTSegOn");
        else b.RemoveClass("LCTSegOn");
      } catch{}
    };
    const d = State.cfg.displayMode || "bilingual";
    setSeg("LCTSegDisplayBilingual", d === "bilingual");
    setSeg("LCTSegDisplayTranslationOnly", d === "translation_only");
    const o = State.cfg.outgoing || "off";
    setSeg("LCTSegOutgoingOff", o === "off");
    setSeg("LCTSegOutgoingTranslation", o === "translation");
    setSeg("LCTSegOutgoingBilingual", o === "bilingual");
  }

  function syncProviderCards() {
    const root = getRoot();
    const p = State.cfg.provider || "bing";
    const keys = State.cfg._providerKeys || {};
    const defs = [
      ["bing", "LCTProvBing", "LCTProvBingState", "Bing"],
      ["microsoft", "LCTProvMicrosoft", "LCTProvMicrosoftState", "Microsoft"],
      ["openai", "LCTProvOpenAI", "LCTProvOpenAIState", "OpenAI"],
      ["deepl", "LCTProvDeepL", "LCTProvDeepLState", "DeepL"],
      ["google", "LCTProvGoogle", "LCTProvGoogleState", "Google"],
    ];
    for (let i = 0; i < defs.length; i += 1) {
      const value = defs[i][0];
      const card = findChild(root, defs[i][1]);
      const state = findChild(root, defs[i][2]);
      if (card) {
        try {
          if (value === p) card.AddClass("LCTProvOn");
          else card.RemoveClass("LCTProvOn");
        } catch{}
      }
      if (state) {
        // v2.3.0:openai 类有端点列表时显示「N 端点」,不再是单 Key 的已配/未配
        let text;
        if (value === "bing") text = "免 Key";
        else if (value === "openai" && Array.isArray(State.cfg.openaiRows) && State.cfg.openaiRows.length) {
          text = State.cfg.openaiRows.length + " 端点";
        } else {
          text = keys[value] ? "已配置" : "未配置";
        }
        try { state.text = text; } catch{}
      }
    }
    const nav = findChild(root, "LCTNavProvider");
    if (nav) {
      for (let i = 0; i < defs.length; i += 1) {
        if (defs[i][0] === p) { try { nav.text = defs[i][3]; } catch{} }
      }
    }
  }

  // ===== v2.3.0 OpenAI 多端点列表(游戏内只读展示 + 调顺序/整行开关)=====
  // 数据来自 op=ui 的 openaiRows(启动同步);Key 的增删/启用在网页设置页,
  // 游戏内只下发 [{id,enabled}] id 合并形态(调顺序+整行开关),不碰 Key 明文。
  const OAI_ROW_MAX = 4;

  function syncOaiRows() {
    const rows = Array.isArray(State.cfg.openaiRows) ? State.cfg.openaiRows : [];
    for (let i = 0; i < OAI_ROW_MAX; i += 1) {
      const slot = findChild(getRoot(), "LCTOaiRow" + i);
      if (!slot) continue;
      const r = rows[i];
      if (!r) {
        try { slot.style.visibility = "collapse"; } catch{}
        continue;
      }
      try { slot.style.visibility = "visible"; } catch{}
      const name = findChild(getRoot(), "LCTOaiName" + i);
      const meta = findChild(getRoot(), "LCTOaiMeta" + i);
      const toggleLbl = findChild(getRoot(), "LCTOaiToggleLbl" + i);
      const up = findChild(getRoot(), "LCTOaiUp" + i);
      const down = findChild(getRoot(), "LCTOaiDown" + i);
      if (name) {
        try { name.text = (i === 0 ? "★ " : "") + r.name; } catch{}
      }
      if (meta) {
        try { meta.text = r.ke + "/" + r.k + " Keys" + (r.builtin ? " · 内置" : "") + (r.on ? "" : " · 已停用"); } catch{}
      }
      if (toggleLbl) {
        try { toggleLbl.text = r.on ? "停用" : "启用"; } catch{}
      }
      // 首行不能上移,末行不能下移
      if (up) { try { up.style.visibility = (i === 0 || rows.length === 1) ? "collapse" : "visible"; } catch{} }
      if (down) { try { down.style.visibility = (i === rows.length - 1 || rows.length === 1) ? "collapse" : "visible"; } catch{} }
    }
    // 列表整卡:没有端点时收起来,免得空标题碍眼
    const card = findChild(getRoot(), "LCTOaiListCard");
    if (card) { try { card.style.visibility = rows.length ? "visible" : "collapse"; } catch{} }
    const secTitle = findChild(getRoot(), "LCTOaiListTitle");
    if (secTitle) { try { secTitle.style.visibility = rows.length ? "visible" : "collapse"; } catch{} }
  }

  function LCTOaiMove(i, d) {
    const rows = State.cfg.openaiRows;
    if (!Array.isArray(rows)) return;
    const j = i + d;
    if (j < 0 || j >= rows.length) return;
    const t = rows[i];
    rows[i] = rows[j];
    rows[j] = t;
    State.cfg._oaiTouched = true;
    syncOaiRows();
    setStatus("端点顺序已调整 · 点保存生效");
    diagLog("oaimove", "PANORAMA: oai move " + i + " -> " + j);
  }

  function LCTOaiToggle(i) {
    const rows = State.cfg.openaiRows;
    if (!Array.isArray(rows) || !rows[i]) return;
    rows[i].on = !rows[i].on;
    State.cfg._oaiTouched = true;
    syncOaiRows();
    setStatus(rows[i].on ? "「" + rows[i].name + "」已启用 · 点保存生效" : "「" + rows[i].name + "」已停用 · 点保存生效");
    diagLog("oaitoggle", "PANORAMA: oai toggle " + rows[i].id + " -> " + (rows[i].on ? "on" : "off"));
  }

  function LCTShowKey() {
    const field = findChild(getRoot(), "LCTApiKey");
    const btnLabel = findChild(getRoot(), "LCTShowKeyLabel");
    const key = (State.cfg._providerKeys || {})[State.cfg.provider || "bing"] || "";
    if (!field) return;
    if (!key) {
      setStatus("当前服务商没有已保存的 Key");
      return;
    }
    keyVisible = !keyVisible;
    setFieldText("LCTApiKey", keyVisible ? key : "********");
    if (btnLabel) {
      try { btnLabel.text = keyVisible ? "隐藏" : "显示"; } catch{}
    }
  }

  function LCTSaveAndClose() {
    try { LCTSave(); } catch{}
    try {
      settingsOpen = false;
      closeSettingsPanel();
    } catch{}
  }

  function LCTOnToggle(which) {
    markUiTouched(which);
    if (which === "enabled") {
      State.cfg.enabled = !State.cfg.enabled;
      setToggleText("LCTEnabled", State.cfg.enabled);
    } else if (which === "force") {
      State.cfg.force = !State.cfg.force;
      setToggleText("LCTForce", State.cfg.force);
    } else if (which === "advanced") {
      uiAdvancedOpen = !uiAdvancedOpen;
      syncProviderRows();
    } else if (which === "chatLog") {
      State.cfg.chatLog = State.cfg.chatLog === false;
      setToggleText("LCTChatLog", State.cfg.chatLog);
      setStatus("聊天日志" + (State.cfg.chatLog ? "已开启(按比赛 ID 存 logs/chat)" : "已关闭"));
    } else if (which === "translateOwn") {
      State.cfg.translateOwn = State.cfg.translateOwn === false;
      setToggleText("LCTTranslateOwn", State.cfg.translateOwn);
      setStatus("翻译自己的消息" + (State.cfg.translateOwn ? "已开启" : "已关闭"));
    }
    saveUiConfig();
    diagLog("toggle_" + which, "PANORAMA: toggle: " + which);
  }

  // 循环切换(服务商/显示模式/发送模式)
  // 根据当前服务商显示/隐藏对应的配置行与标签提示

  function syncProviderRows() {
    const p = State.cfg.provider || "bing";
    const setRow = function (id, show) {
      const row = findChild(getRoot(), id);
      if (!row) return;
      try {
        row.style.visibility = show ? "visible" : "collapse";
      } catch{}
    };
    // 高级设置整体折叠:收起时连服务商专属行一起隐藏,展开后才按服务商显示
    setRow("LCTCredSection", p !== "bing");
    setRow("LCTRowApiKey", uiAdvancedOpen && (p === "microsoft" || p === "openai" || p === "deepl" || p === "google"));
    setRow("LCTRowRegion", uiAdvancedOpen && p === "microsoft");
    setRow("LCTRowOpenaiBase", uiAdvancedOpen && p === "openai");
    setRow("LCTRowOpenaiModel", uiAdvancedOpen && p === "openai");
    setRow("LCTRowDeeplEndpoint", uiAdvancedOpen && p === "deepl");
    setRow("LCTRowFallback", uiAdvancedOpen);
    setRow("LCTRowTimeout", uiAdvancedOpen);
    // 发送前翻译=关 时,发送目标语言没有意义,一并收起(避免"发原文为什么要选语言"的困惑)
    setRow("LCTRowOutgoingTarget", (State.cfg.outgoing || "off") !== "off");
    const advLabel = findChild(getRoot(), "LCTAdvancedLabel");
    if (advLabel) {
      try { advLabel.text = uiAdvancedOpen ? "展开" : "收起"; } catch{}
    }
    let hint = "";
    if (p === "bing") hint = "免 Key 公共接口,可能有隐形限流;失败可配置自动回退";
    else if (p === "microsoft") hint = "Azure Translator Key(可留空则跳过该服务商)";
    else if (p === "openai") hint = "OpenAI 兼容端点:DeepSeek 填 https://api.deepseek.com + deepseek-chat/deepseek-reasoner;OpenAI/Ollama/LM Studio/OneAPI 亦可";
    else if (p === "deepl") hint = "DeepL API Key(free/pro 端点可选)";
    else if (p === "google") hint = "Google Cloud Translation API Key";
    setStatus(hint);
  }

  function LCTPickProvider(value) {
    markUiTouched("provider");
    State.cfg.provider = value;
    syncPanelFromConfig();
    keyVisible = false;
    const showKeyLabel = findChild(getRoot(), "LCTShowKeyLabel");
    if (showKeyLabel) { try { showKeyLabel.text = "显示"; } catch{} }
    // 该服务商已配置 Key:回填占位符,避免面板显示空白
    if ((State.cfg._providerKeys || {})[value]) setFieldText("LCTApiKey", "********");
    updateKeyStateLabel();
    saveUiConfig();
    closeSelectMenus();
    // 走 diagLog:log() 是 `[LCT]` 前缀,桥不采集 —— 之前下拉选择在 bridge.log 里完全看不到
    diagLog("pickprov", "PANORAMA: pickProvider: " + value);
  }

  function LCTCycle(which) {
    closeSelectMenus();
    markUiTouched(which);
    if (which === "provider") {
      State.cfg.provider = cycleValue(PROVIDER_OPTIONS, State.cfg.provider || "bing");
      setSelectText("LCTProviderSelect", labelFor(PROVIDER_OPTIONS, State.cfg.provider));
    } else if (which === "displayMode") {
      State.cfg.displayMode = cycleValue(DISPLAY_MODES, State.cfg.displayMode || "bilingual");
      setSelectText("LCTDisplayModeSelect", labelFor(DISPLAY_MODES, State.cfg.displayMode));
    } else if (which === "outgoing") {
      State.cfg.outgoing = cycleValue(OUTGOING_MODES, State.cfg.outgoing || "off");
      setSelectText("LCTOutgoingSelect", labelFor(OUTGOING_MODES, State.cfg.outgoing));
    }
    saveUiConfig();
    log("cycle: " + which + " -> " + State.cfg[which]);
  }

  // 下拉菜单开关(目标语言/发送目标语言)

  function LCTToggleMenu(field) {
    const menuId =
      field === "targetLanguage" ? "LCTTargetLangMenu" :
      field === "outgoingTarget" ? "LCTOutgoingTargetMenu" :
      field === "provider" ? "LCTProviderMenu" :
      field === "displayMode" ? "LCTDisplayModeMenu" :
      field === "outgoing" ? "LCTOutgoingMenu" : "";
    if (!menuId) return;
    const menu = findChild(getRoot(), menuId);
    if (!menu) return;
    const isOpen = hasClass(menu, SETTINGS_VISIBLE_CLASS);
    closeSelectMenus();
    if (!isOpen) {
      try {
        menu.AddClass(SETTINGS_VISIBLE_CLASS);
      } catch{}
    }
    log("menu: " + field + (isOpen ? " close" : " open"));
    diagLog("menu_" + field, "PANORAMA: menu: " + field + (isOpen ? " close" : " open"));
  }

  // 菜单选项选择

  function LCTPickLang(field, value) {
    closeSelectMenus();
    markUiTouched(field);
    if (field === "targetLanguage") {
      State.cfg.targetLanguage = value;
      setSelectText("LCTTargetLangSelect", labelFor(LANGUAGE_OPTIONS, value));
    } else {
      State.cfg.outgoingTarget = value;
      setSelectText("LCTOutgoingTargetSelect", labelFor(LANGUAGE_OPTIONS, value));
    }
    syncCustomInputs();
    saveUiConfig();
    closeSelectMenus();
    diagLog("picklang", "PANORAMA: pickLang: " + field + " -> " + value);
    if (value === "custom") {
      const customId = field === "targetLanguage" ? "LCTTargetLangCustom" : "LCTOutgoingTargetCustom";
      const custom = findChild(getRoot(), customId);
      if (custom && custom.SetFocus) {
        try {
          custom.SetFocus();
        } catch{}
      }
    }
  }

  function LCTPickOption(field, value) {
    markUiTouched(field);
    if (field === "displayMode") {
      State.cfg.displayMode = value;
    } else if (field === "outgoing") {
      State.cfg.outgoing = value;
    } else return;
    // 只刷新行显隐/分段高亮,不再整体 syncPanelFromConfig —— 后者会清空 Key/端点输入框,
    // 用户在面板里改选项后再点保存会静默丢输入。
    syncProviderRows();
    syncSegments();
    saveUiConfig();
    closeSelectMenus();
    diagLog("pickopt", "PANORAMA: pickOption: " + field + " -> " + value);
  }

  function collectPanelConfig() {
    const customTarget = fieldValue("LCTTargetLangCustom");
    const targetLang = State.cfg.targetLanguage === "custom"
      ? (customTarget || "zh-Hans")
      : (State.cfg.targetLanguage || "zh-Hans");
    const customOut = fieldValue("LCTOutgoingTargetCustom");
    const outgoingTarget = State.cfg.outgoingTarget === "custom"
      ? (customOut || "en")
      : (State.cfg.outgoingTarget || "en");
    const prov = State.cfg.provider || "bing";
    const apiKeyField = fieldValue("LCTApiKey");
    // 面板字段为空但该服务商已有 Key:发保留标记,避免误清空(修复 /tr 重复打开后 Key 丢失)
    const apiKeyValue = (!apiKeyField && (State.cfg._providerKeys || {})[prov]) ? "********" : apiKeyField;
    const patch = {
      provider: prov,
      apiKey: apiKeyValue,
      region: fieldValue("LCTRegion"),
      openaiBaseUrl: fieldValue("LCTOpenaiBaseUrl"),
      openaiModel: fieldValue("LCTOpenaiModel"),
      deeplEndpoint: fieldValue("LCTDeeplEndpoint"),
      targetLanguage: targetLang,
      sourceLanguage: "auto",
      displayMode: State.cfg.displayMode || "bilingual",
      outgoing: State.cfg.outgoing || "off",
      outgoingTarget: outgoingTarget,
      enabled: !!State.cfg.enabled,
      force: !!State.cfg.force,
      timeoutMs: Number(fieldValue("LCTTimeout")) || 15000,
      fallbackProviders: String(fieldValue("LCTFallback") || "")
        .split(",").map(function (x) { return x.trim(); }).filter(Boolean),
      chatLog: State.cfg.chatLog !== false,
      translateOwn: State.cfg.translateOwn !== false,
      ui: {
        enabled: !!State.cfg.enabled,
        provider: State.cfg.provider || "bing",
        displayMode: State.cfg.displayMode || "bilingual",
        outgoing: State.cfg.outgoing || "off",
        outgoingTarget: outgoingTarget,
        targetLanguage: targetLang,
        force: !!State.cfg.force,
        timeoutMs: Number(fieldValue("LCTTimeout")) || 15000,
        hudLinger: State.cfg.hudLinger !== false,
        hudLingerSeconds: Number(State.cfg.hudLingerSeconds) || 0,
      },
    };
    // 端点类字段为空 -> 不下发。applyMaskedUpdate 对空串是按需清空的语义,发空串会把
    // config.json 里已配好的端点清掉;而面板出于"秒开"的考虑并不回填这些字段。
    const endpointKeys = ["region", "openaiBaseUrl", "openaiModel", "deeplEndpoint"];
    for (let i = 0; i < endpointKeys.length; i += 1) {
      if (!patch[endpointKeys[i]]) delete patch[endpointKeys[i]];
    }
    // v2.3.0 多端点:游戏内调过顺序/整行开关才下发 id 合并形态(只改顺序+enabled,
    // 不碰 baseUrl/model/Key —— 那些在网页设置页管)。未动过就完全不下发。
    if (State.cfg._oaiTouched && Array.isArray(State.cfg.openaiRows)) {
      patch.openai = {
        providers: State.cfg.openaiRows.map(function (r) {
          return { id: r.id, enabled: !!r.on };
        }),
      };
    }
    return patch;
  }

  function LCTSave() {
    diagLog("saveclick", "PANORAMA: save clicked");
    closeSelectMenus();
    const p = collectPanelConfig();
    for (const f of ["provider", "targetLanguage", "displayMode", "outgoing", "outgoingTarget", "enabled", "force", "timeoutMs", "chatLog", "translateOwn", "hudLinger", "hudLingerSeconds"]) markUiTouched(f);
    bridgePost("config", { config: p }, function (res) {
      if (res && res.ok) {
        State.cfg.provider = p.provider || State.cfg.provider;
        State.cfg.targetLanguage = p.targetLanguage;
        State.cfg.displayMode = p.displayMode;
        State.cfg.outgoing = p.outgoing;
        State.cfg.outgoingTarget = p.outgoingTarget;
        State.cfg.enabled = p.enabled;
        State.cfg.force = p.force;
        State.cfg.timeoutMs = p.timeoutMs;
        State.cfg.chatLog = p.chatLog !== false;
        State.cfg.translateOwn = p.translateOwn !== false;
        if (p.ui) {
          State.cfg.hudLinger = p.ui.hudLinger !== false;
          State.cfg.hudLingerSeconds = Number(p.ui.hudLingerSeconds) || 0;
        }
        // 保存成功:同步 Key 状态(新填 Key / 保留占位符都视为已有 Key)
        if (State.cfg._providerKeys) {
          State.cfg._providerKeys[p.provider || "bing"] = !!(p.apiKey && p.apiKey !== "");
        }
        syncProviderRows();
        saveUiConfig();
        setStatus("已保存(服务商 " + p.provider + ")");
        diagLog("savesaved", "PANORAMA: settings saved provider=" + p.provider +
          " outgoing=" + p.outgoing + " enabled=" + p.enabled);
      } else {
        setStatus("保存失败: " + ((res && res.error) || "unknown"));
      }
    });
  }

  function LCTTest() {
    log("test clicked");
    setStatus("测试中...最长约 " + Math.round((State.cfg.timeoutMs || 15000) / 1000) + " 秒,请稍候");
    bridgePost("test", {}, function (res) {
      if (res && res.ok) setStatus("测试成功: " + (res.translation || ""));
      else setStatus("测试失败: " + ((res && res.error) || "unknown") + " (检查桥/Key/网络,或配置回退)");
    });
  }

  // ================= 启动 =================

  // 一次性玩家 API 诊断:把 Players 命名空间方法与 GetPlayerInfo 字段送到 bridge.log,
  // 用于定位英雄名/SteamID 解析失败的根因(每次进游戏只 dump 一次,避免刷屏)
  function summarizeIdentityValue(value) {
    if (value === undefined || value === null) return "";
    if (typeof value === "object") {
      try { return JSON.stringify(value).slice(0, 400); } catch{}
      return Object.prototype.toString.call(value);
    }
    return String(value).slice(0, 400);
  }

  function probePlayerApiDiagnostics() {
    try {
      let globalKeys = [];
      try { globalKeys = Object.keys(globalThis); } catch{}
      diagLog("player global keys(" + globalKeys.length + ")=" + globalKeys.slice(0, 250).join(","));
      const relevant = [];
      for (let i = 0; i < globalKeys.length; i += 1) {
        if (/player|hero|steam|account|match|lobby|game|citadel|deadlock|net|convar|entity|team|score|ui|conv/i.test(globalKeys[i])) relevant.push(globalKeys[i]);
      }
      diagLog("player global relevant=" + (relevant.length ? relevant.join(",") : "(none)"));

      let ownNames = [];
      try { ownNames = Object.getOwnPropertyNames(globalThis); } catch{}
      const ownRelevant = [];
      for (let i = 0; i < ownNames.length; i += 1) {
        if (/player|hero|steam|account|match|lobby|game|citadel|deadlock|net|convar|entity|team|score|ui|conv/i.test(ownNames[i])) ownRelevant.push(ownNames[i]);
      }
      diagLog("player global own relevant=" + (ownRelevant.length ? ownRelevant.join(",") : "(none)"));

      const ctx = $.GetContextPanel();
      try { diagLog("player ctx keys=" + Object.keys(ctx).slice(0, 200).join(",")); } catch{}
      try { diagLog("player $ keys=" + Object.keys($).slice(0, 200).join(",")); } catch{}

      const root = getRoot();
      let chain = [];
      let cur = root;
      for (let depth = 0; isValid(cur) && depth < 10; depth += 1) {
        let id = "";
        try { id = String(cur.id || ""); } catch{}
        let type = "";
        try { type = String(cur.paneltype || ""); } catch{}
        let layout = "";
        try { layout = String(cur.layoutfile || ""); } catch{}
        chain.push(type + "#" + id + "(" + layout + ")");
        try { cur = cur.GetParent && cur.GetParent(); } catch{ cur = null; }
      }
      diagLog("player root chain=" + chain.join(" > "));

      const present = [];
      const cands = ["Game", "Players", "GameStateAPI", "GameInterfaceAPI", "GameUI", "Citadel", "CitadelAPI", "DeadlockAPI", "Heroes", "Steam", "LobbyAPI", "PartyAPI", "MatchAPI", "ScoreboardAPI", "Convars"];
      for (let c = 0; c < cands.length; c += 1) {
        const name = cands[c];
        try {
          if (globalThis[name] !== undefined && globalThis[name] !== null) present.push(name);
        } catch{}
      }
      diagLog("player ns present=" + (present.length ? present.join(",") : "(none)"));
      for (let c = 0; c < cands.length; c += 1) {
        const name = cands[c];
        let ns = null;
        try { ns = globalThis[name]; } catch{}
        if (ns === undefined || ns === null) continue;
        let keys = [];
        try { keys = Object.keys(ns); } catch{}
        const rel = [];
        for (let k = 0; k < keys.length; k += 1) {
          if (/player|hero|team|steam|account|local|name|id|match|game/i.test(keys[k])) rel.push(keys[k]);
        }
        diagLog(name + " keys(" + keys.length + ") rel=" + (rel.length ? rel.join(",") : "(none)"));
      }
      const localId = gameLocalPlayerId();
      diagLog("player localId=" + localId);
      if (typeof Game === "undefined") {
        diagLog("player Game namespace missing");
      } else {
        const ids = gameAllPlayerIds();
        diagLog("player Game.GetAllPlayerIDs=" + ids.slice(0, 24).join(","));
        diagLog("player Game.GetLocalPlayerInfo=" + summarizeIdentityValue(gameLocalPlayerInfo()));
        if (localId >= 0) diagLog("player Game.GetPlayerInfo(local)=" + summarizeIdentityValue(getPlayerInfoById(localId)));
        for (let i = 0; i < Math.min(ids.length, 12); i += 1) {
          const id = Number(ids[i]);
          if (!Number.isFinite(id) || id < 0) continue;
          const pi = getPlayerInfoById(id);
          if (pi) diagLog("player Game.GetPlayerInfo(" + id + ")=" + summarizeIdentityValue(pi));
        }
      }
      if (typeof Players !== "undefined") {
        if (localId >= 0 && isCallable(Players.GetPlayerName)) {
          try { diagLog("player Players.GetPlayerName(local)=" + String(Players.GetPlayerName(localId) || "")); } catch{}
        }
      }
    } catch (e) {
      diagLog("player diag failed: " + (e && e.message ? e.message : String(e)));
    }
  }

  // ================= 入站通道自检(轻量 canary) =================
  // 历史:这里曾是一次性的「入站通道探针」—— 用运行时创建的 <HTML> 面板 + SetURL 判断
  // 游戏内还能不能收到外部数据,并据此写下「游戏内不存在任何可用的入站通道」的结论。
  // 那个结论是错的:探针只覆盖了「Panorama JS 能主动发起」这一类入口
  // (AsyncWebRequest / 面板 SetURL / 剪贴板 / BImageFileExists),漏了
  // 「引擎为了渲染会自己去取什么」—— 真正的入站通道是 Image 面板的加载状态(BTIPC)。
  // 它还带两个副作用:每次启动都建一个「真会被渲染」的 HTML 面板;以及探不到 Image 位信道
  // 却给出否定答案。现已退役,只留一行 $ 成员表(廉价、零副作用),便于将来发现引擎 API 变化。
  function probeInboundChannels() {
    try {
      const dk = Object.keys($);
      diagOnce("inbound-dollar", "$ keys(" + dk.length + ")=" + dk.join(","));
    } catch{}
  }
  function boot() {
    State.cfg = loadUiConfig();
    ensureBridgeEvents(); // 尽早注册 HTML 面板事件(读回主通道)
    // 入站通道 canary: 启动 4s 后打一次 $ 成员表(不再建面板,见函数上方说明)
    $.Schedule(4.0, probeInboundChannels);
    // 玩家 API 诊断:主页/大厅/比赛三个阶段各跑一次(命名空间可能随场景出现)
    let playerDiagTries = 0;
    $.Schedule(3.0, function playerDiagLoop() {
      probePlayerApiDiagnostics();
      playerDiagTries += 1;
      if (playerDiagTries < 3) $.Schedule(60.0, playerDiagLoop);
    });
    // 启动后从桥同步 config.json 的 UI 设置(出站翻译/开关/服务商等),避免手改文件不生效
    $.Schedule(1.0, function () { syncUiFromBridge(0); });
    $.Schedule(SLOW_POLL_SECONDS, scanChatMessages);
    $.Schedule(PROFILE_LOOP_SECONDS, scanProfileCardsLoop);
    // 场景侦察:启动后一次性 dump 顶栏/HUD/ESC 关键子树(定位玩家条目创建位置)
    $.Schedule(6.0, reconScene);
    // 桥状态不再周期性探测:一次 op=health 要占 5 帧(≈3s 信道时间),5 秒一轮等于把窄带
    // 信道占了六成,会拖慢真正要翻译的消息。现在状态由真实流量的结果推导
    // (见 BTIPC 的 settleOk/settleFail),只在"打开设置面板"时主动探一次。
    // 日志缓冲兜底冲刷(每 8 秒;确保不丢最后一小批)
    $.Schedule(8.0, function logLoop() {
      flushChatLog();
      $.Schedule(8.0, logLoop);
    });
  }

  // 导出给 XML 布局调用的全局函数
  // 教训:每个导出必须独立 try/catch——曾有虚构事件注册抛异常被吞,
  // 导致后续导出全部跳过(按钮点击报 is not defined)。
  function exportGlobal(name, fn) {
    try {
      globalThis[name] = fn;
    } catch (e) {
      log("export failed: " + name + " - " + (e && e.message ? e.message : String(e)));
    }
  }
  exportGlobal("LCTOnChatSubmit", function () {
    handleChatSubmit(findChild(getRoot(), CHAT_INPUT_ID));
  });
  // 设置面板的控件回调:chat.xml 里用 onactivate="LCTxxx()" 直接调,必须暴露成全局。
  // (与 v2.0.0 导出清单一致 —— 面板恢复后这些一个都不能少,否则按钮点了没反应)
  exportGlobal("LCTToggleSettings", LCTToggleSettings);
  exportGlobal("LCTCloseSettings", LCTCloseSettings);
  exportGlobal("LCTOnToggle", LCTOnToggle);
  exportGlobal("LCTCycle", LCTCycle);
  exportGlobal("LCTToggleMenu", LCTToggleMenu);
  exportGlobal("LCTPickLang", LCTPickLang);
  exportGlobal("LCTPickProvider", LCTPickProvider);
  exportGlobal("LCTOaiMove", LCTOaiMove);
  exportGlobal("LCTOaiToggle", LCTOaiToggle);
  exportGlobal("LCTPickOption", LCTPickOption);
  exportGlobal("LCTSave", LCTSave);
  exportGlobal("LCTTest", LCTTest);
  exportGlobal("LCTShowTab", LCTShowTab);
  exportGlobal("LCTShowKey", LCTShowKey);
  exportGlobal("LCTSaveAndClose", LCTSaveAndClose);
  exportGlobal("LCTEscapeOpenSettings", openEscapeSettings);

  exportGlobal("LCTRowHovered", function (panel) {
    try {
      if (!isValid(panel)) return;
      let name = safeText(findClass(panel, TOPBAR_PLAYER_NAME_CLASS));
      if (!name) name = safeText(findChild(panel, "PlayerName")) || safeText(findChild(panel, "UserName"));
      let hero = readPlayerRowHero(panel) || readHeroFromRow(panel);
      if (!hero) hero = readHeroFromHeroImage(findChild(panel, "HeroBadge")) || readHeroFromHeroImage(findChild(panel, "HeroImage"));
      if (!hero) hero = fallbackHeroForSender(name);
      State.hoverRow = { panel: panel, hero: hero, name: name, t: nowMs() };
    } catch{}
  });
  exportGlobal("LCTRowUnhovered", function (panel) {
    try {
      if (State.hoverRow && (!panel || State.hoverRow.panel === panel)) State.hoverRow = null;
    } catch{}
  });

  boot();
})();




