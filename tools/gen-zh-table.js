'use strict';
// 由 OpenCC 單字對照資料產生 extension/lib/zh-table.js。
// 所有繁簡對應併成等價類：一簡對多繁時（发→發、髮）整組視為相同。
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const parent = new Map();
function find(c) {
  if (!parent.has(c)) parent.set(c, c);
  while (parent.get(c) !== c) {
    parent.set(c, parent.get(parent.get(c)));
    c = parent.get(c);
  }
  return c;
}
function union(a, b) {
  const x = find(a);
  const y = find(b);
  if (x !== y) parent.set(y, x);
}

for (const name of ['STCharacters.txt', 'TSCharacters.txt']) {
  const lines = fs.readFileSync(path.join(root, 'vendor/opencc', name), 'utf8').split('\n');
  for (const line of lines) {
    if (!line || line.startsWith('#')) continue;
    const [from, to] = line.split('\t');
    for (const target of to.trim().split(' ')) union(from, target);
  }
}

const groups = new Map();
for (const c of parent.keys()) {
  const rep = find(c);
  if (!groups.has(rep)) groups.set(rep, []);
  groups.get(rep).push(c);
}
const list = [...groups.values()]
  .filter((g) => g.length > 1)
  .map((g) => g.sort((a, b) => a.codePointAt(0) - b.codePointAt(0)).join(''))
  .sort((a, b) => a.codePointAt(0) - b.codePointAt(0));

const notice = `// 自動產生，請勿手動修改。產生方式：node tools/gen-zh-table.js
// 資料來源：OpenCC（https://github.com/BYVoid/OpenCC）ver.1.1.9
//   data/dictionary/STCharacters.txt、TSCharacters.txt
// Copyright BYVoid and OpenCC contributors. Licensed under the Apache License 2.0
// （授權全文見同資料夾的 OPENCC-LICENSE.txt）。已修改：合併為繁簡等價字組。
`;
const body = `(function (root) {
  'use strict';
  // 以空格分隔的字組，同一組內的字視為相同
  const groups = '${list.join(' ')}';
  const table = new Map();
  for (const group of groups.split(' ')) {
    const chars = Array.from(group);
    for (const c of chars) table.set(c, chars[0]);
  }
  (root.HL = root.HL || {}).zhTable = table;
  if (typeof module !== 'undefined' && module.exports) module.exports = table;
})(globalThis);
`;
fs.writeFileSync(path.join(root, 'extension/lib/zh-table.js'), notice + body);
fs.copyFileSync(path.join(root, 'vendor/opencc/LICENSE'), path.join(root, 'extension/lib/OPENCC-LICENSE.txt'));
const largest = list.slice().sort((a, b) => b.length - a.length).slice(0, 8);
console.log(`${list.length} 組；最大的幾組：${largest.join(' ')}`);
