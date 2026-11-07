#!/usr/bin/env node
/**
 * ui_check.js — UI 改造循环（ui-task/RALPH.md）的页面自动校验
 *
 * 离线优先：桥不在线也不失败（跳过冒烟项）。路径相对本文件解析，无 cwd 依赖。
 * 运行：node ui-task/scripts/ui_check.js
 *
 * 检查项：
 *  1. core/settings_page.html 存在且内联 <script> 通过语法检查
 *  2. 静态锚点 id（chips/form/save/reload/status/bar/dirtyChip）未被破坏
 *  3. 全局 UX 锚点（dirty 指示 / beforeunload / 逐字段校验 / 保存状态三分）
 *  4. SPEC 全部点路径 key 仍在页面中（字段覆盖没有缩水）
 *  5. API 契约标记：/api/v1/config 与 /api/v1/test（Key 测试入口 = 验收项）
 *  6. 桥在线（127.0.0.1:8791）时：GET /settings 返回 200 且含 form（离线自动跳过）
 */
"use strict";

const fs = require("fs");
const path = require("path");
const http = require("http");

const ROOT = path.resolve(__dirname, "..", ".."); // ui-task/scripts → lingua 根
const PAGE = path.join(ROOT, "core", "settings_page.html");

let pass = 0;
let fail = 0;
function ok(name, fn) {
  try {
    fn();
    pass += 1;
    console.log("  ok   " + name);
  } catch (e) {
    fail += 1;
    console.log("  FAIL " + name + "  " + ((e && e.message) ? e.message : e));
  }
}

let html = "";
ok("settings_page.html 存在", () => {
  html = fs.readFileSync(PAGE, "utf8");
  if (html.length < 1000) throw new Error("文件过小，疑似损坏");
});

ok("内联 <script> 语法", () => {
  const m = html.match(/<script>([\s\S]*?)<\/script>/);
  if (!m) throw new Error("找不到 <script> 块");
  new Function(m[1]); // 仅语法检查
});

ok("静态锚点 id 完整", () => {
  for (const id of ["chips", "form", "save", "reload", "status", "bar", "dirtyChip"]) {
    if (!html.includes('id="' + id + '"')) throw new Error("缺少静态 id: " + id);
  }
});

ok("全局 UX 锚点（主题 2：dirty 指示 / beforeunload / 逐字段校验 / 保存状态区分）", () => {
  if (!html.includes("beforeunload")) throw new Error("缺少 beforeunload 离开警告");
  if (!html.includes("field-error")) throw new Error("缺少逐字段标红机制 (field-error)");
  if (!html.includes("保存已拦截") || !html.includes("保存失败") || !html.includes("已保存")) throw new Error("保存状态三分(成功/失败/拦截)缺失");
  if (!html.includes("function validateAll") || !html.includes("function updateDirtyUI")) throw new Error("validateAll/updateDirtyUI 缺失");
  if (!html.includes("function formSnapshot")) throw new Error("dirty 快照对比缺失");
});

ok("SPEC 点路径 key 未缩水", () => {
  const keys = [
    "provider", "fallbackProviders", "defaults.sourceLanguage", "defaults.targetLanguage", "timeoutMs",
    "microsoft.apiKey", "microsoft.region", "openai.apiKey", "openai.baseUrl", "openai.model",
    "deepl.apiKey", "google.apiKey",
    "ui.enabled", "ui.displayMode", "ui.outgoing", "ui.outgoingTarget", "ui.targetLanguage",
    "ui.force", "ui.timeoutMs", "ui.translateOwn", "ui.chatLog",
    "chatLog.enabled", "chatLog.dir", "deadlockConsoleLog",
    "overlay.enabled", "overlay.autoOpen", "overlay.mode", "overlay.view", "overlay.edge",
    "overlay.opacity", "overlay.fontSize", "overlay.background", "overlay.accent",
    "port", "watchGame", "steamIdEnrichment.enabled",
  ];
  const missing = keys.filter((k) => !html.includes('"' + k + '"'));
  if (missing.length) throw new Error("页面丢失 SPEC key: " + missing.join(", "));
});

ok("API 契约标记（/api/v1/config 与 /api/v1/test）", () => {
  if (!html.includes("/api/v1/config")) throw new Error("未引用 /api/v1/config");
  if (!html.includes("/api/v1/test")) throw new Error("未引用 /api/v1/test（Key 测试入口缺失，验收未达）");
});

// 第 106 轮两个致命 bug 的回归护栏：
// ① provDetailProvider 无临时变量原地交换 → 邻位行丢失
// ② getElementById(idOf(key)) 裸 .closest → type=providers 控件组没有该 id → null 异常 → 整页载入失败 + 保存永不发出
// ③ buildProvidersSection 在挂载前 renderProvSection → 两个渲染函数静默早退 → 左列表/右栏全空
ok("端点排序使用带临时变量的真交换（第 106 轮 Bug 3）", () => {
  if (/provRows\[i0[^\]]*\]\s*=\s*r\b/.test(html)) throw new Error("排序仍是无临时变量的原地交换（邻位行会丢失）");
  const ups = html.match(/const t = provRows\[i0 - 1\][\s\S]{0,80}?provRows\[i0\] = t/g) || [];
  const dns = html.match(/const t = provRows\[i0 \+ 1\][\s\S]{0,80}?provRows\[i0\] = t/g) || [];
  if (!ups.length || !dns.length) throw new Error("↑/↓ 未使用 3 行临时变量交换");
});

ok("字段行查询走 rowOf()，不裸用 getElementById(idOf(..)).closest（第 106 轮 Bug 1/2）", () => {
  if (/getElementById\(\s*idOf\([^)]*\)\s*\)\s*\.closest/.test(html)) {
    throw new Error("存在 getElementById(idOf(...)).closest 裸调用（控件缺失时抛 null，整页载入失败/保存不生效）");
  }
  if (!html.includes("function rowOf")) throw new Error("rowOf() 缺失");
});

ok("模型接入左右栏在挂载到 #form 之后才渲染（第 106 轮 Bug 1）", () => {
  const fn = html.match(/function buildProvidersSection\(\)[\s\S]*?\n\}/);
  if (!fn) throw new Error("buildProvidersSection 缺失");
  if (/^\s{0,2}renderProvSection\(\);\s*$/m.test(fn[0])) throw new Error("buildProvidersSection 内仍在挂载前调用 renderProvSection()（会静默早退导致列表为空）");
  const rf = html.match(/function render\(\)[\s\S]*?paintKeyDots\(\);/);
  if (!rf) throw new Error("render() 缺失");
  if (!rf[0].includes("renderProvSection()")) throw new Error("render() 在挂载后未调用 renderProvSection()");
});

function liveSmoke() {
  return new Promise((resolve) => {
    const req = http.get({ host: "127.0.0.1", port: 8791, path: "/settings", timeout: 1500 }, (res) => {
      let body = "";
      res.on("data", (d) => (body += d));
      res.on("end", () => resolve({ code: res.statusCode, body }));
    });
    req.on("error", () => resolve({ code: 0 })); // 桥离线 → 跳过
    req.on("timeout", () => { req.destroy(); resolve({ code: 0 }); });
  });
}

(async () => {
  const live = await liveSmoke();
  if (live.code === 0) {
    console.log("  skip /settings 冒烟（桥 127.0.0.1:8791 未启动，不计失败）");
  } else {
    ok("GET /settings 返回 200 且含 form", () => {
      if (live.code !== 200) throw new Error("HTTP " + live.code);
      if (!live.body.includes('id="form"')) throw new Error("页面体缺少 form");
    });
  }
  console.log("ui_check: PASS " + pass + " / FAIL " + fail);
  process.exit(fail ? 1 : 0);
})();
