"use strict";
// config.js 契约护栏(离线,不读 config/config.json,不联网):
// 锁死 Web 设置页 Key 卡片依赖的读写语义 ——
//   1. mask():Key 只回 "********" + hasApiKey 标志,任何序列化输出不得含明文
//   2. applyMaskedUpdate() 打码回传:"********" = 保留原 Key,不覆盖
//   3. 显式空串 = 清除 Key(页面「清空」勾选语义),新明文 = 写入
//   4. 旧单端点 openai.apiKey/baseUrl/model 字段仍生效(Key 卡片 legacy 子区)
//   5. providers 行式:Key 只写(打码描述符回传 = 保持原值;id 合并形态保留原行)
// 运行: node tests/config.test.js
const path = require("path");
const assert = require("assert");

const config = require(path.join(__dirname, "..", "core", "config.js"));

let passed = 0;
let failed = 0;
function t(name, fn) {
  try {
    fn();
    passed += 1;
    console.log("  ok  " + name);
  } catch (e) {
    failed += 1;
    console.log("FAIL  " + name + "\n      " + (e && e.stack ? e.stack.split("\n").slice(0, 3).join("\n      ") : e));
  }
}

// 带"真值"的当前配置(全部是假 Key,仅用于内存语义测试)
function withKeys() {
  return config.normalize({
    provider: "microsoft",
    microsoft: { apiKey: "ms-real-key", region: "eastasia" },
    deepl: { apiKey: "dl-real-key" },
    google: { apiKey: "gg-real-key" },
    openai: {
      providers: [{
        id: "p1", name: "DeepSeek", builtin: true,
        baseUrl: "https://api.deepseek.com", model: "deepseek-chat", enabled: true,
        keys: [{ id: "k1", value: "sk-row-real", enabled: true }],
      }],
    },
    fallbackProviders: ["openai", "deepl"],
  });
}

console.log("== mask: 打码输出 ==");

t("mask: 已配 Key 的服务商回 '********' + hasApiKey=true", () => {
  const m = config.mask(withKeys());
  assert.strictEqual(m.microsoft.apiKey, "********");
  assert.strictEqual(m.microsoft.hasApiKey, true);
  assert.strictEqual(m.deepl.hasApiKey, true);
  assert.strictEqual(m.google.hasApiKey, true);
});

t("mask: 未配 Key 回空串 + hasApiKey=false", () => {
  const m = config.mask(config.normalize({}));
  assert.strictEqual(m.microsoft.apiKey, "");
  assert.strictEqual(m.microsoft.hasApiKey, false);
  assert.strictEqual(m.openai.hasApiKey, false);
});

t("mask: 全量序列化不含任何明文 Key", () => {
  const m = config.mask(withKeys());
  const dump = JSON.stringify(m);
  for (const secret of ["ms-real-key", "dl-real-key", "gg-real-key", "sk-row-real"]) {
    assert.ok(!dump.includes(secret), "泄露明文: " + secret);
  }
});

t("mask: providers 行内 Key 只回脱敏描述符", () => {
  const m = config.mask(withKeys());
  const row = m.openai.providers[0];
  assert.strictEqual(row.keys.length, 1);
  assert.ok(!("value" in row.keys[0]), "行内 Key 不得回传 value 字段");
  assert.strictEqual(typeof row.keys[0].mask, "string");
});

console.log("== applyMaskedUpdate: 打码回传语义 ==");

t("打码回传 '********' 不覆盖原 Key(微软)", () => {
  const out = config.applyMaskedUpdate(withKeys(), { microsoft: { apiKey: "********" } });
  assert.strictEqual(out.microsoft.apiKey, "ms-real-key");
});

t("新明文覆盖 Key", () => {
  const out = config.applyMaskedUpdate(withKeys(), { deepl: { apiKey: "sk-test-dummy-2" } });
  assert.strictEqual(out.deepl.apiKey, "sk-test-dummy-2");
});

t("显式空串清除 Key(页面「清空」语义)", () => {
  const out = config.applyMaskedUpdate(withKeys(), { google: { apiKey: "" } });
  assert.strictEqual(out.google.apiKey, "");
});

t("region/endpoint 文本字段随嵌套块写入", () => {
  const out = config.applyMaskedUpdate(withKeys(), { microsoft: { apiKey: "********", region: "southeastasia" } });
  assert.strictEqual(out.microsoft.region, "southeastasia");
});

console.log("== applyMaskedUpdate: 旧单端点 openai 字段 ==");

t("openai.apiKey 打码回传保留原值", () => {
  const cur = withKeys();
  cur.openai.apiKey = "sk-legacy-real"; // 模拟旧版写入的 legacy 字段仍在库中
  const out = config.applyMaskedUpdate(cur, { openai: { apiKey: "********" } });
  assert.strictEqual(out.openai.apiKey, "sk-legacy-real", "打码回传不得覆盖/清空 legacy Key");
});

t("openai.baseUrl/model 写入", () => {
  const out = config.applyMaskedUpdate(withKeys(), { openai: { baseUrl: "https://api.deepseek.com", model: "deepseek-chat" } });
  assert.strictEqual(out.openai.baseUrl, "https://api.deepseek.com");
  assert.strictEqual(out.openai.model, "deepseek-chat");
});

// 2026-12-11 用户实踩:在网页设置里填了新 Key(legacy 字段),保存后 Key 没了 / 测试还 401。
// 根因是 applyOpenaiProviders 末尾用「第 1 个可用行」回填 openai.apiKey,而第 1 行没 Key
// 时回填到后面有 Key 的行,把用户刚写的值覆盖。
t("legacy apiKey + providers 同时下发:Key 写进第一个无 Key 的启用行,不被回填覆盖", () => {
  const cur = config.normalize({
    provider: "openai",
    openai: {
      apiKey: "sk-old-agnes",
      baseUrl: "https://agnes.example/v1",
      model: "agnes-3.0-flash",
      providers: [
        { id: "legacy", name: "deepseek", builtUrl: "", baseUrl: "https://api.deepseek.com", model: "deepseek-chat", enabled: true, keys: [] },
        { id: "p2", name: "agnes", baseUrl: "https://agnes.example/v1", model: "agnes-3.0-flash", enabled: true, keys: [{ id: "k2", value: "sk-old-agnes", enabled: true }] },
      ],
    },
  });
  const out = config.applyMaskedUpdate(cur, {
    openai: {
      apiKey: "sk-brand-new-777",
      providers: [
        { id: "legacy", name: "deepseek", baseUrl: "https://api.deepseek.com", model: "deepseek-chat", enabled: true, keys: [] },
        { id: "p2", name: "agnes", baseUrl: "https://agnes.example/v1", model: "agnes-3.0-flash", enabled: true, keys: [{ id: "k2", value: config.maskKeyValue("sk-old-agnes"), enabled: true }] },
      ],
    },
  });
  assert.strictEqual(out.openai.providers[0].keys.length, 1, "新 Key 应写进第 1 个无 Key 的行");
  assert.strictEqual(out.openai.providers[0].keys[0].value, "sk-brand-new-777");
  assert.strictEqual(out.openai.providers[0].keys[0].value.indexOf("\uFFFD"), -1, "不得存入损坏串");
  assert.strictEqual(out.openai.apiKey, "sk-brand-new-777", "顶层 apiKey 应跟上新 Key");
  assert.strictEqual(out.openai.baseUrl, "https://api.deepseek.com", "顶层 baseUrl 应指向拿 Key 的那一行");
  assert.strictEqual(out.openai.providers[1].keys[0].value, "sk-old-agnes", "另一行的打码 Key 仍保留原值");
});

console.log("== applyMaskedUpdate: providers 行式(Key 只写) ==");

t("完整重写: 打码描述符回传 = 保持原 Key 值", () => {
  const out = config.applyMaskedUpdate(withKeys(), {
    openai: { providers: [{
      id: "p1", name: "DeepSeek", builtin: true, baseUrl: "https://api.deepseek.com",
      model: "deepseek-chat", enabled: true,
      keys: [{ id: "k1", value: config.maskKeyValue("sk-row-real"), enabled: true }], // GET 回传的脱敏描述符
    }] },
  });
  assert.strictEqual(out.openai.providers[0].keys[0].value, "sk-row-real");
});

t("完整重写: 新 Key 明文写入;未带 id 的 Key 落新 id", () => {
  const out = config.applyMaskedUpdate(withKeys(), {
    openai: { providers: [{
      id: "p1", name: "DeepSeek", baseUrl: "https://api.deepseek.com", model: "deepseek-chat", enabled: true,
      keys: [
        { id: "k1", value: "sk-row-real", enabled: true },
        { id: "", value: "sk-test-dummy-new", enabled: true },
      ],
    }] },
  });
  assert.strictEqual(out.openai.providers[0].keys.length, 2);
  assert.strictEqual(out.openai.providers[0].keys[1].value, "sk-test-dummy-new");
  assert.ok(out.openai.providers[0].keys[1].id);
});

t("完整重写: 删 Key = 行内 keys 空数组", () => {
  const out = config.applyMaskedUpdate(withKeys(), {
    openai: { providers: [{
      id: "p1", name: "DeepSeek", baseUrl: "https://api.deepseek.com", model: "deepseek-chat", enabled: true,
      keys: [],
    }] },
  });
  assert.strictEqual(out.openai.providers[0].keys.length, 0);
});

t("id 合并形态: 不带 baseUrl/keys 只改顺序/开关/名字", () => {
  const out = config.applyMaskedUpdate(withKeys(), {
    openai: { providers: [{ id: "p1", name: "改名", enabled: false }] },
  });
  assert.strictEqual(out.openai.providers[0].name, "改名");
  assert.strictEqual(out.openai.providers[0].enabled, false);
  assert.strictEqual(out.openai.providers[0].keys[0].value, "sk-row-real"); // 原 Key 不丢
});

console.log("== applyMaskedUpdate: 通用字段 ==");

t("fallbackProviders 只留字符串、保序", () => {
  const out = config.applyMaskedUpdate(withKeys(), { fallbackProviders: ["deepl", 42, null, "google", "deepl"] });
  assert.deepStrictEqual(out.fallbackProviders, ["deepl", "google", "deepl"]);
});

t("旧单 Key(无端点列表)写入 legacy 字段,normalize 后迁成第 1 行", () => {
  const out = config.applyMaskedUpdate(config.normalize({}), {
    openai: { apiKey: "sk-test-dummy-legacy" },
  });
  assert.strictEqual(out.openai.apiKey, "sk-test-dummy-legacy"); // applyMaskedUpdate 只写字段
  const norm = config.normalize(out); // load() 时 normalize 才做迁移
  assert.strictEqual(norm.openai.providers.length, 1);
  assert.strictEqual(norm.openai.providers[0].id, "legacy");
  assert.strictEqual(norm.openai.providers[0].keys[0].value, "sk-test-dummy-legacy");
});

console.log("== applyMaskedUpdate: 端点行 Key 只写语义回归 ==");

t("新 Key 传打码哨兵但库里无原值 → 丢弃,绝不把字面哨兵存成 Key", () => {
  const out = config.applyMaskedUpdate(withKeys(), {
    openai: { providers: [{ id: "pn", name: "N", baseUrl: "https://n.example", model: "m", enabled: true,
      keys: [{ id: "nk1", value: "********", enabled: true }, { id: "nk2", value: "sk-…abcd", enabled: true }] }] },
  });
  const row = out.openai.providers.find(function (r) { return r.id === "pn"; });
  assert.strictEqual(row.keys.length, 0, "无原值的 '********' / 打码描述符不下沉为 Key");
});

t("免 Key 行(keys:[]) 原样保留,Ollama 等免 Key 端点可用", () => {
  const out = config.applyMaskedUpdate(withKeys(), {
    openai: { providers: [{ id: "po", name: "Ollama", baseUrl: "http://127.0.0.1:11434/v1", model: "llama3", enabled: true, keys: [] }] },
  });
  const row = out.openai.providers.find(function (r) { return r.id === "po"; });
  assert.ok(Array.isArray(row.keys) && row.keys.length === 0);
});

t("新 Key 明文字 → 存库;旧行打码哨兵 → 保留原值", () => {
  const out = config.applyMaskedUpdate(withKeys(), {
    openai: { providers: [
      { id: "p1", name: "A", baseUrl: "https://a.example", model: "m", enabled: true,
        keys: [{ id: "k1", value: "sk-row-…", enabled: true }, { id: "kn", value: "sk-new-plain", enabled: true }] },
    ] },
  });
  const row = out.openai.providers.find(function (r) { return r.id === "p1"; });
  assert.strictEqual(row.keys.find(function (k) { return k.id === "k1"; }).value, "sk-row-real", "打码哨兵保留原值");
  assert.strictEqual(row.keys.find(function (k) { return k.id === "kn"; }).value, "sk-new-plain", "新明文字入库");
});

t("传输管道把打码串的 … 损坏成 U+FFFD → 仍识别为哨兵,绝不当明文入库(回环事故回归)", () => {
  // 有原值:损坏描述符 → 保留库里明文
  const out1 = config.applyMaskedUpdate(withKeys(), {
    openai: { providers: [{ id: "p1", name: "A", baseUrl: "https://a.example", model: "m", enabled: true,
      keys: [{ id: "k1", value: "sk-\uFFFD\uFFFD6787", enabled: true }] }] },
  });
  assert.strictEqual(out1.openai.providers.find(function (r) { return r.id === "p1"; }).keys[0].value, "sk-row-real", "损坏描述符保留原值");
  // 无原值:损坏描述符 → 丢弃,不把字面 U+FFFD 存成 Key
  const out2 = config.applyMaskedUpdate(withKeys(), {
    openai: { providers: [{ id: "pn2", name: "N2", baseUrl: "https://n2.example", model: "m", enabled: true,
      keys: [{ id: "nk", value: "sk-\uFFFD\uFFFD0000", enabled: true }] }] },
  });
  assert.strictEqual(out2.openai.providers.find(function (r) { return r.id === "pn2"; }).keys.length, 0, "无原值的损坏描述符不下沉");
});

console.log("\npassed=" + passed + " failed=" + failed);
if (failed > 0) process.exit(1);
