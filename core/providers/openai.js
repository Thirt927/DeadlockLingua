// Babel Tower - OpenAI 兼容 Provider(可接 OpenAI / Ollama / LM Studio / OneAPI 等)
// ------------------------------------------------------------------
// 支持任何 OpenAI Chat Completions 兼容端点:
//   baseUrl 默认 https://api.openai.com/v1
//   model   默认 gpt-4o-mini(可改成任意模型名,如 ollama 的 llama3、LM Studio 的本地模型)
// 用法(设置面板或 config/config.json):
//   { "openai": { "apiKey": "...", "baseUrl": "https://api.openai.com/v1", "model": "gpt-4o-mini" } }
"use strict";

const https = require("https");
const http = require("http");
const glossary = require("../glossary");

// Keep-alive: 每次翻译都重新握手的话,TCP+TLS 要 100~300ms,和短译文本身同量级。
// 同一个 Agent 复用连接;http 分支(Ollama / 本地网关)同理。
const httpsAgent = new https.Agent({ keepAlive: true, maxSockets: 4 });
const httpAgent = new http.Agent({ keepAlive: true, maxSockets: 4 });

const DEFAULT_BASE = "https://api.openai.com/v1";
const DEFAULT_MODEL = "gpt-4o-mini";

function describeHttpError(status, bodyText) {
  const body = String(bodyText || "");
  let msg = "";
  try {
    const j = JSON.parse(body);
    msg = (j.error && (j.error.message || j.error.code)) || "";
  } catch {}
  switch (status) {
    case 400:
      // DeepSeek 对不存在的模型名回 400 "Model Not Exist";以前落进 default 的
      // "翻译失败(400)",用户以为是 Key 坏了(2026-12-11 实机踩过)。
      if (/model/i.test(msg)) return "模型名不存在或不可用(400): 当前 model 填错了,请在设置页用「获取可用模型」挑一个" + (msg ? ": " + msg : "");
      return "请求被服务端拒绝(400): 多为模型名/参数不被该端点支持" + (msg ? ": " + msg : "");
    case 401: return "API Key 无效(401)" + (msg ? ": " + msg : "");
    case 403: return "无权限/额度问题(403)" + (msg ? ": " + msg : "");
    case 404: return "接口地址或模型不存在(404): 检查 baseUrl 是否带对前缀(OpenAI 需 /v1,DeepSeek 需 https://api.deepseek.com)以及 model 名是否正确" + (msg ? ": " + msg : "");
    case 408: return "连不上翻译服务(超时)" + (msg ? ": " + msg : "");
    case 429: return "请求过于频繁或额度不足(429)" + (msg ? ": " + msg : "");
    default:
      if (status >= 500) return "服务商错误(" + status + ")" + (msg ? ": " + msg : "");
      return "翻译失败(" + status + ")" + (msg ? ": " + msg : "");
  }
}

// 只把回环/内网地址当作「免 Key 端点」(本地 Ollama / LM Studio / OneAPI)。
// 曾经的判据是「keys 为空 = 免 Key 端点」,于是 api.deepseek.com 这种远端行在
// Key 为空时也会被当成候选,发一次空 Bearer 必拿 401,白烧一次网络往返还把
// 预算吃掉(2026-12-11 真实复现)。
const LOCAL_HOST_RE = /^(localhost|127(?:\.\d{1,3}){3}|0\.0\.0\.0|10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2}|\[::1\]|::1)$/i;
function isLocalEndpoint(baseUrl) {
  try {
    const h = new URL(String(baseUrl || "")).hostname || "";
    return LOCAL_HOST_RE.test(h);
  } catch {
    return false;
  }
}

function requestJson(url, apiKey, payload, timeoutMs) {
  return new Promise((resolve, reject) => {
    const mod = url.protocol === "http:" ? http : https;
    const ms = Number(timeoutMs) || 15000;
    let settled = false;
    let req = null;
    const ctrl = typeof AbortController === "function" ? new AbortController() : null;
    const done = (fn, v) => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      fn(v);
    };
    // 硬截止:req.setTimeout 只覆盖「连上之后没数据」的空闲期,DNS/connect 阶段能一直挂着。
    // 实测 agnes 的 connect ETIMEDOUT 21s 穿透了 15s 预算,回退到 bing 的时间被吃光,表现成
    // 「Key 没了也不切免费翻译」(2026-12-11 实机)。这里用 AbortController 卡住整次调用。
    const deadline = setTimeout(() => {
      const err = new Error("provider_timeout(" + ms + "ms 内没拿到响应)");
      err.status = 408;
      try { if (ctrl) ctrl.abort(); } catch {}
      try { if (req) req.destroy(err); } catch {}
      done(reject, err);
    }, ms);
    try {
      req = mod.request(
        url,
        {
          method: "POST",
          agent: url.protocol === "http:" ? httpAgent : httpsAgent,
          signal: ctrl ? ctrl.signal : undefined,
          headers: {
            "Content-Type": "application/json",
            "Authorization": "Bearer " + String(apiKey || ""),
            "User-Agent": "BabelTower/0.1",
          },
        },
        (res) => {
          let data = "";
          res.on("data", (chunk) => { data += chunk; });
          res.on("end", () => done(resolve, { status: res.statusCode || 0, body: data }));
          res.on("error", (err) => done(reject, err));
        }
      );
    } catch (e) {
      done(reject, e);
      return;
    }
    req.on("error", (err) => done(reject, err));
    req.setTimeout(ms, () => {
      const err = new Error("provider_timeout(" + ms + "ms 内没拿到响应)");
      err.status = 408;
      try { req.destroy(err); } catch {}
    });
    req.write(JSON.stringify(payload));
    req.end();
  });
}

function buildPayload(model, messages, withTemperature, noMaxTokens, disableThinking) {  const payload = { model: model, messages: messages };
  // 显式 max_tokens 避免部分模型默认输出上限把译文截断
  if (!noMaxTokens) payload.max_tokens = 2048; // 长句安全:避免默认输出上限把译文截断
  if (withTemperature) payload.temperature = 0.2;
  // DeepSeek v4 等模型服务端默认开思考模式(响应带 reasoning_content),
  // 简单翻译任务开思考会拖慢到 10s+。配置 disableThinking 时关闭。
  if (disableThinking) payload.thinking = { type: "disabled" };
  return payload;
}

// 「测试连接」用小输出上限(经 callOnce 的 opts.maxTokens 生效)

// language code -> human label used in the translation instruction
function languageLabel(code) {
  const m = {
    "zh": "Simplified Chinese",
    "zh-Hans": "Simplified Chinese",
    "zh-CN": "Simplified Chinese",
    "zh-Hant": "Traditional Chinese",
    "zh-TW": "Traditional Chinese",
    "zh-HK": "Traditional Chinese",
    "en": "English",
    "en-US": "English",
    "en-GB": "English",
    "ja": "Japanese",
    "ja-JP": "Japanese",
    "ko": "Korean",
    "ko-KR": "Korean",
    "ru": "Russian",
    "ru-RU": "Russian",
    "fr": "French",
    "fr-FR": "French",
    "de": "German",
    "de-DE": "German",
    "es": "Spanish",
    "es-ES": "Spanish",
    "pt": "Portuguese",
    "pt-BR": "Portuguese",
    "it": "Italian",
    "it-IT": "Italian",
    "pl": "Polish",
    "uk": "Ukrainian",
    "ar": "Arabic",
    "tr": "Turkish",
    "th": "Thai",
    "vi": "Vietnamese",
    "id": "Indonesian",
  };
  return m[String(code || "")] || String(code || "Simplified Chinese");
}

// Translation instruction: pulls the model back from "chat mode" to "translate mode".
// Instruction is placed in both system and user (some OpenAI-compatible endpoints ignore system).
function buildMessages(text, opts) {
  const target = languageLabel(opts.targetLanguage || "zh-Hans");
  const system = [
    "You are a translation engine for multiplayer game chat.",
    "The input may be written in ANY language (or a mix of languages) - detect it, then translate it into the target language.",
    "Always reply with ONLY the translated text in " + target + ".",
    "Never answer the message as a conversation, never ask questions, never add explanations, quotes, or notes.",
    "Preserve the tone (gg, glhf, ty etc.) and keep it short.",
    "Translate the ENTIRE message completely. Never truncate, never omit any part of the meaning.",
    glossary.buildHint(opts.targetLanguage || "zh-Hans"),
  ].join(" ");
  const user = "Translate the game chat message below to " + target + ". The input may be written in ANY language (or a mix of languages). If it is already in " + target + ", output it unchanged. Reply with ONLY the complete translation.\n\n" + String(text);
  return [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
}

// Clean model output: strip wrapping quotes/brackets and code fences, keep only the translation
function cleanTranslation(raw) {
  let s = String(raw || "").trim();
  if (/^```[\s\S]*```$/.test(s)) {
    s = s.replace(/^```[^\n]*\n?/, "").replace(/\n?```$/, "").trim();
  }
  const pairs = [['"', '"'], ["'", "'"], ["\u201c", "\u201d"], ["\u2018", "\u2019"], ["\u300c", "\u300d"], ["\u300e", "\u300f"], ["(", ")"], ["\uff08", "\uff09"]];
  let changed = true;
  while (changed && s.length >= 2) {
    changed = false;
    for (const [l, r] of pairs) {
      if (s.startsWith(l) && s.endsWith(r)) {
        s = s.slice(l.length, s.length - r.length).trim();
        changed = true;
        break;
      }
    }
  }
  return s;
}

// 输出是否看起来被截断:以英文字母结尾、末缺句末标点、且输出较长时,大概率是被截断("…save yo" / "…fire her")
function looksTruncated(content) {
  const s = String(content || "").trim();
  if (!s) return true;
  if (!/[A-Za-z]$/.test(s)) return false;
  const m = /([A-Za-z]+)$/.exec(s);
  if (!m || m[1].length < 2) return false;
  return s.length >= 30 && !/[.!?。、！？…]$/.test(s);
}

// ---------- 多端点 + Key 池 (v2.3.0, DSH 行式) ----------
// 行顺序 = 回退顺序;行内多把 Key 轮询(游标),失败 Key 自动冷却跳过,成功后自动回池:
//   429(限额) → 60s 冷却;401/403(Key 坏) → 300s 冷却;5xx/超时/404 不罚 Key,
//   直接跳下一行(端点级问题)。冷却到期自动恢复,不用手动管。
const keyState = new Map();   // "rowId/keyId" -> {fails, disabledUntil}
const rowCursor = new Map();  // rowId -> 下一把 Key 的下标(轮询游标)
const rowCooldown = new Map(); // rowId -> 端点级退避截止时间(ms)。让“连不上的端点”别每条消息都重试
const NET_ERR_CODES = ["ETIMEDOUT", "ECONNREFUSED", "ECONNRESET", "ENOTFOUND", "EAI_AGAIN", "EHOSTUNREACH", "ENETUNREACH"];

function isNetworkErr(e) {
  if (!e) return false;
  if (e.status === 408) return true;
  return NET_ERR_CODES.indexOf(String(e.code || "")) !== -1;
}

function markRowCooldown(rowId, ms) {
  rowCooldown.set(String(rowId), Date.now() + Math.max(0, ms || 0));
}

function keyStateKey(rowId, keyId) { return String(rowId) + "/" + String(keyId); }

function markKeyFailure(rowId, keyId, status) {
  const k = keyStateKey(rowId, keyId);
  const s = keyState.get(k) || { fails: 0, disabledUntil: 0 };
  s.fails += 1;
  if (status === 429) s.disabledUntil = Date.now() + 60000;
  else if (status === 401 || status === 403) s.disabledUntil = Date.now() + 300000;
  // 408 = 我们自己的超时标记(含 connect 卡死/网络错误):短冷却 60s。
  // 以前超时不罚 Key,于是每条聊天都要重新等一次 8s 超时 → 用户看到“半天不发/发了原文”。
  else if (status === 408) s.disabledUntil = Date.now() + 60000;
  // 5xx/404:不罚 Key,只换下一把/下一行
  keyState.set(k, s);
}

function markKeySuccess(rowId, keyId) {
  const s = keyState.get(keyStateKey(rowId, keyId));
  if (s) { s.fails = 0; s.disabledUntil = 0; }
}

// 单行单 Key 调一次(带 400 参数自适应重试,从旧 translate 抽出复用)
async function callOnce(baseUrl, model, apiKey, msgs, opts) {
  const base = String(baseUrl || DEFAULT_BASE).replace(/\/+$/, "");
  let url;
  try { url = new URL(base + "/chat/completions"); } catch {
    const err = new Error("baseUrl 非法: " + base);
    err.status = 404;
    throw err;
  }
  const noThinking = !!opts.disableThinking;
  let payload;
  if (opts.maxTokens) {
    payload = buildPayload(model, msgs, true, false, noThinking);
    payload.max_tokens = opts.maxTokens;
  } else {
    payload = buildPayload(model, msgs, true, false, noThinking);
  }
  let res = await requestJson(url, apiKey, payload, opts.timeoutMs);
  if (res.status === 400) {
    const body = String(res.body).toLowerCase();
    if (body.indexOf("temperature") !== -1) {
      res = await requestJson(url, apiKey, buildPayload(model, msgs, false, false, noThinking), opts.timeoutMs);
    } else if (body.indexOf("max_tokens") !== -1 || body.indexOf("max tokens") !== -1) {
      res = await requestJson(url, apiKey, buildPayload(model, msgs, true, true, noThinking), opts.timeoutMs);
    } else if (body.indexOf("thinking") !== -1) {
      res = await requestJson(url, apiKey, buildPayload(model, msgs, true, false, false), opts.timeoutMs);
    }
  }
  if (res.status !== 200) {
    const err = new Error(describeHttpError(res.status, res.body));
    err.status = res.status;
    throw err;
  }
  let parsed;
  try { parsed = JSON.parse(res.body); } catch { throw new Error("翻译服务返回了无法解析的数据"); }
  const msg0 = parsed && parsed.choices && parsed.choices[0] && parsed.choices[0].message;
  let content = msg0 && msg0.content;
  const finish = parsed && parsed.choices && parsed.choices[0] && parsed.choices[0].finish_reason;
  if (!content) {
    // 思考型模型(deepseek-v4/flash 等):先吐 reasoning_content,把 max_tokens 吃光后
    // content 直接为空、finish_reason=length。以前这里直接抛「翻译服务返回为空」,
    // 用户看到的是「测试连接失败」,而 Key 其实完全正常(2026-12-11 实踩)。
    const hadReasoning = !!(msg0 && msg0.reasoning_content);
    if (!noThinking) {
      const p2 = buildPayload(model, msgs, true, false, true); // 关思考重试一次
      if (opts.maxTokens) p2.max_tokens = Math.max(Number(opts.maxTokens) || 0, 256);
      const res2 = await requestJson(url, apiKey, p2, opts.timeoutMs);
      if (res2.status === 200) {
        try {
          const j2 = JSON.parse(res2.body);
          const m2 = j2 && j2.choices && j2.choices[0] && j2.choices[0].message;
          if (m2 && m2.content) {
            return { content: String(m2.content), finish: j2.choices[0].finish_reason };
          }
        } catch { /* 忽略,走下面的统一报错 */ }
      }
    }
    // 只出思考、没有正文:端点/Key 是好的,只是这个模型必须开思考或需要更大 max_tokens
    if (hadReasoning && opts.acceptReasoningOnly) {
      return { content: "", finish: finish, viaReasoning: true };
    }
    if (hadReasoning) {
      const e = new Error("模型只输出了思考内容(reasoning_content),正文为空 —— 这个端点要求思考模式,请换一个非思考模型或调大 max_tokens");
      e.status = 502;
      e.viaReasoning = true;
      throw e;
    }
    throw new Error("翻译服务返回为空");
  }
  return { content: String(content), finish: finish };
}

// 候选计划:行序 × 行内轮询游标,跳过冷却中的 Key
// 免 Key 行(如本地 Ollama,keys 为空数组):发空 Bearer,同样可直连
function buildCandidatePlan(rows) {
  const now = Date.now();
  const plan = [];
  for (const row of rows || []) {
    if (!row || row.enabled === false) continue;
    const onKeys = [];
    (row.keys || []).forEach(function (k, i) {
      if (k && k.enabled !== false && k.value) {
        const st = keyState.get(keyStateKey(row.id, k.id));
        if (!st || st.disabledUntil < now) onKeys.push({ k: k, i: i });
      }
    });
    if (!onKeys.length) {
      // 有 Key 但全停用/全冷却 → 跳过
      if ((row.keys || []).length > 0) continue;
      // 完全没有 Key:只有回环/内网端点才算「免 Key 直连候选」(本地 Ollama 等);
      // 远端端点缺 Key 一定 401,直接跳过,不再白烧一次往返
      if (!isLocalEndpoint(row.baseUrl)) continue;
      plan.push({ row: row, key: { id: "__nokey__", value: "" }, idx: 0 });
      continue;
    }
    const start = Math.abs(Number(rowCursor.get(row.id)) || 0) % onKeys.length;
    for (let s = 0; s < onKeys.length; s += 1) {
      const pick = onKeys[(start + s) % onKeys.length];
      if (!pick) continue;
      plan.push({ row: row, key: pick.k, idx: pick.i });
    }
  }
  return plan;
}

// 多端点翻译:按行序回退,行内换 Key。全挂时返回 {error} 由调用方走跨类别回退
//
// opts.deadlineAt(epoch ms,可选):整个「主服务商阶段」的总预算。没有它的时候
// 每一行都能吃满 timeoutMs,3 行的配置轻松超过出站预算 → 回退到 bing 的时间被吃光,
// 表现成「Key 失效也不自动切免费翻译」(2026-12-11 实机)。
async function translateRows(text, opts, rows) {
  const plan = buildCandidatePlan(rows);
  if (!plan.length) {
    // 把「缺 Key 的远端行」点名,否则用户只看到「没有可用端点」不知道是哪行没填 Key
    const keyless = (rows || []).filter(function (r) {
      return r && r.enabled !== false && (r.keys || []).length === 0 && !isLocalEndpoint(r.baseUrl);
    }).map(function (r) { return r.name || r.id; });
    let msg = "openai 端点列表没有可用端点(全部停用或未配 Key)";
    if (keyless.length) msg += ";这些远端端点没填 Key,已跳过: " + keyless.join(", ");
    const e = new Error(msg);
    e.status = 502;
    e.noUsableKey = true;
    return { error: e };
  }
  const errors = [];
  const t0 = Date.now();
  let lastLat = 0;
  const failedRows = new Set(); // 端点级失败的整行:跳过它的其余 Key,但继续试后面的行
  const cooledRows = [];
  for (let n = 0; n < plan.length; n += 1) {
    const c = plan[n];
    if (failedRows.has(c.row.id)) continue;
    // 端点级退避:刚连不上的行 60s 内直接跳过,不再让每条聊天白等一个超时
    const cdUntil = rowCooldown.get(String(c.row.id)) || 0;
    if (cdUntil > Date.now()) {
      if (cooledRows.indexOf(c.row.name) === -1) cooledRows.push(c.row.name);
      continue;
    }
    let attemptOpts = opts;
    if (opts.deadlineAt) {
      const left = opts.deadlineAt - Date.now();
      if (left < 500) { errors.push("预算用尽,剩余端点未尝试"); break; }
      attemptOpts = Object.assign({}, opts, { timeoutMs: Math.min(Number(opts.timeoutMs) || 15000, left) });
    }
    try {
      const msgs = buildMessages(text, opts);
      const out = await callOnce(c.row.baseUrl, c.row.model, c.key.value, msgs, attemptOpts);
      lastLat = Date.now() - t0;
      markKeySuccess(c.row.id, c.key.id);
      rowCursor.set(c.row.id, c.idx + 1); // 真轮询:下次从下一把 Key 开始
      // 截断重试(只在首行,避免多端点连环烧 token)
      let content = out.content;
      if (n === 0 && (out.finish === "length" || looksTruncated(content))) {
        const retryMsgs = [
          { role: "system", content: "You are a translation engine for multiplayer game chat. Translate the message completely. Never truncate or omit any part. Reply with ONLY the complete translation." },
          { role: "user", content: "Translate the ENTIRE message below completely. Do not cut off.\n\n" + String(text) },
        ];
        const out2 = await callOnce(c.row.baseUrl, c.row.model, c.key.value, retryMsgs, attemptOpts);
        content = out2.content;
      }
      return {
        translation: glossary.fixHeroTerms(text, cleanTranslation(content), opts.targetLanguage),
        provider: "openai",
        viaRow: c.row.name,
        viaKey: c.key.id,
        latencyMs: lastLat,
      };
    } catch (e) {
      const st = (e && e.status) || (isNetworkErr(e) ? 408 : undefined);
      markKeyFailure(c.row.id, c.key.id, st);
      errors.push(c.row.name + ": " + (e && e.message ? e.message : String(e)));
      // Key 级失败(401/403/429):只跳这把 Key,继续同行的下一把 / 后续行
      if (st === 401 || st === 403 || st === 429) continue;
      // 端点级失败(5xx/超时/连不上/404/解析失败):跳过整行的其余 Key,但**继续试后续行**。
      // 以前这里写 break,等于「第一行连不上就把整个端点列表废掉」,排在后面的可用
      // 行(以及后续的 bing 回退)都被殉葬(2026-12-11 修)。
      failedRows.add(c.row.id);
      // 超时/连不上:给整个端点 60s 退避(5xx 只给 20s,可能只是瞬时抖动)
      if (st === 408) markRowCooldown(c.row.id, 60000);
      else if (typeof st === "number" && st >= 500) markRowCooldown(c.row.id, 20000);
    }
  }
  if (!errors.length && cooledRows.length) {
    errors.push("端点冷却中,暂不重试: " + cooledRows.join(", "));
  }
  const last = new Error("openai 全部端点失败: " + errors.join(" | ").slice(0, 300));
  last.status = 502;
  return { error: last };
}

// 网页设置页「测试连接」:对该行(或指定 Key)发一句小请求
async function testRow(row, keyId, timeoutMs) {
  const k = (row.keys || []).find(function (x) { return keyId && x.id === keyId && x.enabled !== false; }) ||
    (row.keys || []).find(function (x) { return x.enabled !== false && x.value; });
  if (!k && (row.keys || []).length > 0) return { ok: false, error: "没有可用 Key" };
  if (!k && !isLocalEndpoint(row.baseUrl)) {
    return { ok: false, error: "这个端点还没填 API Key(远端端点必须填;本地 Ollama 之类才能免 Key)", noKey: true };
  }
  const key = k || { id: "__nokey__", value: "" }; // 免 Key 行(Ollama):空 Bearer 直连测试
  const t0 = Date.now();
  try {
    const out = await callOnce(row.baseUrl, row.model, key.value, [
      { role: "user", content: "Reply with: ok" },
    ], {
      targetLanguage: "en",
      timeoutMs: timeoutMs || 15000,
      // 思考型模型会先把预算烧在 reasoning_content 上(以前这里给 8 tokens → 正文永远为空,
      // 界面报「测试连接失败」而 Key 其实是好的)。现在:关思考 + 给 64 tokens,
      // 若端点拒绕 thinking 且只回思考内容,也算测试通过(端点/Key 确实可用)。
      maxTokens: 64,
      disableThinking: true,
      acceptReasoningOnly: true,
    });
    const res = { ok: true, latencyMs: Date.now() - t0, keyId: key.id, model: String(row.model || ""), baseUrl: String(row.baseUrl || "") };
    if (out && out.viaReasoning) res.note = "端点可用;该模型只返回了思考内容(正文为空),翻译时请关掉思考或换非思考模型";
    return res;
  } catch (e) {
    const msg = (e && e.message) || String(e);
    const out = { ok: false, latencyMs: Date.now() - t0, error: msg, keyId: key.id, model: String(row.model || ""), baseUrl: String(row.baseUrl || "") };
    // 给页面一句可操作的提示(模型名错 ≠ Key 错,这是 2026-12-11 用户真实踩的坑)
    if (/模型名不存在|Model Not Exist|model/i.test(msg) && /400/.test(msg)) out.hint = "Key 本身可能是好的,先点「获取可用模型」把 model 改成端点真实存在的名字";
    else if (/\(401\)/.test(msg)) out.hint = "这把 Key 被服务端拒绝了:检查是否复制完整/已过期/与这个端点不匹配";
    return out;
  }
}

// 网页设置页「获取可用模型」:打端点 /models(Ollama 本地免 Key)
async function fetchModels(row, timeoutMs) {
  const k = (row.keys || []).find(function (x) { return x.enabled !== false && x.value; });
  const base = String(row.baseUrl || DEFAULT_BASE).replace(/\/+$/, "");
  let url;
  try { url = new URL(base + "/models"); } catch { return { ok: false, error: "baseUrl 非法: " + base }; }
  return new Promise(function (resolve) {
    const mod = url.protocol === "http:" ? http : https;
    const req = mod.request(url, {
      method: "GET",
      agent: url.protocol === "http:" ? httpAgent : httpsAgent,
      headers: k ? { "Authorization": "Bearer " + k.value, "User-Agent": "BabelTower/0.1" } : { "User-Agent": "BabelTower/0.1" },
    }, function (res) {
      let data = "";
      res.on("data", function (c) { data += c; });
      res.on("end", function () {
        if (res.statusCode !== 200) {
          resolve({ ok: false, error: "端点 /models 返回 " + res.statusCode });
          return;
        }
        try {
          const j = JSON.parse(data);
          const ids = (j.data || j.models || j).map(function (m) { return m.id || m.name; }).filter(Boolean);
          resolve({ ok: true, models: ids.slice(0, 50) });
        } catch {
          resolve({ ok: false, error: "端点 /models 返回无法解析" });
        }
      });
    });
    req.on("error", function (e) { resolve({ ok: false, error: e.message }); });
    req.setTimeout(timeoutMs || 8000, function () { req.destroy(new Error("fetch_models_timeout")); });
    req.end();
  });
}

async function translate(text, opts) {
  const base = String(opts.baseUrl || DEFAULT_BASE).replace(/\/+$/, "");
  const url = new URL(base + "/chat/completions");
  const model = String(opts.model || DEFAULT_MODEL);
  const noThinking = !!opts.disableThinking;
  const call = async function (msgs, withTemp) {
    let res = await requestJson(url, opts.apiKey, buildPayload(model, msgs, withTemp, false, noThinking), opts.timeoutMs);
    if (res.status === 400) {
      const body = String(res.body).toLowerCase();
      if (body.indexOf("temperature") !== -1) {
        // DeepSeek reasoner 等模型不支持 temperature/top_p(400),去掉后重试一次
        res = await requestJson(url, opts.apiKey, buildPayload(model, msgs, false, false, noThinking), opts.timeoutMs);
      } else if (body.indexOf("max_tokens") !== -1 || body.indexOf("max tokens") !== -1) {
        res = await requestJson(url, opts.apiKey, buildPayload(model, msgs, withTemp, true, noThinking), opts.timeoutMs);
      } else if (body.indexOf("thinking") !== -1) {
        // 服务端不支持 thinking 参数:去掉后重试
        res = await requestJson(url, opts.apiKey, buildPayload(model, msgs, withTemp, false, false), opts.timeoutMs);
      }
    }
    if (res.status !== 200) {
      const err = new Error(describeHttpError(res.status, res.body));
      err.status = res.status;
      throw err;
    }
    let parsed;
    try {
      parsed = JSON.parse(res.body);
    } catch {
      throw new Error("翻译服务返回了无法解析的数据");
    }
    const content =
      parsed &&
      parsed.choices &&
      parsed.choices[0] &&
      parsed.choices[0].message &&
      parsed.choices[0].message.content;
    if (!content) {
      // 思考型模型:先吐 reasoning_content,正文可能为空 —— 关掉思考再试一次
      const m0 = parsed && parsed.choices && parsed.choices[0] && parsed.choices[0].message;
      if (!noThinking && m0 && m0.reasoning_content) {
        const res2 = await requestJson(url, opts.apiKey, buildPayload(model, msgs, withTemp, false, true), opts.timeoutMs);
        if (res2.status === 200) {
          const j2 = JSON.parse(res2.body);
          const c2 = j2 && j2.choices && j2.choices[0] && j2.choices[0].message && j2.choices[0].message.content;
          if (c2) return { content: String(c2), finish: j2.choices[0].finish_reason };
        }
        const e = new Error("模型只输出了思考内容(reasoning_content),正文为空 —— 这个端点要求思考模式,请换一个非思考模型");
        e.status = 502;
        throw e;
      }
      throw new Error("翻译服务返回为空");
    }
    return { content: String(content), finish: parsed.choices[0].finish_reason };
  };
  let out = await call(buildMessages(text, opts), true);
  // 输出被截断(finish_reason=length 或半词结尾启发式):重试一次,要求完整翻译
  if (out.finish === "length" || looksTruncated(out.content)) {
    const retryMsgs = [
      { role: "system", content: "You are a translation engine for multiplayer game chat. Translate the message completely. Never truncate or omit any part. Reply with ONLY the complete translation." },
      { role: "user", content: "Translate the ENTIRE message below completely. Do not cut off.\n\n" + String(text) },
    ];
    out = await call(retryMsgs, true);
  }
  return {
    translation: glossary.fixHeroTerms(text, cleanTranslation(out.content), opts.targetLanguage),
    detectedLanguage: null,
  };
}

module.exports = {
  id: "openai",
  label: "OpenAI 兼容(自定义)",
  translate,
  buildMessages,
  cleanTranslation,
  languageLabel,
  // v2.3.0 多端点 + Key 池
  translateRows,
  buildCandidatePlan,
  isLocalEndpoint,
  describeHttpError,
  testRow,
  fetchModels,
  keyStateOf: function (rowId, keyId) { const s = keyState.get(keyStateKey(rowId, keyId)); return s ? { fails: s.fails, disabledUntil: s.disabledUntil } : null; },
};
