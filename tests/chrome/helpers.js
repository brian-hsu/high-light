'use strict';
// content script 測試共用的小工具

/** 目前所有標記：依名稱整理的文字（在網頁環境讀取） */
const HIGHLIGHTS = `Object.fromEntries([...CSS.highlights].filter(([n]) => n.startsWith('hlx-'))
  .map(([n, h]) => [n, [...h].map(String)]))`;

const ALL_TEXT = `[...CSS.highlights].filter(([n]) => n.startsWith('hlx-')).flatMap(([, h]) => [...h].map(String))`;

/** 直接指定比對規則（略過儲存層），keywords 為字串或 { text, options, color, style } */
function rules(keywords) {
  const specs = keywords.map((k, order) => {
    const item = typeof k === 'string' ? { text: k } : k;
    const data = { color: item.color || '#ffe066', style: { ...styles.DEFAULT_STYLE, ...item.style }, key: item.text };
    return { text: item.text, options: item.options, rank: 1, order, data };
  });
  return `HL.app.setRules(${JSON.stringify(specs)})`;
}

const S = require('../../extension/lib/storage.js');
const styles = require('../../extension/lib/styles.js');

/** 用 [{ name, keywords, ...群組欄位 }] 建立一份設定資料 */
function settings(groups, extra = {}) {
  const data = { ...S.defaults(), ...extra };
  for (const { keywords = [], options, ...fields } of groups) {
    const group = S.addGroup(data, { options });
    Object.assign(group, fields);
    S.addKeywords(data, group.id, keywords);
  }
  return data;
}

/** 寫入擴充的儲存空間（透過背景程式，所以已開啟的分頁會收到變更通知） */
async function save(browser, data) {
  const worker = await browser.worker();
  await worker.eval(`chrome.storage.local.set(${JSON.stringify(data)})`);
}

/** content script 已載入並讀完設定 */
const ready = (session) => session.waitFor('HL.app.loaded', { contextEval: (e) => session.isolated(e) });

const idle = (session) => session.waitFor('HL.app.stats.scanMs > 0 && HL.app.enlarged', { contextEval: (e) => session.isolated(e) });

module.exports = { HIGHLIGHTS, ALL_TEXT, rules, idle, settings, save, ready };
