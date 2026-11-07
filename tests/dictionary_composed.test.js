"use strict";
// lookupComposed 契约护栏(离线、注入假词典,不读 config/dictionary.json、不联网):
//   1. 混入任何非 ASCII 文字时一律不命中(第 107 轮真实故障:
//      「我想玩haze」里的中文被当分隔符丢掉,只剩 haze -> 整句变「岚梦」)
//   2. 纯 ASCII 英雄简写组合仍命中("abr mid" -> 亚伯兰 中路)
//   3. 英雄名方向随目标语言:前缀 en 取官方英文名,zh 取官方中文名
//   4. 没有一个英雄简写时不抢服务商的活(anyHero 闸门)
// 运行: node tests/dictionary_composed.test.js
const path = require("path");
const assert = require("assert");

const dictionary = require(path.join(__dirname, "..", "core", "dictionary.js"));
const lookupComposed = dictionary.lookupComposed;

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

function fakeDict() {
  return {
    user: { zh: { haze: "岚梦", mid: "中路" }, en: { mid: "mid" } },
    builtin: {},
    learned: {},
  };
}

t("中文 + 英文混排不得走组合直译(我想玩haze)", () => {
  assert.strictEqual(lookupComposed("我想玩haze", "zh", fakeDict()), null);
});

t("中文 + 空格分隔的英文也不得走组合直译(我想玩 haze)", () => {
  assert.strictEqual(lookupComposed("我想玩 haze", "zh", fakeDict()), null);
});

t("纯 ASCII 英雄简写组合仍命中(haze mid)", () => {
  const hit = lookupComposed("haze mid", "zh", fakeDict());
  assert.ok(hit, "应命中");
  assert.strictEqual(hit.translation, "岚梦 中路");
  assert.strictEqual(hit.viaComposed, true);
});

t("目标 en 时英雄名取官方英文名(abr mid -> Abrams mid)", () => {
  const hit = lookupComposed("abr mid", "en", fakeDict());
  assert.ok(hit, "应命中");
  assert.strictEqual(hit.translation, "Abrams mid");
  assert.strictEqual(hit.detectedLanguage, "en");
});

t("目标 en 时不得输出中文英雄名", () => {
  const hit = lookupComposed("haze", "en", fakeDict());
  assert.ok(hit, "应命中");
  assert.strictEqual(hit.translation, "Haze");
});

t("没有一个英雄简写时不命中(不抢服务商)", () => {
  assert.strictEqual(lookupComposed("gg wp", "zh", fakeDict()), null);
});

t("超过 6 个词不命中", () => {
  assert.strictEqual(lookupComposed("haze a b c d e f", "zh", fakeDict()), null);
});

t("真实 lookup() 对「我想玩haze」不得返回 viaComposed 结果", () => {
  const hit = dictionary.lookup("我想玩haze", "zh-Hans");
  assert.ok(!hit || !hit.viaComposed, "不得经由组合直译返回:" + JSON.stringify(hit));
});

console.log("\npassed=" + passed + " failed=" + failed);
if (failed > 0) process.exit(1);
