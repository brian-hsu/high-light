'use strict';
// content script 測試共用的小工具

/** 目前所有標記：依名稱整理的文字（在網頁環境讀取） */
const HIGHLIGHTS = `Object.fromEntries([...CSS.highlights].filter(([n]) => n.startsWith('hlx-'))
  .map(([n, h]) => [n, [...h].map(String)]))`;

const ALL_TEXT = `[...CSS.highlights].filter(([n]) => n.startsWith('hlx-')).flatMap(([, h]) => [...h].map(String))`;

/** 直接指定比對規則（略過儲存層），keywords 為字串或 { text, options, color } */
function rules(keywords) {
  const specs = keywords.map((k, order) => {
    const item = typeof k === 'string' ? { text: k } : k;
    return { text: item.text, options: item.options, rank: 1, order, data: { color: item.color || '#ffe066', key: item.text } };
  });
  return `HL.app.setRules(${JSON.stringify(specs)})`;
}

const idle = (session) => session.waitFor('HL.app.stats.scanMs > 0', { contextEval: (e) => session.isolated(e) });

module.exports = { HIGHLIGHTS, ALL_TEXT, rules, idle };
