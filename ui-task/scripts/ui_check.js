#!/usr/bin/env node
/**
 * ui_check.js — UI 改造循环（ui-task/RALPH.md）的页面自动校验
 *
 * 离线优先：桥不在线也不失败（跳过冒烟项）。路径相对本文件解析，无 cwd 依赖。
 * 运行：node ui-task/scripts/ui_check.js
 *
 * 检查项：
 *  1. core/settings_page.html 存在且内联 <script> 通过语法检查
 *  2. 静态锚点 id（chips/form/save/reload/status）未被破坏
 *  3. SPEC 全部点路径 key 仍在页面中（字段覆盖没有缩水）
 *  4. API 契约标记：/api/v1/config 与 /api/v1/test（Key 测试入口 = 验收项）
 *  5. 桥在线（127.0.0.1:8791）时：GET /settings 返回 200 且含 form（离线自动跳过）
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
  for (const id of ["chips", "form", "save", "reload", "status"]) {
    if (!html.includes('id="' + id + '"')) throw new Error("缺少静态 id: " + id);
  }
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
