// Babel Tower - 同语言直通判定(第 107 轮)
//
// 为什么需要:
//   出站翻译 //cn 之类会请求服务商,即使正文本来就是中文。模型对「已经是目标语言的
//   文本」并不总是原样返回 —— 实测 DeepSeek 把「我想玩haze」翻成 "haze"(丢掉了「我想玩」),
//   配合词典组合直译还会整句变成「岚梦」。结果就是用户发出的内容被改写。
//   结论:正文已经明显是目标语言时,不调用服务商,直接把原文当译文返回。
//
// 判据(保守,只处理明确的两种情况):
//   - 目标 zh*:含 >=2 个汉字、无假名/谚文/西里尔/希腊字母,且汉字数 >= 拉丁字母数 * 0.3
//   - 目标 en :纯 ASCII 且 >=2 个拉丁字母、无任何非 ASCII 文字
//   其余情况一律返回 false,交给服务商(避免把日文/韩文/俄文误当中文直通)。
"use strict";

const KANA_RE = /[\u3040-\u30ff\u31f0-\u31ff]/;
const HANGUL_RE = /[\u1100-\u11ff\u3130-\u318f\uac00-\ud7af]/;
const OTHER_SCRIPT_RE = /[\u0370-\u052f\u0590-\u06ff\u0900-\u097f\u0e00-\u0e7f]/; // 希腊/西里尔/希伯来/阿拉伯/天城文/泰文

function countHan(text) {
  let n = 0;
  for (const ch of String(text || "")) {
    const c = ch.codePointAt(0);
    if ((c >= 0x3400 && c <= 0x9fff) || (c >= 0xf900 && c <= 0xfaff)) n += 1;
  }
  return n;
}

function countLatin(text) {
  let n = 0;
  for (const ch of String(text || "")) {
    const c = ch.codePointAt(0);
    if ((c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a)) n += 1;
  }
  return n;
}

// 文本是否已经明显是目标语言(是则不需要翻译)
function looksAlreadyInTarget(text, targetLanguage) {
  const t = String(text || "").trim();
  if (!t) return false;
  const lang = String(targetLanguage || "").toLowerCase().split("-")[0];
  const han = countHan(t);
  const latin = countLatin(t);
  if (lang === "zh") {
    if (KANA_RE.test(t) || HANGUL_RE.test(t) || OTHER_SCRIPT_RE.test(t)) return false;
    if (han < 2) return false;
    return han >= latin * 0.3;
  }
  if (lang === "en") {
    if (/[^\x00-\x7f]/.test(t)) return false;
    return latin >= 2;
  }
  return false;
}

module.exports = { looksAlreadyInTarget };
