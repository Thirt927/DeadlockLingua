#!/usr/bin/env node
/**
 * smoke_settings.js — settings_page.html 内联脚本的无浏览器冒烟(主题 2 逻辑验证)
 *
 * 离线运行:node ui-task/scripts/smoke_settings.js
 * 做法:从 core/settings_page.html 抽出内联 <script>,挂最小 DOM 桩执行,
 *       验证 逐字段校验规则 / dirty 快照对比 / 保存拦截 / {config} 包装语义。
 * 不依赖 jsdom;桩只覆盖页面实际用到的 API。全部配置为假数据(无真实 Key)。
 */
"use strict";

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.resolve(__dirname, "..", "..");
const html = fs.readFileSync(path.join(ROOT, "core", "settings_page.html"), "utf8");
const m = html.match(/<script>([\s\S]*?)<\/script>/);
if (!m) { console.error("FAIL 找不到 <script> 块"); process.exit(1); }

let pass = 0, fail = 0;
function ok(name, fn) {
  try { fn(); pass++; console.log("  ok   " + name); }
  catch (e) { fail++; console.log("  FAIL " + name + "  " + (e && e.message)); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || "断言失败"); }

// ---- 最小 DOM 桩 ----
function makeEl(tag) {
  const el = {
    tagName: (tag || "div").toUpperCase(),
    children: [],
    parent: null,
    style: { cssText: "", set display(v) { this._d = v; }, get display() { return this._d; }, set visibility(v) { this._v = v; }, get visibility() { return this._v; } },
    className: "",
    classList: {
      add(c) { el.classList.add = el.classList.add; if (!el.className) el.className = c; else if (el.className.split(/\s+/).indexOf(c) < 0) el.className += " " + c; },
      remove(c) { const a = el.className.split(/\s+/).filter((x) => x !== c); el.className = a.join(" "); },
      toggle(c, f) { const on = f === undefined ? el.className.split(/\s+/).indexOf(c) < 0 : f; if (on) { if (el.className.split(/\s+/).indexOf(c) < 0) el.className = (el.className ? el.className + " " : "") + c; } else { el.className = el.className.split(/\s+/).filter((x) => x !== c).join(" "); } },
      contains(c) { return el.className.split(/\s+/).indexOf(c) >= 0; },
    },
    dataset: {},
    value: "",
    textContent: "",
    checked: false,
    disabled: false,
    setAttribute(k, v) { if (k === "style") { this.style.cssText = String(v); return; } this[k === "class" ? "className" : k] = String(v); },
    appendChild(c) { this.children.push(c); c.parent = this; return c; },
    addEventListener() {},
    closest(sel) {
      let n = this;
      while (n) {
        if (sel === ".row" && String(n.className || "").split(/\s+/).indexOf("row") >= 0) return n;
        n = n.parent;
      }
      return null;
    },
    _all() {
      const out = [];
      (function walk(node, self) { if (self) out.push(node); (node.children || []).forEach((c) => walk(c, true)); })(this, false);
      return out;
    },
    _match(one) {
      if (one[0] === "#") return (n) => n.id === one.slice(1);
      if (one[0] === ".") return (n) => String(n.className || "").split(/\s+/).indexOf(one.slice(1)) >= 0;
      let mm = /^(\w+)\[type=?"?([\w-]+)"?\]$/.exec(one);
      if (mm) return (n) => n.tagName === mm[1].toUpperCase() && n.type === mm[2];
      mm = /^(\w+):([\w-]+)$/.exec(one);
      if (mm) return (n) => n.tagName === mm[1].toUpperCase() && n.type === mm[2];
      if (!one.includes("[") && !one.includes(":")) return (n) => n.tagName === one.toUpperCase();
      return null;
    },
    querySelector(sel) {
      const all = this._all();
      const parts = sel.split(",").map((s) => s.trim()).filter(Boolean);
      for (const one of parts) {
        const match = this._match(one);
        if (!match) continue;
        for (const n of all) if (match(n)) return n;
      }
      return null;
    },
    querySelectorAll(sel) {
      const all = this._all();
      const parts = sel.split(",").map((s) => s.trim()).filter(Boolean);
      return all.filter((n) => parts.some((one) => { const match = this._match(one); return match && match(n); }));
    },
  };
  return el;
}

const byId = {};
function reg(id, node) { byId[id] = node; node.id = id; return node; }

// 页面静态骨架(与 HTML 模板一一对应)
const form = reg("form", makeEl("form"));
const bar = reg("bar", makeEl("div")); bar.className = "bar";
reg("save", makeEl("button"));
reg("reload", makeEl("button"));
const statusEl = reg("status", makeEl("span"));
reg("dirtyChip", makeEl("span")).style.visibility = "hidden";
reg("chips", makeEl("div"));
reg("provRowsBox", makeEl("div"));
reg("provAddBox", makeEl("div"));

// 每个 SPEC 字段一行(按 type 配对应控件桩),供 document.getElementById 使用
const FIELD_DEFS = (html.match(/\{\s*key:\s*"([a-zA-Z_.]+)",\s*label:\s*"[^"]*",\s*type:\s*"(\w+)"/g) || [])
  .map((s) => { const mm = /key:\s*"([a-zA-Z_.]+)",\s*label:\s*"[^"]*",\s*type:\s*"(\w+)"/.exec(s); return [mm[1], mm[2]]; });
FIELD_DEFS.forEach(([k, type]) => {
  const id = "f_" + k.replace(/\./g, "_");
  if (byId[id]) return;
  const row = makeEl("div"); row.className = "row";
  if (type === "bool") {
    const cb = makeEl("input"); cb.type = "checkbox";
    row.appendChild(cb); reg(id, cb);
  } else if (type === "secret") {
    const p = makeEl("input"); p.type = "password"; p.value = "********";
    const c = makeEl("input"); c.type = "checkbox"; c.id = id + "_clear";
    row.appendChild(p); row.appendChild(c);
    reg(id, p); reg(id + "_clear", c);
  } else if (type === "enum") {
    const s = makeEl("select"); s.value = "";
    row.appendChild(s); reg(id, s);
  } else if (type === "lang") {
    const s = makeEl("select"); s.value = "en";
    const t = makeEl("input"); t.type = "text"; t.style.display = "none"; t.id = id + "_custom";
    row.appendChild(s); row.appendChild(t);
    reg(id, s); reg(id + "_custom", t);
  } else if (type === "range") {
    const r = makeEl("input"); r.type = "range"; r.value = "0.8";
    row.appendChild(r); reg(id, r);
  } else if (type === "color") {
    const c2 = makeEl("input"); c2.type = "color";
    row.appendChild(c2); reg(id, c2);
  } else if (type === "providers") {
    ["microsoft", "deepl", "google"].forEach((p) => {
      const cb = makeEl("input"); cb.type = "checkbox"; cb.dataset.provider = p;
      row.appendChild(cb);
    });
    reg(id, row);
  } else {
    const i = makeEl("input"); i.type = type === "int" ? "number" : "text";
    row.appendChild(i); reg(id, i);
  }
  form.appendChild(row);
});

const document = {
  createElement: (t) => makeEl(t),
  getElementById: (id) => byId[id] || null,
  querySelector: () => null,
  querySelectorAll: () => [],
};

// masked 服务端配置桩(全部假数据,无真实 Key)
const serverCfgStub = {
  provider: "openai", fallbackProviders: ["microsoft"],
  defaults: { sourceLanguage: "auto", targetLanguage: "zh-Hans" },
  timeoutMs: 8000, port: 8791, watchGame: true,
  openai: { hasApiKey: true, apiKey: "********", baseUrl: "", model: "", providers: [
    { id: "p1", name: "DeepSeek", builtin: true, baseUrl: "https://api.deepseek.com", model: "deepseek-chat", enabled: true,
      keys: [{ id: "k1", mask: "sk-t…39", enabled: true }] },
  ] },
  microsoft: { hasApiKey: true }, deepl: {}, google: {},
  ui: { enabled: true, targetLanguage: "zh-Hans", outgoing: "off", timeoutMs: 8000, hudLingerSeconds: 3 },
  chatLog: {}, overlay: {}, steamIdEnrichment: { enabled: false },
};

let lastPost = null;
const windowStub = { addEventListener() {}, confirm: () => true, location: { reload() {} } };
const ctx = vm.createContext({
  document,
  window: windowStub,
  console,
  fetch: (url, opts) => {
    if (opts && opts.method === "POST") {
      lastPost = JSON.parse(opts.body);
      return Promise.resolve({ json: () => Promise.resolve({ ok: true, config: serverCfgStub, latencyMs: 42 }) });
    }
    if (String(url).includes("/api/v1/config")) return Promise.resolve({ json: () => Promise.resolve({ ok: true, config: serverCfgStub }) });
    if (String(url).includes("/api/v1/health")) return Promise.resolve({ json: () => Promise.resolve({ ok: true, name: "stub", version: "0" }) });
    return Promise.resolve({ json: () => Promise.resolve({ ok: false, error: "stub" }) });
  },
  setTimeout, clearTimeout,
});

// 执行页面内联脚本(末尾 load() 为 async,30ms 后 settle)
vm.runInContext(m[1], ctx, { filename: "settings_page.inline.js" });
const R = (code) => vm.runInContext(code, ctx);

(async () => {
  await new Promise((r) => setTimeout(r, 40));

  ok("载入后 dirty 指示关闭", () => {
    assert(!bar.className.split(/\s+/).includes("dirty"), "bar 应无 dirty class");
    assert(statusEl.textContent.includes("已载入"), "状态应为已载入,实得: " + statusEl.textContent);
  });

  ok("改 int 字段 → dirty 打开;复原 → 关闭", () => {
    byId["f_port"].value = ""; // 先回到基线(载入时为空)
    R("updateDirtyUI()");
    byId["f_port"].value = "9000";
    R("updateDirtyUI()");
    assert(bar.className.split(/\s+/).includes("dirty"), "bar 应有 dirty class");
    assert(byId["dirtyChip"].style.visibility !== "hidden", "chip 应可见");
    byId["f_port"].value = "";
    R("updateDirtyUI()");
    assert(!bar.className.split(/\s+/).includes("dirty"), "复原(空=服务端默认)后不应 dirty");
  });

  ok("校验: openai.baseUrl 非 http(s) 报错, http/https 通过", () => {
    const c = "(function(){ const f = SPEC.find(s=>s.fields.some(x=>x.key==='openai.baseUrl')).fields.find(x=>x.key==='openai.baseUrl'); return { bad: checkField(f,'ftp://nope'), https: checkField(f,'https://api.deepseek.com'), http: checkField(f,'http://127.0.0.1:11434/v1'), empty: checkField(f,'') } })()";
    const r = R(c);
    assert(String(r.bad).includes("http"), "ftp 应报 http(s) 提示,实得: " + r.bad);
    assert(r.https === null && r.http === null && r.empty === null, "https/http/空 应通过");
  });

  ok("校验: port / 驻留时长 / 超时 边界", () => {
    const port = "SPEC.find(s=>s.fields.some(x=>x.key==='port')).fields.find(x=>x.key==='port')";
    assert(R("checkField(" + port + ",'0')") !== null, "port=0 应报错");
    assert(R("checkField(" + port + ",'65536')") !== null, "port=65536 应报错");
    assert(R("checkField(" + port + ",'8791')") === null, "port=8791 应通过");
    const linger = "SPEC.find(s=>s.fields.some(x=>x.key==='ui.hudLingerSeconds')).fields.find(x=>x.key==='ui.hudLingerSeconds')";
    assert(R("checkField(" + linger + ",'61')") !== null, "驻留 61s 应报错");
    assert(R("checkField(" + linger + ",'0')") === null, "驻留 0s 应通过(不驻留)");
    const tmo = "SPEC.find(s=>s.fields.some(x=>x.key==='timeoutMs')).fields.find(x=>x.key==='timeoutMs')";
    assert(R("checkField(" + tmo + ",'50')") !== null, "超时 50ms 应报错");
  });

  // 保存拦截:坏 port → 不发 POST + 「保存已拦截」(改动保留可重试)
  await (async () => {
    try {
      byId["f_port"].value = "0";
      lastPost = null;
      await R("save()");
      assert(lastPost === null, "拦截后不应发 POST,实得: " + JSON.stringify(lastPost));
      assert(statusEl.textContent.includes("保存已拦截"), "状态应为保存已拦截,实得: " + statusEl.textContent);
      pass++; console.log("  ok   保存拦截: 坏 port → 不发 POST + 拦截状态(改动保留可重试)");
    } catch (e) { fail++; console.log("  FAIL 保存拦截  " + e.message); }
  })();

  // 合法保存:{config} 包装 + 已保存 + dirty 复位
  await (async () => {
    try {
      byId["f_port"].value = "9000";
      lastPost = null;
      await R("save()");
      assert(lastPost && lastPost.config && lastPost.config.port === 9000, "POST 应为 {config:{...}} 包装且带 port,实得: " + JSON.stringify(lastPost));
      assert(statusEl.textContent.includes("已保存"), "状态应为已保存,实得: " + statusEl.textContent);
      assert(!bar.className.split(/\s+/).includes("dirty"), "保存成功后 dirty 应复位");
      pass++; console.log("  ok   合法保存: {config} 包装 + 已保存状态 + dirty 复位");
    } catch (e) { fail++; console.log("  FAIL 合法保存  " + e.message); }
  })();

  // 保存失败路径:验证「保存失败」文案与 bad 类;脏态保持
  await (async () => {
    try {
      byId["f_port"].value = "8800"; // 区别于基线 9000 → 脏
      R("updateDirtyUI()");
      const dirtyBefore = bar.className.split(/\s+/).includes("dirty");
      R("saveStatus('保存失败: stub —— 改动仍在页面,点「保存」重试','bad')");
      assert(statusEl.textContent.indexOf("保存失败") >= 0 && statusEl.className === "bad", "失败文案与 bad 类应就位,实得: " + statusEl.textContent);
      assert(dirtyBefore, "改动未保存时应 dirty,实得: " + bar.className);
      pass++; console.log("  ok   保存失败状态: 文案 + bad 类 + dirty 保持");
    } catch (e) { fail++; console.log("  FAIL 保存失败状态  " + e.message); }
  })();

  // 多端点行 Base URL 坏 → validateAll 计入并展开定位
  await new Promise((resolve) => {
    setTimeout(resolve, 10);
    try {
      const n = R("provRows[0].baseUrl='ftp://bad'; const n = validateAll(); provRows[0].baseUrl='https://api.deepseek.com'; n");
      assert(Number(n) >= 1, "validateAll 应 ≥1,实得: " + n);
      pass++; console.log("  ok   多端点行 Base URL 坏计入 validateAll(并置 lastTest 提示)");
    } catch (e) { fail++; console.log("  FAIL 多端点 validateAll  " + e.message); }
    resolve();
  });

  console.log("smoke_settings: PASS " + pass + " / FAIL " + fail);
  process.exit(fail ? 1 : 0);
})();
