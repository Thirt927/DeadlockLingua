// Babel Tower - 本地翻译桥服务器
//
// 职责(只做翻译相关的事,不做通用代理):
//   1. 为游戏内隐藏 HTML 面板提供桥页面(/bridge)
//      - 页面在同源下调用 /api/v1/* ,再把结果写回 document.title 供 Panorama 轮询读取
//   2. 提供受限 API:
//      - POST /api/v1/translate  翻译一段文本
//      - POST /api/v1/test       用当前配置测试连通性(可选 provider 参数=只测该服务商,不兜底)
//      - GET  /api/v1/config     读取配置(apiKey 打码)
//      - POST /api/v1/config     保存配置(支持打码回传)
//      - GET  /api/v1/health     健康检查
//
// 安全原则:
//   - 只监听 127.0.0.1,不对外暴露
//   - 没有任意 URL 代理能力(与通用 /proxy 方案不同)
//   - Provider 请求目标由配置/代码限定(allowlist 思路)
//   - 请求体大小限制 64KB
//   - 日志不输出 apiKey
//
// 用法: node bridge_server.js   (默认端口 8791,可用 config.json 修改)
"use strict";

const http = require("http");
const path = require("path");
const fs = require("fs");
const os = require("os");
const { execFile, execFileSync, spawn } = require("child_process");

const configStore = require("./config");
const providerRegistry = require("./providers/registry");
const dictionary = require("./dictionary");
const langGuard = require("./lang_guard");
const steamIdEnrich = require("./steamid_enrich");
const overlay = require("./overlay");
const btipcTransport = require("./btipc/transport");
// 首次运行生成词典文件;桥启动后自动落盘高频词(自适应学习)
dictionary.ensureFile();
dictionary.startAutoFlush();

const MAX_BODY_BYTES = 64 * 1024;
const MAX_TEXT_CHARS = 4000; // 单条聊天文本长度上限

// ---------- 翻译结果缓存(同文本二次秒回,避免重复走 Bing) ----------
// 聊天场景重复度高(gg/glhf/thanks 等高频短语),缓存命中直接返回,零网络开销。
const TRANS_CACHE_LIMIT = 500;
const TRANS_CACHE_TTL_MS = 10 * 60 * 1000; // 10 分钟,覆盖整局对局
const transCache = new Map(); // key: text + target -> { translation, detectedLanguage, ts }

function cacheKey(text, target) {
  return String(text).toLowerCase() + "\x00" + String(target || "").toLowerCase();
}

function transCacheGet(text, target) {
  const key = cacheKey(text, target);
  const hit = transCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.ts > TRANS_CACHE_TTL_MS) {
    transCache.delete(key);
    return null;
  }
  return hit;
}

function transCacheSet(text, target, translation, detectedLanguage) {
  if (transCache.size >= TRANS_CACHE_LIMIT) {
    const oldestKey = transCache.keys().next().value;
    if (oldestKey !== undefined) transCache.delete(oldestKey);
  }
  transCache.set(cacheKey(text, target), {
    translation: translation,
    detectedLanguage: detectedLanguage,
    ts: Date.now(),
  });
}

// ---------- 日志(可选落盘,绝不含 apiKey) ----------
let activeConfig = null;

function log(level, msg) {
  const ts = new Date().toISOString().replace("T", " ").slice(0, 19);
  const line = "[" + ts + "] [" + level + "] " + msg;
  // 任何日志都不允许包含 apiKey;调用方自行保证
  console.log(line);
  try {
    if (activeConfig && activeConfig.logFile) {
      fs.appendFileSync(path.resolve(__dirname, "..", activeConfig.logFile), line + "\n", "utf8");
    }
  } catch (e) {}
}

// ---------- 进程监视:Deadlock 退出时自动关闭桥 ----------
// 注意:tasklist 偶发失败/空输出会被误判为"游戏退出"导致桥被杀(mod 显示离线),
// 因此:命令出错跳过本轮;游戏"消失"需连续确认 WATCH_CONFIRM_MISSES 次(约 6 秒)才关桥。
const WATCH_INTERVAL_MS = 2000;
const WATCH_CONFIRM_MISSES = 3;
let gameProcessSeen = false;
let watchMissCount = 0;
let watchTimer = null;

function checkGameProcess() {
  const gameExe = String((activeConfig && activeConfig.watchGameExe) || "deadlock.exe").toLowerCase();
  execFile(
    "tasklist",
    ["/FI", "IMAGENAME eq " + gameExe, "/FO", "CSV", "/NH"],
    { windowsHide: true },
    function (err, stdout) {
      if (err) {
        // tasklist 执行失败(系统繁忙/被杀软拦截):跳过本轮,不改变状态,避免误判
        if (!process.exitCode) watchTimer = setTimeout(checkGameProcess, WATCH_INTERVAL_MS);
        return;
      }
      const running = String(stdout || "").toLowerCase().indexOf(gameExe) !== -1;
      if (running) {
        if (!gameProcessSeen) {
          log("info", "检测到 " + gameExe + " 运行,监视其退出(需连续 " + WATCH_CONFIRM_MISSES + " 次未检测到才自动关闭)");
        }
        gameProcessSeen = true;
        watchMissCount = 0;
      } else if (gameProcessSeen) {
        watchMissCount += 1;
        if (watchMissCount >= WATCH_CONFIRM_MISSES) {
          log("info", gameExe + " 已退出,桥自动关闭");
          clearTimeout(watchTimer);
          process.exit(0);
          return;
        }
        log("info", "未检测到 " + gameExe + " (" + watchMissCount + "/" + WATCH_CONFIRM_MISSES + "),等待确认...");
      }
      if (!process.exitCode) watchTimer = setTimeout(checkGameProcess, WATCH_INTERVAL_MS);
    }
  );
}

function startGameWatch() {
  if (process.argv.indexOf("--no-watch") !== -1) return;
  if (activeConfig && activeConfig.watchGame === false) return;
  checkGameProcess();
}

// 同步判断游戏是否在运行。只在 overlay 首次接触 console.log(以及极少数的日志重写)
// 时调用一次:用来决定"桥是中途重启(需回填本局聊天)还是游戏还没开(不回放旧日志)"。
// 注意:execFileSync 会阻塞整个 Node 事件循环(悬浮窗轮询也一起卡),所以超时收紧到
// 1.5s,避免系统繁忙/杀软拦截 tasklist 时桥"假死"数秒。这里仍保留同步实现是有意的:
// 首轮 tail 必须当场知道结果,否则 prime 回填会漏(改成异步会丢"桥重启前的聊天")。
function isGameRunningSync() {
  const gameExe = String((activeConfig && activeConfig.watchGameExe) || "deadlock.exe");
  try {
    const out = execFileSync(
      "tasklist",
      ["/FI", "IMAGENAME eq " + gameExe, "/FO", "CSV", "/NH"],
      { windowsHide: true, timeout: 1500, encoding: "utf8" }
    );
    return String(out || "").toLowerCase().indexOf(gameExe.toLowerCase()) !== -1;
  } catch (e) {
    return false;
  }
}

// ---------- 悬浮窗:检测到游戏启动时自动拉起窗口 ----------
// 与 watchGame 无关(那个开关管的是"游戏退出时关桥"),由 config.overlay.autoOpen 控制。
const OVERLAY_WATCH_INTERVAL_MS = 5000;
const OVERLAY_BROWSERS = [
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
];
let overlayGameSeen = false;
let overlayWatchTimer = null;

function findOverlayBrowser() {
  for (const p of OVERLAY_BROWSERS) {
    try {
      if (fs.existsSync(p)) return p;
    } catch (e) {}
  }
  return "";
}

// 原生 WPF 窗口(真透明 + 贴边收起);浏览器窗口只能做到"整页变淡",做不出真正的
// 透明底板,所以 native 是默认模式,web 仅作回退。
const OVERLAY_NATIVE_SCRIPT = path.join(__dirname, "..", "scripts", "overlay_window.ps1");
const POWERSHELL_EXE = process.env.SystemRoot
  ? path.join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
  : "powershell.exe";

// 上一次拉的窗口若还活着,先关掉,避免桥重启后堆出多个悬浮窗。
// 注意命令里用字符串拼接而不是直接写 "overlay_window.ps1",否则这条 -Command 自己
// 的 CommandLine 也会命中过滤条件,把自己一起杀掉。
function killOverlayNative(onDone) {
  const needle = "'*overlay_window" + ".ps1*'";
  const cmd =
    "Get-CimInstance Win32_Process -Filter \"Name='powershell.exe'\" | " +
    "Where-Object { $_.CommandLine -like " + needle + " } | " +
    "ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }";
  execFile(POWERSHELL_EXE, ["-NoProfile", "-Command", cmd], { windowsHide: true }, function () {
    if (typeof onDone === "function") onDone();
  });
}

function launchOverlayNative() {
  execFile(
    POWERSHELL_EXE,
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-File", OVERLAY_NATIVE_SCRIPT, "-Silent"],
    { windowsHide: true },
    function (err) {
      if (err) log("warn", "悬浮窗(native)退出: " + ((err && err.message) || String(err)));
    }
  );
}

function openOverlayNative() {
  try {
    if (!fs.existsSync(OVERLAY_NATIVE_SCRIPT)) return false;
  } catch (e) {
    return false;
  }
  // 必须等旧窗口真正被关闭(互斥锁释放)后再启动新窗口。此前是"发完 kill 命令等 600ms 就启动",
  // 旧进程还活着时新进程会因拿不到 Named Mutex 直接退出——表现为"重新打开游戏后悬浮窗有时不出来"。
  killOverlayNative(function () {
    setTimeout(launchOverlayNative, 250);
  });
  return true;
}

function openOverlayBrowser(url) {
  const exe = findOverlayBrowser();
  if (!exe) {
    log("warn", "未找到 Edge/Chrome,请手动用浏览器打开悬浮窗: " + url);
    return;
  }
  // --app 生成无地址栏的小窗口;独立的 user-data-dir 保证已经开着的浏览器不会把
  // 新窗口合并成标签页(否则 --app 在已运行实例上会被忽略)。profile 放临时目录,不污染项目。
  const profile = path.join(os.tmpdir(), "babeltower-overlay-profile");
  execFile(
    exe,
    ["--app=" + url, "--window-size=330,450", "--window-position=40,60", "--user-data-dir=" + profile],
    { windowsHide: true },
    function (err) {
      if (err) log("warn", "悬浮窗窗口启动失败: " + ((err && err.message) || String(err)));
    }
  );
}

function openOverlayWindow(url) {
  const cfgO = configStore.load();
  const ov = cfgO.overlay || {};
  if (ov.mode !== "web" && openOverlayNative()) return;
  openOverlayBrowser(url);
}

// 关闭悬浮窗(游戏退出时调用)。native 模式有进程句柄可以直接杀;
// web 模式是外部浏览器窗口, 桥拿不到句柄, 无法可靠关闭, 这里只记录一条日志。
function closeOverlayWindow() {
  // 游戏退出 = 本局结束:清空聊天缓冲(即使悬浮窗没能被关掉, 也会因会话标识变化而清屏),
  // 否则下次打开游戏时会把上一局的聊天当成当前聊天显示出来。
  overlay.clearMessages();
  const ov = (configStore.load().overlay) || {};
  if (ov.mode === "web") {
    log("info", "web 模式下悬浮窗是外部浏览器窗口, 需手动关闭");
    return;
  }
  killOverlayNative();
}

function checkOverlayGame() {
  const cfgO = configStore.load();
  const ov = cfgO.overlay || {};
  if (ov.enabled === false || ov.autoOpen === false) return; // 关闭后不再轮询
  const gameExe = String(cfgO.watchGameExe || "deadlock.exe").toLowerCase();
  execFile(
    "tasklist",
    ["/FI", "IMAGENAME eq " + gameExe, "/FO", "CSV", "/NH"],
    { windowsHide: true },
    function (err, stdout) {
      if (!err) {
        const running = String(stdout || "").toLowerCase().indexOf(gameExe) !== -1;
        if (running && !overlayGameSeen) {
          overlayGameSeen = true;
          const url = "http://127.0.0.1:" + PORT + "/overlay";
          log("info", "检测到 " + gameExe + ",打开翻译悬浮窗: " + url);
          openOverlayWindow(url);
        } else if (!running && overlayGameSeen) {
          // 游戏退出 -> 一并关闭悬浮窗。此前这里只把标志置回 false, 窗口会一直留在
          // 桌面上(面板和字幕层都属同一进程, 一起关掉)。
          overlayGameSeen = false;
          log("info", "检测到 " + gameExe + " 已退出,关闭翻译悬浮窗");
          closeOverlayWindow();
        }
      }
      overlayWatchTimer = setTimeout(checkOverlayGame, OVERLAY_WATCH_INTERVAL_MS);
    }
  );
}

function startOverlayWatch() {
  if (process.argv.indexOf("--no-overlay") !== -1) return;
  const ov = (activeConfig && activeConfig.overlay) || {};
  if (ov.enabled === false) return;
  const url = "http://127.0.0.1:" + PORT + "/overlay";
  log("info", "翻译悬浮窗地址: " + url);
  if (ov.autoOpen === false) return;
  checkOverlayGame();
}

// ---------- 请求体解析 ----------
function readBody(req, onDone) {
  let raw = "";
  let size = 0;
  let tooBig = false;
  req.on("data", (chunk) => {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      tooBig = true;
      req.destroy();
      return;
    }
    raw += chunk;
  });
  req.on("end", () => {
    if (tooBig) {
      onDone(new Error("body_too_large"));
      return;
    }
    onDone(null, raw);
  });
  req.on("error", (e) => onDone(e));
}

function parseJson(raw) {
  try {
    return JSON.parse(raw || "{}");
  } catch (e) {
    return null;
  }
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(body);
}

// ---------- 聊天日志(按比赛 ID 划分) ----------
function safeMatchId(id) {
  // 只保留字母数字与 - _ . 防止路径穿越
  return String(id || "unknown").replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 64) || "unknown";
}

function normBridgeName(name) {
  return String(name || "").replace(/^\[[^\]]+\]\s*/, "").trim().toLowerCase();
}

// Deadlock 的 Panorama 全局 API 在当前版本会抛 Code generation 错误,导致
// 客户端只能回退到 session_。桥在本地读取游戏 console.log 兜底。
// 旧实现只读尾部 512KB,比赛打几分钟后 'Lobby ... for Match N created' 就
// 被刷出窗口(实测 1.9MB 日志里该行在 29% 处)。改为增量扫描:记录上次字节偏移,
// 每次只读新增部分,兼容日志增长与轮转/清空。同时从连接行解析本机玩家昵称+steamid。
// 默认 console.log 路径(config.deadlockConsoleLog 未配时的兜底)。
// 优先走自动探测:config 显式路径 > Steam 常见发行位置(E: 盘优先,兼容 C:/D: 等)。
// 全部不存在则返回空串,readLatestGameMatchId 静默跳过(不影响桥启动)。
function resolveConsoleLogPath(cfg) {
  const explicit = String((cfg && cfg.deadlockConsoleLog) || "").trim();
  if (explicit) return explicit;
  const candidates = [
    "E:/Steam/steamapps/common/Deadlock/game/citadel/console.log",
    "C:/Steam/steamapps/common/Deadlock/game/citadel/console.log",
    "D:/Steam/steamapps/common/Deadlock/game/citadel/console.log",
    "C:/Program Files (x86)/Steam/steamapps/common/Deadlock/game/citadel/console.log",
  ];
  for (const p of candidates) {
    try { if (fs.existsSync(p)) return p; } catch (e) {}
  }
  return "";
}
// console.log 每次游戏启动会被清空重写:仅靠 stat.size >= offset 判断增量会从错位
// 字节开始读,永远错过本次比赛的 created 行(实际出现过旧 matchId 被写进新日志)。
// 用“边界指纹”检测重写:记录上次扫描结束时文件尾部若干字节,下次扫描先校验同位置
// 的字节,不一致则从头全扫(单次开销可接受,之后仍增量)。
const MATCH_LOG_FINGERPRINT_LEN = 256;
const MATCH_LOG_MAX_CHUNK = 8 * 1024 * 1024;
let gameMatchFile = { path: "", offset: 0, tail: "", id: "", selfName: "", selfId: "", fingerprint: null, idRetainedAt: 0, retainedId: "" };
const MATCH_ID_GRACE_MS = 120 * 1000; // keep returning the finished match id for 120s after lobby destroy (covers post-game flush)
const MIGRATE_SESSION_FRESH_MS = 5 * 60 * 1000; // only migrate session files written within the last 5 minutes
const IDENTITY_CACHE_FILENAME = "identity_cache.json"; // cross-match nickname -> steamid cache (passive profile-card collection)
function readLatestGameMatchId(cfg) {
  const file = resolveConsoleLogPath(cfg);
  if (!file) return "";
  try {
    if (gameMatchFile.path !== file) {
      gameMatchFile = { path: file, offset: 0, tail: "", id: "", selfName: "", selfId: "", fingerprint: null, idRetainedAt: 0, retainedId: "" };
    }
    const stat = fs.statSync(file);
    let reset = false;
    if (stat.size < gameMatchFile.offset) {
      reset = true;
    } else if (gameMatchFile.fingerprint && gameMatchFile.offset > 0) {
      const probeStart = Math.max(0, gameMatchFile.offset - gameMatchFile.fingerprint.length);
      const probeLen = gameMatchFile.offset - probeStart;
      const probe = Buffer.alloc(probeLen);
      const probeFd = fs.openSync(file, "r");
      try {
        fs.readSync(probeFd, probe, 0, probeLen, probeStart);
      } finally {
        fs.closeSync(probeFd);
      }
      if (!probe.equals(gameMatchFile.fingerprint)) reset = true;
    }
    if (reset) {
      // 日志被游戏截断/重写:从头重扫,保留已解析的本地玩家身份
      gameMatchFile = { path: file, offset: 0, tail: "", id: "", selfName: gameMatchFile.selfName, selfId: gameMatchFile.selfId, fingerprint: null, idRetainedAt: 0, retainedId: "" };
    }
    const fd = fs.openSync(file, "r");
    try {
      let readFrom = gameMatchFile.offset;
      let advanced = 0;
      let tail = gameMatchFile.tail;
      while (readFrom < stat.size) {
        const len = Math.min(stat.size - readFrom, MATCH_LOG_MAX_CHUNK);
        const buf = Buffer.alloc(len);
        fs.readSync(fd, buf, 0, len, readFrom);
        const chunk = buf.toString("utf8");
        const lines = chunk.split("\n");
        lines[0] = tail + lines[0];
        tail = lines.pop();
        for (const raw of lines) {
          const line = raw.replace(/\r$/, "");
          let m;
          const ticketRe = /match_id=(\d+)/g;
          while ((m = ticketRe.exec(line))) { gameMatchFile.id = m[1]; gameMatchFile.idRetainedAt = 0; gameMatchFile.retainedId = ""; }
          const createdRe = /Lobby \d+ for Match (\d+) created/g;
          while ((m = createdRe.exec(line))) { gameMatchFile.id = m[1]; gameMatchFile.idRetainedAt = 0; gameMatchFile.retainedId = ""; }
          const destroyedRe = /Lobby \d+ for Match (\d+) destroyed/g;
          while ((m = destroyedRe.exec(line))) {
            if (String(m[1]) === String(gameMatchFile.id)) {
              gameMatchFile.retainedId = gameMatchFile.id;
              gameMatchFile.id = "";
              gameMatchFile.idRetainedAt = Date.now();
            }
          }
          // 本机身份:steamid:<id>@<ip> '<昵称>' 的 9 开头不是玩家账号,排除掉
          const selfRe = /steamid:(\d+)@\S+\s+'([^']+)'/g;
          while ((m = selfRe.exec(line))) {
            const nm = String(m[2] || "").trim();
            const sid = String(m[1] || "");
            if (nm && !/^9\d+$/.test(sid) && nm.toLowerCase() !== "server") {
              gameMatchFile.selfName = nm;
              gameMatchFile.selfId = sid;
            }
          }
        }
        readFrom += len;
        advanced += len;
        if (len < MATCH_LOG_MAX_CHUNK) break;
      }
      gameMatchFile.tail = tail;
      gameMatchFile.offset = stat.size;
      if (advanced > 0) {
        const fpLen = Math.min(MATCH_LOG_FINGERPRINT_LEN, advanced);
        const fp = Buffer.alloc(fpLen);
        fs.readSync(fd, fp, 0, fpLen, stat.size - fpLen);
        gameMatchFile.fingerprint = fp;
      }
    } finally {
      fs.closeSync(fd);
    }
    if (gameMatchFile.id) return gameMatchFile.id;
    if (gameMatchFile.idRetainedAt && gameMatchFile.retainedId && Date.now() - gameMatchFile.idRetainedAt < MATCH_ID_GRACE_MS) return gameMatchFile.retainedId;
    return "";
  } catch (e) {
    return gameMatchFile.id || "";
  }
}

// 跨局身份缓存:资料卡被动采集的 (昵称 -> steamid) 跨比赛累积,补齐后续比赛缺失的账号
let identityCache = null;
let identityCacheDir = "";
function loadIdentityCache(dir) {
  if (identityCache && identityCacheDir === dir) return identityCache;
  identityCacheDir = dir;
  identityCache = {};
  try {
    const raw = fs.readFileSync(path.join(dir, IDENTITY_CACHE_FILENAME), "utf8");
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") identityCache = parsed;
  } catch (e) {}
  return identityCache;
}
function saveIdentityCache(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, IDENTITY_CACHE_FILENAME), JSON.stringify(identityCache || {}), "utf8");
  } catch (e) {}
}

// 每场比赛的玩家身份表(昵称 -> { name, hero, heroId, steamid }),
// 用于把重复的 steamid/heroId 从消息行抽离成一次性的 player 记录。
const matchLogRoster = {};
const MATCH_LOG_ROSTER_MAX = 24; // 内存里最多保留 24 场的 roster,防止长期运行膨胀

// 客户端比赛早期拿不到真实 matchId 时一直写 session_文件;
// 桥端每次拿到真实比赛 id 就把最新的 session 文件并入真实文件,
// 避免"一场比赛两个日志文件"。迁移后删除 session 文件(幂等,重复调用无副作用)
function migrateLatestSessionFile(dir, realMatchId) {
  if (!dir || !realMatchId || String(realMatchId).indexOf("session_") === 0) return;
  let newest = "";
  let newestMtime = 0;
  let names = [];
  try { names = fs.readdirSync(dir); } catch (e) { return; }
  for (const name of names) {
    if (!/^session_[0-9]+\.jsonl$/.test(name)) continue;
    const p = path.join(dir, name);
    try {
      const st = fs.statSync(p);
      if (st.mtimeMs > newestMtime) { newestMtime = st.mtimeMs; newest = p; }
    } catch (e) {}
  }
  if (!newest) return;
  // Skip stale session files (e.g. leftover from the previous match) so they are not merged into the new match.
  if (Date.now() - newestMtime > MIGRATE_SESSION_FRESH_MS) return;
  const target = path.join(dir, realMatchId + ".jsonl");
  if (path.resolve(newest) === path.resolve(target)) return;
  const migrated = [];
  let ok = false;
  try {
    const raw = fs.readFileSync(newest, "utf8");
    for (const line of raw.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      let rec;
      try { rec = JSON.parse(trimmed); } catch (e) { continue; }
      if (!rec || rec.type === "meta") continue;
      if (rec.type === "msg" || rec.type === "player") delete rec.matchId;
      else if (rec.matchId === undefined || rec.matchId === "" || String(rec.matchId).indexOf("session_") === 0) rec.matchId = realMatchId;
      migrated.push(rec);
    }
    ok = true;
  } catch (e) {}
  if (!ok || !migrated.length) return;
  try {
    // Skip player records already present in the target file (same name+steamid+hero) to avoid duplicates.
    const seenPlayers = new Set();
    try {
      const rawTarget = fs.readFileSync(target, "utf8");
      for (const line of rawTarget.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        let rec;
        try { rec = JSON.parse(trimmed); } catch (e) { continue; }
        if (rec && rec.type === "player" && rec.name) seenPlayers.add(normBridgeName(rec.name) + "|" + String(rec.steamid || "") + "|" + String(rec.hero || ""));
      }
    } catch (e) {}
    const filtered = migrated.filter(function (r) {
      if (r.type === "player" && r.name && seenPlayers.has(normBridgeName(r.name) + "|" + String(r.steamid || "") + "|" + String(r.hero || ""))) return false;
      return true;
    });
    if (!filtered.length) { try { fs.unlinkSync(newest); } catch (e) {} return; }
    fs.appendFileSync(target, filtered.map(function (r) { return JSON.stringify(r); }).join("\n") + "\n", "utf8");
    fs.unlinkSync(newest);
    log("info", "session log migrated: " + path.basename(newest, ".jsonl") + " -> " + realMatchId + " (" + migrated.length + " lines)");
  } catch (e) {}
}

function pruneMatchLogRoster() {
  const keys = Object.keys(matchLogRoster);
  while (keys.length > MATCH_LOG_ROSTER_MAX) {
    const oldest = keys.shift();
    delete matchLogRoster[oldest];
  }
}

function appendChatLog(cfg, body) {
  const clientMatchId = safeMatchId(body.matchId || (body.lines && body.lines[0] && body.lines[0].matchId) || "");
  let matchId = clientMatchId;
  // 客户端没拿到真实 matchId 时,用游戏日志兜底;拿不到再保留 session_ 文件名。
  if (!matchId || matchId === "unknown" || matchId.indexOf("session_") === 0) {
    const liveMatchId = readLatestGameMatchId(cfg);
    if (liveMatchId) matchId = safeMatchId(liveMatchId);
  }
  let lines = Array.isArray(body.lines) ? body.lines : [];
  if (!lines.length) return 0;
  const dir = path.resolve(__dirname, "..", String((cfg.chatLog && cfg.chatLog.dir) || "logs/chat"));
  fs.mkdirSync(dir, { recursive: true });
  // 会话 session_ -> 真实比赛 id 迁移:客户端早期拿不到真实 matchId 时写的是 session 文件,
  // 一旦桥端从 console.log 兜底到真实 matchId,把 session 文件里的行合并进真实文件,
  // 避免同一局的行散落在两个文件。
  const sessionFile = (clientMatchId && clientMatchId !== matchId && clientMatchId.indexOf("session_") === 0)
    ? path.join(dir, clientMatchId + ".jsonl") : "";
  if (sessionFile && fs.existsSync(sessionFile)) {
    const migrated = [];
    let readOk = false;
    try {
      const raw = fs.readFileSync(sessionFile, "utf8");
      for (const line of raw.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        let rec;
        try { rec = JSON.parse(trimmed); } catch (e) { continue; }
        if (!rec || rec.type === "meta") continue;
        if (rec.matchId === undefined || rec.matchId === "" || String(rec.matchId).indexOf("session_") === 0) rec.matchId = matchId;
        if (rec.type === "player") delete rec.matchId;
        migrated.push(rec);
      }
      readOk = true;
    } catch (e) {}
    if (readOk) {
      if (migrated.length) lines = migrated.concat(lines);
      try { fs.unlinkSync(sessionFile); } catch (e) {}
    }
  }
  const file = path.join(dir, matchId + ".jsonl");
  const isNewFile = !fs.existsSync(file);
  // 每次拿到真实 id 都迁移最新 session 文件(幂等,无副作用)
  if (matchId && matchId.indexOf("session_") !== 0) migrateLatestSessionFile(dir, matchId);
  const roster = matchLogRoster[matchId] || (matchLogRoster[matchId] = {});
  pruneMatchLogRoster();
  const out = [];
  // 新文件首行写 meta(比赛 ID 只出现这一次,不再逐行重复)
  if (isNewFile) {
    out.push(JSON.stringify({ type: "meta", matchId: matchId, startedAt: new Date().toISOString() }));
  }
  for (const ln of lines) {
    const rawType = String(ln.type || "");
    if (rawType === "summary" || rawType === "meta" || rawType === "player") {
      const rec = Object.assign({}, ln);
      if (rec.matchId === undefined || rec.matchId === "" || String(rec.matchId).indexOf("session_") === 0) rec.matchId = matchId;
      delete rec.lines;
      // 玩家身份记录按昵称去重(同昵称同身份只写一次)
      if (rawType === "player") {
        const pkey = normBridgeName(rec.name);
        if (pkey) {
          const recHero = String(rec.hero || "");
          const recHeroId = String(rec.heroId || "");
          const prev = roster[pkey];
          let recId = String(rec.steamid || "");
          // 跨局身份缓存:资料卡被动采集的 (昵称->steamid) 跨比赛累积,补齐本次缺失的账号
          if (!recId) {
            const cached = loadIdentityCache(dir)[pkey];
            if (cached && cached.steamid) recId = String(cached.steamid);
          }
          if (recId) {
            loadIdentityCache(dir)[pkey] = { name: String(rec.name || ""), steamid: recId, hero: recHero, t: Date.now() };
            saveIdentityCache(dir);
          }
          const sameIdentity = !!(prev && prev.steamid === recId && prev.hero === recHero);
          if (sameIdentity) {
            // 同一身份(昵称+steamid+英雄)只写一次;仅补充缺失的 heroId/steamid,避免重复记录
            if (!prev.heroId && recHeroId) prev.heroId = recHeroId;
            if (!prev.steamid && recId) prev.steamid = recId;
            continue;
          }
          roster[pkey] = { name: String(rec.name || ""), hero: recHero, heroId: recHeroId, steamid: recId };
          if (recId && rec.steamid !== recId) rec.steamid = recId;
        }
        // player 记录不再重复 matchId(文件本身就是按比赛分的)
        delete rec.matchId;
      }
      out.push(JSON.stringify(rec));
      continue;
    }
    // 普通消息行:精简字段(去掉 matchId/heroId/steamid),身份抽离成 player 记录
    let steamid = String(ln.steamid || "");
    const own = !!ln.isOwn;
    const sender = String(ln.sender || "");
    if (!steamid && gameMatchFile && gameMatchFile.selfId) {
      // 本机玩家回填:从 console.log 连接行解析出的昵称/steamid,零交互零扫描
      const nameMatch = gameMatchFile.selfName && normBridgeName(sender) === normBridgeName(gameMatchFile.selfName);
      if (own || nameMatch) steamid = gameMatchFile.selfId;
    }
    const hero = String(ln.hero || "");
    const heroId = String(ln.heroId || "");
    const nameKey = normBridgeName(sender);
    if (nameKey && nameKey !== "<unknown>" && (steamid || hero || heroId)) {
      const prev = roster[nameKey];
      const sameHero = !!(prev && prev.hero === hero);
      const steamGained = !!steamid && (!prev || !prev.steamid);
      // 仅英雄变化或 steamid 首次拿到时补写 player 记录;heroId 单独变化不重复写
      if (!prev || !sameHero || steamGained) {
        const pRec = { type: "player", name: sender, hero: hero, heroId: heroId, steamid: steamid };
        if (prev) {
          if (!pRec.heroId && prev.heroId) pRec.heroId = prev.heroId;
          if (!pRec.steamid && prev.steamid) pRec.steamid = prev.steamid;
        }
        if (pRec.hero || pRec.heroId) out.push(JSON.stringify(pRec));
      }
      if (prev) {
        if (!prev.hero && hero) prev.hero = hero;
        if (!prev.heroId && heroId) prev.heroId = heroId;
        if (!prev.steamid && steamid) prev.steamid = steamid;
      } else {
        roster[nameKey] = { name: sender, hero: hero, heroId: heroId, steamid: steamid };
      }
    }
    out.push(JSON.stringify({
      type: "msg",
      t: String(ln.t || new Date().toISOString()),
      kind: String(ln.kind || "chat"),
      sender: sender,
      hero: hero,
      steamid: steamid,
      channel: String(ln.channel || ""),
      text: String(ln.text || "").slice(0, 2000),
    }));
  }
  // 同一批内按时间排序:客户端挂起条目超时兜底会乱序(meta/player 记录保持原位置)
  // out 里存的是 JSON 字符串,先解析出 msg 行排序,再按原位置回填
  const msgLines = [];
  const isMsg = [];
  for (let i = 0; i < out.length; i += 1) {
    let rec = null;
    try { rec = JSON.parse(out[i]); } catch (e) {}
    const m = !!(rec && rec.type === "msg");
    isMsg.push(m);
    if (m) msgLines.push(rec);
  }
  msgLines.sort(function (a, b) {
    const ta = String(a.t || "");
    const tb = String(b.t || "");
    return ta < tb ? -1 : ta > tb ? 1 : 0;
  });
  const orderedOut = [];
  let msgIdx = 0;
  for (let i = 0; i < out.length; i += 1) {
    if (isMsg[i]) orderedOut.push(JSON.stringify(msgLines[msgIdx++]));
    else orderedOut.push(out[i]);
  }
  fs.appendFileSync(file, orderedOut.join("\n") + "\n", "utf8");
  return out.length;
}
// ---------- 翻译执行 ----------
async function runTranslate(cfg, payload) {
  const provider = providerRegistry.getProvider(payload.provider || cfg.provider);
  if (!provider) {
    throw Object.assign(new Error("未知翻译服务商: " + (payload.provider || cfg.provider)), { status: 400 });
  }
  const text = String(payload.text || "").trim();
  if (!text) throw Object.assign(new Error("空文本"), { status: 400 });
  if (text.length > MAX_TEXT_CHARS) throw Object.assign(new Error("文本过长"), { status: 400 });

  // 词典直译优先:短词/常用语不走在线翻译,结果稳定(修复 gg 等短词译文=原文的抖动)
  // skipCache(连通性测试):词典/缓存都会让"测试通过"不经过服务商,必须绕过
  const dictHit = payload.skipCache ? null : dictionary.lookup(text, payload.targetLanguage || cfg.defaults.targetLanguage || "zh-Hans");
  if (dictHit) return dictHit;

  // 同语言直通:正文已经明显是目标语言时不调服务商,原文即译文。
  // 起因(第 107 轮)://cn 发「我想玩haze」,服务商把它改成 "haze"、词典组合直译把它改成「岚梦」。
  // 跳过 skipCache(服务商连通性测试) —— 那里必须真的打一次网络,否则测试会假通过。
  const earlyTargetLang = payload.targetLanguage || cfg.defaults.targetLanguage || "zh-Hans";
  if (!payload.skipCache && langGuard.looksAlreadyInTarget(text, earlyTargetLang)) {
    log("info", "passthrough (already " + earlyTargetLang + "): " + String(text).slice(0, 60).replace(/\s+/g, " "));
    return { translation: text, detectedLanguage: earlyTargetLang, viaPassthrough: true };
  }

  // 缓存命中:同文本直接返回上次结果(词典未覆盖的长句/短语重复出现时,零网络延迟)
  const targetLang = payload.targetLanguage || cfg.defaults.targetLanguage || "zh-Hans";
  const cached = payload.skipCache ? null : transCacheGet(text, targetLang);
  if (cached) {
    log("info", "cache hit: " + String(text).slice(0, 60).replace(/\s+/g, " "));
    return { translation: cached.translation, detectedLanguage: cached.detectedLanguage, viaCache: true };
  }

  const providerCfg = (cfg[provider.id] || {});
  const baseOpts = {
    sourceLanguage: payload.sourceLanguage || cfg.defaults.sourceLanguage || "auto",
    targetLanguage: payload.targetLanguage || cfg.defaults.targetLanguage || "zh-Hans",
    timeoutMs: Number(payload.timeoutMs) || cfg.timeoutMs,
  };
  const errors = [];
  // 预算切分:以前主服务商能一直接到 timeoutMs(15s),再乘上行数(3 行 = 45s),
  // 出站预算早被吃光 → "Key 失效也不白切到 bing"(2026-12-11 实机)。
  // 现在主阶段只用 55%(上限 9s),剩下的给回退链(bing 通常 <1s)。
  const totalBudgetMs = Math.max(3000, Number(baseOpts.timeoutMs) || 15000);
  const t0 = Date.now();
  const primaryBudgetMs = Math.max(2500, Math.min(Math.round(totalBudgetMs * 0.55), 9000));
  const primaryOpts = Object.assign({}, baseOpts, {
    timeoutMs: primaryBudgetMs,
    deadlineAt: Date.now() + primaryBudgetMs,
    // 端点行共用全局开关:思考型模型默认关思考(否则 reasoning_content 会把预算/正文吃光)
    disableThinking: providerCfg.disableThinking !== false,
  });
  // v2.3.0:openai 类走多端点 + Key 池(行序回退,行内 Key 轮询/自动冷却)
  const openaiRows = Array.isArray(providerCfg.providers) ? providerCfg.providers : [];
  if (provider.id === "openai" && openaiRows.length) {
    const rowsResult = await provider.translateRows(text, primaryOpts, openaiRows);
    if (!rowsResult.error) {
      return rowsResult;
    }
    errors.push(rowsResult.error.message);
  } else {
    try {
      const primaryTimeoutMs = Math.min(Number(primaryOpts.timeoutMs) || 15000, 9000);
      const result = await provider.translate(text, Object.assign({}, baseOpts, {
        apiKey: providerCfg.apiKey,
        region: providerCfg.region,
        endpoint: providerCfg.endpoint,
        baseUrl: providerCfg.baseUrl,
        model: providerCfg.model,
        timeoutMs: primaryTimeoutMs,
        // DeepSeek v4 等默认开思考的模型:翻译任务关闭思考,降低延迟
        disableThinking: providerCfg.disableThinking !== false,
      }));
      return Object.assign(result, { provider: provider.id });
    } catch (e) {
      errors.push(provider.id + ": " + (e && e.message ? e.message : String(e)));
    }
  }

  // 回退链:按配置依次尝试备用服务商(只尝试已配置 Key 的,避免连环失败浪费时间)
  // noFallback(指定服务商的连通性测试):主服务商失败就如实报错,不回退兜底
  // 否则"测试 Google 失败但 bing 兜底成功"会误报该服务商可用
  let fallbacks = Array.isArray(cfg.fallbackProviders) ? cfg.fallbackProviders.slice() : [];
  if (payload.noFallback) fallbacks = [];
  else {
    // Bing 免 Key 恒兜底:回退链末尾隐式补 bing(主服务商本身是 bing 时不重复)
    if (provider.id !== "bing" && fallbacks.indexOf("bing") === -1) fallbacks.push("bing");
  }
  for (const pid of fallbacks) {
    if (pid === provider.id) continue;
    const fb = providerRegistry.getProvider(pid);
    if (!fb) continue;
    const fc = (cfg[pid] || {});
    // 需要 Key 的服务商没配 Key 就跳过
    if (pid !== "bing" && !fc.apiKey && !(Array.isArray(fc.providers) && fc.providers.length)) continue;
    // 回退用「剩下的预算」,不再各自重新计 15s(否则 3 层回退能拖到 45s)
    const fbBudgetMs = Math.max(2500, totalBudgetMs - (Date.now() - t0));
    const fbOpts = Object.assign({}, baseOpts, {
      timeoutMs: fbBudgetMs,
      deadlineAt: Date.now() + fbBudgetMs,
      disableThinking: fc.disableThinking !== false,
    });
    try {
      // 备用里的 openai 类也走多端点(有行才走,没有退回单 Key 旧路)
      if (pid === "openai" && Array.isArray(fc.providers) && fc.providers.length) {
        const rr = await fb.translateRows(text, fbOpts, fc.providers);
        if (!rr.error) {
          log("info", "fallback -> openai(rows): " + (rr.viaRow || ""));
          return Object.assign(rr, { provider: pid, viaFallback: true });
        }
        errors.push(rr.error.message);
        continue;
      }
      const fbResult = await fb.translate(text, Object.assign({}, fbOpts, {
        apiKey: fc.apiKey,
        region: fc.region,
        endpoint: fc.endpoint,
        baseUrl: fc.baseUrl,
        model: fc.model,
      }));
      log("info", "fallback -> " + pid + " (primary " + provider.id + " failed: " + (errors[0] || "").slice(0, 80) + ")");
      return Object.assign(fbResult, { provider: pid, viaFallback: true });
    } catch (e2) {
      errors.push(pid + ": " + (e2 && e2.message ? e2.message : String(e2)));
    }
  }

  const last = new Error(errors.join(" | "));
  last.status = 502;
  throw last;
}

// ---------- 桥页面(供游戏内隐藏 HTML 面板加载) ----------
function bridgePage(query) {
  const id = String(query.get("id") || "x");
  const op = String(query.get("op") || "translate");
  const safeId = JSON.stringify(id);

  // 页面 JS:同源调用受限 API,结果写回 document.title(前缀 LCT + 请求 id)。
  // Panorama 侧轮询 panel.title 读取,按 id 前缀匹配响应。
  return [
    "<!DOCTYPE html><html><head><meta charset=\"utf-8\"><title>lct-bridge</title></head><body>",
    "<script>",
    "(function(){",
    "var id=" + safeId + ";",
    "var q=new URLSearchParams(location.search);",
    "var op='" + String(op).replace(/[^a-z]/g, "") + "';",
    "var done=false;",
    "function out(p){var s='LCT'+id+JSON.stringify(p);",
    "try{document.title=s;}catch(e){}",
    "try{location.hash='#'+encodeURIComponent(s);}catch(e){}",
    "}",
    "try{document.title='lct-alive';}catch(e){}",
    "var t=Math.max(Number(q.get('timeoutMs'))||8000,8000);",
    "setTimeout(function(){if(!done){done=true;out({ok:false,error:'bridge_timeout'});}},t);",
    "var req={operation:op,text:q.get('text')||'',sourceLanguage:q.get('source')||'auto',targetLanguage:q.get('target')||'zh-Hans',timeoutMs:Number(q.get('timeoutMs'))||undefined};",
    "var d=q.get('d');if(d){try{req=JSON.parse(d);}catch(e){}}",
    "var path='/api/v1/'+(op==='translate'?'translate':op);",
    "var fetchOpts={method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(req)};",
    "if(op==='health'){fetchOpts={method:'GET'};}",
    "fetch(path,fetchOpts)",
    ".then(function(r){return r.json();})",
    ".then(function(j){if(done)return;done=true;out(j);})",
    ".catch(function(e){if(done)return;done=true;out({ok:false,error:String(e)});});",
    "})();",
    "</script></body></html>",
  ].join("");
}

// ---------- API 路由 ----------
// GET 兼容:游戏侧 $.AsyncWebRequest 只能发 GET,请求体通过 ?d=<JSON> 传递;
// 无 d 时 translate/test 用 query 参数(text/source/target/provider)构造。
function bodyFromRequest(url, bodyObj) {
  if (bodyObj) return bodyObj;
  const d = url.searchParams.get("d");
  if (d) {
    try { return JSON.parse(d); } catch (e) {}
  }
  if (url.pathname === "/api/v1/translate") {
    return {
      text: url.searchParams.get("text") || "",
      sourceLanguage: url.searchParams.get("source") || "auto",
      targetLanguage: url.searchParams.get("target") || "zh-Hans",
      provider: url.searchParams.get("provider") || undefined,
      timeoutMs: Number(url.searchParams.get("timeoutMs")) || undefined,
    };
  }
  return null;
}

async function handleApi(req, res, url, bodyObj) {
  const p = url.pathname;

  if (p === "/api/v1/diag" && (req.method === "POST" || req.method === "GET")) {
    bodyObj = bodyFromRequest(url, bodyObj);
    if (!bodyObj) return sendJson(res, 400, { ok: false, error: "bad_json" });
    const msg = String(bodyObj.msg || "").slice(0, 2000);
    if (msg) log("info", "[diag] PANORAMA: " + msg);
    sendJson(res, 200, { ok: true });
    return;
  }

  if (p === "/api/v1/log" && (req.method === "POST" || req.method === "GET")) {
    bodyObj = bodyFromRequest(url, bodyObj);
    if (!bodyObj) return sendJson(res, 400, { ok: false, error: "bad_json" });
    const cfgL = configStore.load();
    if (!(cfgL.chatLog && cfgL.chatLog.enabled)) return sendJson(res, 200, { ok: true, skipped: "chat_log_disabled" });
    try {
      const n = appendChatLog(cfgL, bodyObj);
      sendJson(res, 200, { ok: true, written: n });
    } catch (e) {
      log("warn", "chat log write failed: " + (e && e.message ? e.message : String(e)));
      sendJson(res, 500, { ok: false, error: "chat_log_write_failed" });
    }
    return;
  }

  if (p === "/api/v1/health") {
    const cfgH = configStore.load();
    sendJson(res, 200, {
      ok: true,
      name: "DeadlockLingua Bridge",
      version: readVersion(),
      provider: cfgH.provider,
      providers: providerRegistry.listProviders(),
      fallbackProviders: Array.isArray(cfgH.fallbackProviders) ? cfgH.fallbackProviders : [],
      chatLog: Object.assign({ enabled: true, dir: "logs/chat" }, cfgH.chatLog || {}),
    });
    return;
  }

  if (p === "/api/v1/translate" && (req.method === "POST" || req.method === "GET")) {
    bodyObj = bodyFromRequest(url, bodyObj);
    if (!bodyObj || !String(bodyObj.text || "").trim()) return sendJson(res, 400, { ok: false, error: "bad_json" });
    const cfg = configStore.load();
    try {
      const result = await runTranslate(cfg, bodyObj);
      // 缓存非词典命中结果(词典结果本身零延迟,无需缓存;缓存命中已直接返回)
      if (result && !result.viaDictionary && !result.viaCache) {
        transCacheSet(
          String(bodyObj.text || "").trim(),
          bodyObj.targetLanguage || cfg.defaults.targetLanguage || "zh-Hans",
          result.translation,
          result.detectedLanguage
        );
      }
      // 自适应学习:每次成功翻译都记录(含缓存命中——缓存命中同样是"该文本又出现一次"),
      // 高频词(同一译文 >= 3 次)自动固化进词典。词典内部会跳过已在表内的词。
      if (result && !result.viaDictionary) {
        dictionary.record(
          String(bodyObj.text || "").trim(),
          bodyObj.targetLanguage || cfg.defaults.targetLanguage || "zh-Hans",
          result.translation,
          result.detectedLanguage
        );
      }
      log("info", "translate ok: " + String(bodyObj.text || "").slice(0, 60).replace(/\s+/g, " "));
      sendJson(res, 200, {
        ok: true,
        translation: result.translation,
        detectedLanguage: result.detectedLanguage,
      });
    } catch (e) {
      log("warn", "translate failed: " + (e && e.message ? e.message : String(e)));
      sendJson(res, e && e.status ? e.status : 502, { ok: false, error: (e && e.message) || "unknown_error" });
    }
    return;
  }

  // 悬浮窗:轮询最近聊天(游戏 -> console.log -> 桥 -> 浏览器窗口)
  if (p === "/api/v1/overlay/messages") {
    const after = Number(url.searchParams.get("after")) || 0;
    const cfgO = configStore.load();
    sendJson(res, 200, {
      ok: true,
      messages: overlay.list(after),
      latest: overlay.latestSeq(),
      // 会话标识:桥重启/进新一局/游戏退出都会变,悬浮窗据此清屏,避免旧聊天残留
      session: overlay.sessionId(),
      target: (cfgO.defaults && cfgO.defaults.targetLanguage) || "zh-Hans",
      outgoingTarget: (cfgO.ui && cfgO.ui.outgoingTarget) || "en",
      provider: cfgO.provider,
    });
    return;
  }

  // 悬浮窗:中文 -> 英文(用户自己复制到剪贴板后回游戏 Ctrl+V)
  if (p === "/api/v1/overlay/translate" && (req.method === "POST" || req.method === "GET")) {
    bodyObj = bodyFromRequest(url, bodyObj) || {};
    const outText = String(bodyObj.text || "").trim();
    if (!outText) return sendJson(res, 400, { ok: false, error: "empty_text" });
    const cfgT = configStore.load();
    try {
      const result = await runTranslate(cfgT, {
        text: outText,
        sourceLanguage: bodyObj.sourceLanguage || (cfgT.defaults && cfgT.defaults.sourceLanguage) || "auto",
        targetLanguage: bodyObj.targetLanguage || (cfgT.ui && cfgT.ui.outgoingTarget) || "en",
      });
      log("info", "overlay translate ok: " + outText.slice(0, 40).replace(/\s+/g, " "));
      sendJson(res, 200, { ok: true, translation: result.translation, detectedLanguage: result.detectedLanguage });
    } catch (e) {
      log("warn", "overlay translate failed: " + ((e && e.message) || String(e)));
      sendJson(res, e && e.status ? e.status : 502, { ok: false, error: (e && e.message) || "unknown_error" });
    }
    return;
  }

  if (p === "/api/v1/providers/test" && (req.method === "POST" || req.method === "GET")) {
    // v2.3.0:网页设置页「测试连接」—— 对指定端点行(或指定 Key)发一句小请求
    // v2.3.2:支持测试**尚未保存**的编辑(baseUrl/model/key),否则用户填了新 Key
    //         点测试,测的却是磁盘上的旧行(空 Key)→ 永远“测试失败”(2026-12-11 实机)。
    const bodyT = bodyFromRequest(url, bodyObj) || {};
    const cfgT = configStore.load();
    const rows = ((cfgT.openai && cfgT.openai.providers) || []);
    const saved = rows.find(function (r) { return r.id === bodyT.rowId; }) || rows[0] || null;
    const row = Object.assign({}, saved || {
      id: bodyT.rowId || "__adhoc__",
      name: bodyT.name || "未命名端点",
      baseUrl: "",
      model: "",
      enabled: true,
      keys: [],
    });
    if (typeof bodyT.baseUrl === "string" && bodyT.baseUrl) row.baseUrl = bodyT.baseUrl.trim();
    if (typeof bodyT.model === "string" && bodyT.model) row.model = bodyT.model.trim();
    // 页面传来的 Key:明文才用;打码哨兵(含 …,与 config.maskKeyValue 同格式)一律忽略,
    // 否则会拿 "sk-…3456" 当真实 Key 去测,必然 401。
    const looksMasked = function (v) {
      return !v || v === "********" || String(v).indexOf("…") !== -1 || String(v).indexOf("\uFFFD") !== -1;
    };
    if (typeof bodyT.apiKey === "string" && !looksMasked(bodyT.apiKey)) {
      row.keys = [{ id: "__adhoc__", value: bodyT.apiKey.trim(), enabled: true }];
    } else if (Array.isArray(bodyT.keys) && bodyT.keys.length) {
      const inline = bodyT.keys.filter(function (k) { return k && k.enabled !== false && !looksMasked(k.value); })
        .map(function (k) { return { id: String(k.id || "__adhoc__"), value: String(k.value).trim(), enabled: true }; });
      if (inline.length) row.keys = inline;
    }
    const openaiMod = require("./providers/openai");
    const out = await openaiMod.testRow(row, bodyT.keyId, 15000);
    log("info", "providers/test " + (row.name || row.id) + " model=" + (row.model || "-") +
      " -> " + (out.ok ? "ok " + out.latencyMs + "ms" : "fail " + String(out.error || "").slice(0, 120)));
    sendJson(res, 200, out);
    return;
  }

  if (p === "/api/v1/providers/models" && (req.method === "POST" || req.method === "GET")) {
    // v2.3.1:网页设置页「获取可用模型」—— 打端点 /models(Ollama 本地免 Key)
    // 支持两种入参: ① rowId = 已保存的端点行; ② baseUrl(+key) = 尚未保存的新端点(页面添加卡里直接拉)
    const bodyM = bodyFromRequest(url, bodyObj) || {};
    const cfgM = configStore.load();
    const rowsM = ((cfgM.openai && cfgM.openai.providers) || []);
    let rowM;
    if (bodyM.rowId) {
      rowM = rowsM.find(function (r) { return r.id === bodyM.rowId; }) || rowsM[0];
    } else if (bodyM.baseUrl) {
      rowM = {
        id: "__adhoc__", baseUrl: String(bodyM.baseUrl), model: bodyM.model,
        enabled: true,
        keys: bodyM.key ? [{ id: "__adhoc_key__", value: String(bodyM.key), enabled: true }] : [],
      };
    }
    if (!rowM) return sendJson(res, 404, { ok: false, error: "no_provider_row" });
    const openaiModM = require("./providers/openai");
    const outM = await openaiModM.fetchModels(rowM, 8000);
    sendJson(res, 200, outM);
    return;
  }

  if (p === "/api/v1/test" && (req.method === "POST" || req.method === "GET")) {
    const cfg = configStore.load();
    const tBody = bodyFromRequest(url, bodyObj) || {};
    // 网页设置页 Key 卡片「测试连通性」:带 provider 参数 = 只测该服务商(不兜底、不碰词典/缓存,
    // 如实报告这一家是否可用);不带参数 = 沿用旧行为(当前主服务商 + 回退链)
    const explicitProvider = (typeof tBody.provider === "string" && tBody.provider) ||
      url.searchParams.get("provider") || undefined;
    const t0 = Date.now();
    try {
      const result = await runTranslate(cfg, {
        text: tBody.text || "hello",
        targetLanguage: tBody.targetLanguage || "zh-Hans",
        sourceLanguage: tBody.sourceLanguage || "auto",
        provider: explicitProvider,
        noFallback: !!explicitProvider,
        skipCache: !!explicitProvider,
      });
      log("info", "test ok" + (explicitProvider ? " (provider=" + explicitProvider + ")" : ""));
      // latencyMs = 该次 runTranslate 全链路耗时(网页设置页 Key 卡片就地显示用;服务端计时更准)
      sendJson(res, 200, { ok: true, translation: result.translation, message: "连接成功", latencyMs: Date.now() - t0 });
    } catch (e) {
      log("warn", "test failed: " + (e && e.message ? e.message : String(e)));
      sendJson(res, 200, { ok: false, error: (e && e.message) || "unknown_error", latencyMs: Date.now() - t0 });
    }
    return;
  }

  if (p === "/api/v1/config") {
    if (req.method === "GET") {
      // GET + d 参数:游戏侧 AsyncWebRequest 保存配置(读配置保持无 d)
      const d = url.searchParams.get("d");
      if (d) {
        let saveBody = null;
        try { saveBody = JSON.parse(d); } catch {}
        if (saveBody && saveBody.config) {
          const current = configStore.load();
          const next = configStore.applyMaskedUpdate(current, saveBody.config || {});
          configStore.save(next);
          activeConfig = next;
          log("info", "config saved (GET)");
          sendJson(res, 200, { ok: true, config: configStore.mask(next) });
          return;
        }
      }
      sendJson(res, 200, { ok: true, config: configStore.mask(configStore.load()) });
      return;
    }
    if (req.method === "POST") {
      if (!bodyObj) return sendJson(res, 400, { ok: false, error: "bad_json" });
      const current = configStore.load();
      const next = configStore.applyMaskedUpdate(current, bodyObj.config || {});
      configStore.save(next);
      activeConfig = next;
      log("info", "config saved");
      sendJson(res, 200, { ok: true, config: configStore.mask(next) });
      return;
    }
  }

  sendJson(res, 404, { ok: false, error: "not_found" });
}

// 游戏侧的 diagLog/diagOnce 现在只打 console.log(不再走 BTIPC —— 位信道每轮只有
// 10 字节,一条诊断要好几秒,会把单槽翻译队列堵死)。这里把它们捡回来写进 bridge.log,
// 保持与旧 /api/v1/diag 完全一样的格式,免得诊断信息在游戏内版本切换后凭空消失。
function handleGameDiagLine(line) {
  const s = String(line || "");
  const at = s.indexOf("[LCT] [diag]");
  if (at < 0) return false;
  const msg = s.slice(at + "[LCT] [diag]".length).trim().slice(0, 2000);
  if (msg) log("info", "[diag] PANORAMA: " + msg);
  return true;
}

// 版本号唯一来源:仓库根的 VERSION 文件(避免各处再写死一个会过期的字面量 —— 之前这里
// 硬编码 "1.0.0",而 /api/v1/health 还自称 "Babel Tower Bridge")。
let versionCache = null;
function readVersion() {
  if (versionCache !== null) return versionCache;
  try {
    versionCache = fs.readFileSync(path.join(__dirname, "..", "VERSION"), "utf8").trim() || "0.0.0";
  } catch {
    versionCache = "0.0.0";
  }
  return versionCache;
}

// 网页设置页(服务商 / API Key 等一次性配置)。按 mtime 失效:改了 settings_page.html
// 后 F5 就能看到新页,不必重启桥(旧版「读盘一次缓存到进程退出」导致页面陈旧,用户以为添加失效)
let settingsPageCache = null;
let settingsPageMtime = 0;
function settingsPageHtml() {
  try {
    const st = fs.statSync(path.join(__dirname, "settings_page.html"));
    if (settingsPageCache === null || st.mtimeMs !== settingsPageMtime) {
      settingsPageCache = fs.readFileSync(path.join(__dirname, "settings_page.html"), "utf8");
      settingsPageMtime = st.mtimeMs;
    }
  } catch (e) {
    // 文件缺失/读失败:有旧缓存用旧缓存,没有才下发错误页
    if (settingsPageCache === null) {
      settingsPageCache = "<!doctype html><meta charset=\"utf-8\"><p>settings_page.html 读取失败: " +
        ((e && e.message) || "") + "</p>";
    }
  }
  return settingsPageCache;
}

// ---------- BTIPC 双向信道(游戏内译文显示) ----------
// 协议规格见 docs/btipc-v1.md。上行 = 游戏写 console.log 里的 `[LCT] BTIPC REQ` 结构化单行;
// 下行 = 桥用 GET /btipc/dl 按位回 HTTP 状态码(200+PNG = 位1 / 404 = 位0),游戏侧 128 个
// 隐藏 Image 面板各自读回自己那一位。与悬浮窗的 [LCT-CHAT] 单向通道并列,两条线复用同一个
// console.log tail,但 BTIPC 是双向的 —— 它让译文能重新回到游戏内的聊天行。
const btipc = btipcTransport.createTransport({
  log: log,
  // target 为 null 时用桥配置的默认目标语言(裸文本请求走这里)
  translate: async (text, target) => {
    const cfgB = configStore.load();
    const safeTarget = (target && /^[A-Za-z0-9-]{1,16}$/.test(target))
      ? target
      : ((cfgB.defaults && cfgB.defaults.targetLanguage) || "zh-Hans");
    const result = await runTranslate(cfgB, { text: text, targetLanguage: safeTarget });
    return result && result.translation ? result.translation : "";
  },
  test: async () => {
    try {
      const result = await runTranslate(configStore.load(), { text: "hello", targetLanguage: "zh-Hans" });
      return JSON.stringify({ ok: true, translation: result.translation, message: "连接成功" });
    } catch (e) {
      return JSON.stringify({ ok: false, error: (e && e.message) || "unknown_error" });
    }
  },
  // 游戏侧开机同步专用(**不是**整份配置)。
  // 整份 masked 配置 1312 字节 = 132 帧,超过协议 128 帧上限 → op=config 走位信道必失败;
  // 这里只回 ui 段 + 各服务商 Key 是否已配,约 230 字节 = 23 帧。
  // v2.3.0 起另带 openaiRows 端点摘要(每行 ~45B,3 行 +135B ≈ 总 450B = 45 帧,仍在 128 帧内)。
  ui: async () => {
    try {
      const c = configStore.load();
      const oaRows = ((c.openai && c.openai.providers) || []).slice(0, 6).map(function (r) {
        return {
          id: r.id,
          n: String(r.name || "").slice(0, 10),
          bc: r.builtin ? 1 : 0,
          k: (r.keys || []).length,
          ke: (r.keys || []).filter(function (x) { return x.enabled !== false && x.value; }).length,
          on: r.enabled !== false ? 1 : 0,
        };
      });
      return JSON.stringify({
        ok: true,
        ui: c.ui || {},
        provider: c.provider || "",
        // https 面板通道能力:证书存在且 https.enabled 才让游戏侧去探针。
        // 没有证书的用户一条死请求都不会发(探针本身也要 1.5s,不能白付)。
        httpsPanel: !!(c.https && c.https.enabled !== false &&
          fs.existsSync(path.resolve(__dirname, "..", String((c.https && c.https.pfx) || "config/certs/bridge.pfx")))),
        httpsPort: Number((c.https && c.https.port) || 8792),
        keys: {
          microsoft: !!(c.microsoft && c.microsoft.apiKey),
          openai: !!(c.openai && c.openai.apiKey),
          deepl: !!(c.deepl && c.deepl.apiKey),
          google: !!(c.google && c.google.apiKey),
        },
        // 端点列表摘要:游戏内「服务商」页只读展示 + 调顺序/整行开关(不碰 Key 明文)
        openaiRows: oaRows,
      });
    } catch (e) {
      return JSON.stringify({ ok: false, error: (e && e.message) || "ui_failed" });
    }
  },
  // 游戏内设置面板的「桥状态」用(在 game 侧走 op=health)。
  // ⚠️ 之前**没有**这个 op,`op=health` 会落进"裸文本"分支被当成待翻译文本发出去 ——
  // 回来的是一段译文、JSON.parse 必失败,于是桥状态永远显示"不可用",还每次白烧一次
  // provider 调用。这里刻意只回极小包(约 60 字节 = 6 帧),别把整份 health JSON 塞进来。
  health: async () => {
    try {
      const c = configStore.load();
      return JSON.stringify({ ok: true, provider: c.provider || "", version: readVersion() });
    } catch {
      return JSON.stringify({ ok: false, error: "health_failed" });
    }
  },
  // 读 = {};写 = {"config":{...}}。与 /api/v1/config 同语义。
  config: async (body) => {
    let payload = null;
    try {
      payload = JSON.parse(String(body === null || body === undefined ? "{}" : body));
    } catch {
      payload = null;
    }
    if (!payload || typeof payload !== "object") return JSON.stringify({ ok: false, error: "bad_json" });
    try {
      if (payload.config && typeof payload.config === "object") {
        const next = configStore.applyMaskedUpdate(configStore.load(), payload.config);
        configStore.save(next);
        activeConfig = next;
        log("info", "config saved (btipc)");
        // 写成功只回一个极小的回执:整份 masked 配置 1313 字节 = 132 帧,超过协议
        // 128 帧上限,游戏侧根本收不到 —— 回完整配置会让设置面板永远等不到回执。
        // 需要读完整配置请用 HTTP 的 GET /api/v1/config(网页设置页走那条)。
        return JSON.stringify({ ok: true });
      }
      // 读:位信道放不下整份配置,明确指路(游戏侧开机同步用 op=ui 小包)
      return JSON.stringify({ ok: false, error: "use_op_ui_or_http_config" });
    } catch (e) {
      return JSON.stringify({ ok: false, error: (e && e.message) || "config_failed" });
    }
  },
});

// ---------- 服务器 ----------
const server = http.createServer((req, res) => {
  let url;
  try {
    url = new URL(req.url, "http://127.0.0.1");
  } catch {
    res.statusCode = 400;
    res.end("bad request");
    return;
  }

  if (url.pathname === "/bridge") {
    // 诊断用:面板页加载不会产生 /api/v1 请求,所以只有在这里记一笔,
    // 才能区分"面板根本没导航"和"导航了但读不回 title"两种情况
    log("info", "[panel] /bridge load op=" + (url.searchParams.get("op") || "translate") +
      " id=" + (url.searchParams.get("id") || "x"));
    res.statusCode = 200;
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.end(bridgePage(url.searchParams));
    return;
  }

  if (url.pathname === "/settings" || url.pathname === "/settings/") {
    // 网页设置页:服务商 / API Key 等一次性配置。
    // 为什么不做进游戏内面板:整份 masked 配置 1312 字节 = 132 帧,超过协议 128 帧上限,
    // 走不了游戏内的窄带位信道。游戏内 /tr 只管常用的几个开关。
    res.statusCode = 200;
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.end(settingsPageHtml());
    return;
  }

  if (url.pathname === "/overlay" || url.pathname === "/overlay/") {
    // 游戏外翻译悬浮窗页面(浏览器打开;桥可自动拉起窗口,见 checkOverlayGame)
    res.statusCode = 200;
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    // 显式放开剪贴板写权限(页面靠 navigator.clipboard 把译文送进系统剪贴板,
    // 用户再在游戏里 Ctrl+V)。127.0.0.1 属 secure context,但部分浏览器策略仍会拦。
    res.setHeader("Permissions-Policy", "clipboard-write=(self)");
    res.end(overlay.pageHtml());
    return;
  }

  // BTIPC 下行:游戏侧 128 个隐藏 Image 面板逐轮 GET 这里取帧。
  // 状态码本身就是数据 —— 200(带 PNG)= 位 1,404(空体)= 位 0。
  // p 只用于 URL 唯一性(防引擎缓存串窗),桥端不需要;t 同理。
  if (url.pathname === "/btipc/dl") {
    const out = btipc.serveDL({
      w: url.searchParams.get("w"),
      r: url.searchParams.get("r"),
      p: url.searchParams.get("p"),
      t: url.searchParams.get("t"),
    });
    res.statusCode = out.status;
    res.setHeader("Cache-Control", "no-store");
    if (out.status === 200) {
      res.setHeader("Content-Type", "image/png");
      res.end(out.body);
    } else {
      // 位 0:必须真的 404 —— 引擎对非 200 不触发 ImageLoaded,这是位编码的另一半
      res.end("");
    }
    return;
  }

  if (url.pathname.indexOf("/api/v1/") === 0) {
    readBody(req, (err, raw) => {
      if (err) return sendJson(res, 413, { ok: false, error: "body_too_large" });
      const bodyObj = req.method === "POST" ? parseJson(raw) : null;
      handleApi(req, res, url, bodyObj).catch((e) => {
        log("error", "api crash: " + (e && e.stack ? e.stack : String(e)));
        sendJson(res, 500, { ok: false, error: "internal_error" });
      });
    });
    return;
  }

  res.statusCode = 404;
  res.end("not found");
});

const cfg = configStore.load();
activeConfig = cfg;
const PORT = Number(cfg.port) || 8791;
const HOST = "127.0.0.1";

// 全局异常兜底:桥由 vbs 无窗口启动,stderr 不可见;一旦出现未捕获异常或
// 未处理的 Promise 拒绝,进程会静默退出——表现就是"游戏内翻译/日志突然全部
// 失效,而 bridge.log 里没有任何报错"。这里统一记录并保持进程存活,避免
// 定时任务(如 steamid 补全)的单次失败把整个桥拖垮。
process.on("uncaughtException", (e) => {
  log("error", "uncaughtException: " + ((e && e.stack) || (e && e.message) || String(e)));
});
process.on("unhandledRejection", (e) => {
  log("error", "unhandledRejection: " + ((e && e.stack) || (e && e.message) || String(e)));
});

startGameWatch();
steamIdEnrich.startSteamIdEnrichment(cfg, log);

// 悬浮窗:tail 游戏 console.log 里的 [LCT-CHAT] 聊天行(本版游戏唯一活着的出向通道),
// 翻译后供浏览器端的悬浮窗轮询;检测到游戏启动时自动拉起窗口。
overlay.start({
  log: log,
  getConfig: () => configStore.load(),
  // 桥是中途启动还是游戏根本没开:决定要不要回填本局已有聊天
  isGameRunning: isGameRunningSync,
  translate: async (text) => {
    const cfgT = configStore.load();
    const target = (cfgT.defaults && cfgT.defaults.targetLanguage) || "zh-Hans";
    const result = await runTranslate(cfgT, { text: text, targetLanguage: target });
    return result && result.translation;
  },
  // 聊天日志落盘。原来只有 HTTP /api/v1/log 会写, 而游戏更新后 mod 发不出请求,
  // 日志就再也进不来了。这里复用同一个 appendChatLog, 走 console.log 通道补回,
  // 文件格式与 matchId 兜底逻辑(session_ -> 真实 id 迁移)完全一致。
  writeChatLog: (entry) => {
    const cfgW = configStore.load();
    if (!(cfgW.chatLog && cfgW.chatLog.enabled)) return;
    try {
      appendChatLog(cfgW, { lines: [entry] });
    } catch (e) {
      log("warn", "chat log write failed (overlay channel): " + (e && e.message ? e.message : String(e)));
    }
  },
  // BTIPC 上行:同一份 console.log 里的 `[LCT] BTIPC REQ/CAN` 行交给 BTIPC 传输层。
  // 只喂实时新增的行(primeBackfill 回放的历史不喂),避免重放上一局的请求把窗口搅乱。
  onLine: (line) => {
    try {
      btipc.handleLogLine(line);
    } catch (e) {
      log("warn", "btipc line failed: " + ((e && e.message) || String(e)));
    }
    try {
      handleGameDiagLine(line);
    } catch {}
  },
});
startOverlayWatch();

// BTIPC 窗口表回收:END 帧被服务后 45s,或无活动 60s(见 core/btipc/window.js)
const btipcGcTimer = setInterval(() => {
  try {
    btipc.gc();
  } catch (e) {
    log("warn", "btipc gc failed: " + ((e && e.message) || String(e)));
  }
}, 5000);
if (btipcGcTimer && typeof btipcGcTimer.unref === "function") btipcGcTimer.unref();

// 端口被占用 = 已有实例在运行,静默退出(与启动器/开机自启场景兼容)
server.on("error", (e) => {
  if (e && e.code === "EADDRINUSE") {
    process.exit(0);
  }
  log("error", "server error: " + ((e && e.message) || String(e)));
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  log("info", "Babel Tower bridge listening on http://" + HOST + ":" + PORT);
  const activeProviderCfg = (cfg[cfg.provider] || {});
  const keySet = cfg.provider === "bing" ? true : !!(activeProviderCfg && activeProviderCfg.apiKey);
  log("info", "provider: " + cfg.provider + ", target: " + cfg.defaults.targetLanguage + " (key set: " + keySet + ")");
  // https 面板通道:独立进程做 TLS 终结(8792),把 /bridge 与 /api/v1/* 原样代理回本进程。
  // 拆进程的理由:证书坏了/握手失败绝不能连带 BTIPC 一起死;桥只保留一处 listen。
  startHttpsBridge(cfg);
});

// ---------- https 面板通道(参考上游 BabelTower docs/btipc-https-v1.md,独立实现) ----------
let httpsChild = null;

function startHttpsBridge(cfgNow) {
  const h = (cfgNow && cfgNow.https) || {};
  if (h.enabled === false) {
    log("info", "https panel: disabled (https.enabled=false)");
    return;
  }
  const pfx = path.resolve(__dirname, "..", String(h.pfx || "config/certs/bridge.pfx"));
  const passFile = path.resolve(__dirname, "..", String(h.passFile || "config/certs/bridge.pass"));
  if (!fs.existsSync(pfx)) {
    log("info", "https panel: cert missing (" + pfx + ") — run scripts/gen_bridge_cert.ps1 -Trust, " +
      "then FULLY restart Steam; staying on BTIPC");
    return;
  }
  const port = Number(h.port) || 8792;
  const proxyTimeoutMs = Number(h.timeoutMs) || 30000;
  const args = [
    path.join(__dirname, "bridge_https.js"),
    "--port", String(port),
    "--upstream", String(PORT),
    "--pfx", pfx,
    "--pass-file", passFile,
    // 代理硬超时必须大于 provider 超时(默认 15s),否则长翻译会被截成 502
    "--timeout", String(proxyTimeoutMs),
  ];
  try {
    httpsChild = spawn(process.execPath, args, {
      cwd: path.join(__dirname, ".."),
      stdio: "ignore",
      windowsHide: true,
    });
  } catch (e) {
    log("warn", "https panel: spawn failed: " + ((e && e.message) || String(e)));
    httpsChild = null;
    return;
  }
  httpsChild.on("exit", (code, sig) => {
    log("info", "https panel: bridge_https exited code=" + code + (sig ? " sig=" + sig : "") +
      (code === 3 ? " (cert unusable; BTIPC only)" : ""));
    httpsChild = null;
  });
  httpsChild.on("error", (e) => {
    log("warn", "https panel: bridge_https error: " + ((e && e.message) || String(e)));
  });
  log("info", "https panel: bridge_https on https://localhost:" + port + " (upstream " + PORT + ")");
}

function stopHttpsBridge() {
  if (!httpsChild) return;
  try { httpsChild.kill(); } catch {}
  httpsChild = null;
}

process.on("exit", stopHttpsBridge);
process.on("SIGINT", () => { stopHttpsBridge(); process.exit(0); });
process.on("SIGTERM", () => { stopHttpsBridge(); process.exit(0); });
