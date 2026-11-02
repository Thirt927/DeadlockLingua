"use strict";
// dictionary.js 契约护栏(离线,不读 config/dictionary.json,不联网,不改盘):
// 只锁 isLearnable(text, translation, detectedLanguage) —— 学习门控的语义:
//   1. 纯 ASCII 英文短文本(不信任服务商语言检测)
//   2. 译文非空且 != 原文(没翻译成功不学)
//   3. 防误译:多字母原文 + 单字符译文 = 检测错语言,不学
//   4. 指令(以 / 开头)不学
// 注意参数序是 (text, translation, detectedLanguage) —— 不是 record() 的
// (text, targetLanguage, translation, detectedLanguage)。
// 运行: node tests/dictionary.test.js
const path = require("path");
const assert = require("assert");

const dictionary = require(path.join(__dirname, "..", "core", "dictionary.js"));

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

const ok = dictionary.isLearnable;

t("正常英文短词可学(gg -> Good Game)", () => {
  assert.strictEqual(ok("gg", "Good Game", "en"), true);
});

t("短语可学(gank -> 来 G 了)", () => {
  assert.strictEqual(ok("gank", "来 G 了", "en"), true);
});

t("译文==原文(未翻译成功)不学", () => {
  assert.strictEqual(ok("gg", "gg", "en"), false);
});

t("译文为空不学", () => {
  assert.strictEqual(ok("gg", "", "en"), false);
});

t("非纯 ASCII 原文不学(中文直传)", () => {
  assert.strictEqual(ok("谢谢", "thanks", "zh"), false);
});

t("指令(以 / 开头)不学", () => {
  assert.strictEqual(ok("/gg", "GG", "en"), false);
});

t("原文太短(<2 字符)不学", () => {
  assert.strictEqual(ok("o", "哦", "en"), false);
});

t("原文超过 30 字符不学(避免整句固化)", () => {
  assert.strictEqual(ok("this is a very long sentence that should never be learned", "很长的句子", "en"), false);
});

t("超过 5 个词不学", () => {
  assert.strictEqual(ok("one two three four five six", "一二三四五六", "en"), false);
});

t("多字母单词 + 单字符译文 = 疑似误译,不学(wp -> 去)", () => {
  assert.strictEqual(ok("wp", "去", "en"), false);
});

t("多字母单词 + 正常译文,学(wp -> where are you)", () => {
  assert.strictEqual(ok("wp", "where are you", "en"), true);
});

console.log("\npassed=" + passed + " failed=" + failed);
if (failed > 0) process.exit(1);
