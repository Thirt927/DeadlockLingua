"use strict";
// lang_guard.looksAlreadyInTarget 契约护栏(纯函数,离线):
//   目标 zh :中文正文直通(不再花一次服务商调用、也不再被模型改写)
//   目标 zh :日文(含假名)/韩文/俄文不得误判成中文
//   目标 zh :以英文为主、只夹一两个汉字的长句不得直通(仍需翻译)
//   目标 en :纯英文直通;含非 ASCII 文字时不直通
//   其它语言:一律 false(交服务商)
// 运行: node tests/lang_guard.test.js
const path = require("path");
const assert = require("assert");

const { looksAlreadyInTarget } = require(path.join(__dirname, "..", "core", "lang_guard.js"));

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

t("中文目标 + 中文正文 -> 直通", () => {
  assert.strictEqual(looksAlreadyInTarget("我想玩haze", "zh-Hans"), true);
});

t("中文目标 + 纯中文 -> 直通", () => {
  assert.strictEqual(looksAlreadyInTarget("中路来人", "zh-Hans"), true);
});

t("中文目标 + 英文为主只夹一个汉字 -> 不直通", () => {
  assert.strictEqual(looksAlreadyInTarget("we should gank haze 强", "zh-Hans"), false);
});

t("中文目标 + 日文(含假名) -> 不直通", () => {
  assert.strictEqual(looksAlreadyInTarget("hazeを遊びたい", "zh-Hans"), false);
});

t("中文目标 + 韩文 -> 不直通", () => {
  assert.strictEqual(looksAlreadyInTarget("나는 하즈", "zh-Hans"), false);
});

t("中文目标 + 俄文 -> 不直通", () => {
  assert.strictEqual(looksAlreadyInTarget("хочу играть", "zh-Hans"), false);
});

t("中文目标 + 纯英文 -> 不直通(仍需翻译)", () => {
  assert.strictEqual(looksAlreadyInTarget("want to play haze", "zh-Hans"), false);
});

t("英文目标 + 纯英文 -> 直通", () => {
  assert.strictEqual(looksAlreadyInTarget("want to play haze", "en"), true);
});

t("英文目标 + 中文 -> 不直通", () => {
  assert.strictEqual(looksAlreadyInTarget("我想玩haze", "en"), false);
});

t("其它目标语言 -> 不直通", () => {
  assert.strictEqual(looksAlreadyInTarget("hello", "ja"), false);
});

t("空文本 -> 不直通", () => {
  assert.strictEqual(looksAlreadyInTarget("   ", "zh-Hans"), false);
});

console.log("\npassed=" + passed + " failed=" + failed);
if (failed > 0) process.exit(1);
