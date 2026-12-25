'use strict';
// 效能基準（SPEC 6.5）：100 個關鍵字、約 10 萬字。內容固定，可重現。
module.exports = function benchmark() {
  let seed = 20261225;
  const random = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  const han = Array.from('台灣大學天氣很好今日發展經濟資訊軟體工程師遠端工作薪資福利面議公司地點時間经验优先学历要求熟悉系統設計開發維護團隊合作溝通能力');
  const words = ['machine', 'learning', 'remote', 'engineer', 'data', 'cloud', 'React', 'Python', 'salary', 'team', 'ＡＢＣ１２３', 'cat'];
  const segments = [];
  let chars = 0;
  while (chars < 100000) {
    let text = '';
    while (text.length < 200) {
      if (random(6) === 0) text += ` ${words[random(words.length)]} `;
      else for (let i = 0; i < 8; i++) text += han[random(han.length)];
      text += random(5) === 0 ? '，' : '';
    }
    segments.push(text);
    chars += text.length;
  }

  const keywords = [...words];
  while (keywords.length < 100) {
    const start = random(han.length - 3);
    const word = han.slice(start, start + 2 + random(2)).join('');
    keywords.push(keywords.includes(word) ? `詞${keywords.length}` : word);
  }
  const specs = keywords.map((text, order) => ({
    text: order % 20 === 19 ? `${text[0]}?${text.slice(1)}` : text,
    // 一部分使用全字匹配、萬用字元、關閉正規化，涵蓋各種路徑
    options: {
      wildcard: order % 20 === 19,
      wholeWord: order % 10 === 3,
      caseSensitive: order % 25 === 7,
    },
    rank: 1 + Math.floor(order / 25),
    order,
    data: order,
  }));
  return { specs, keywords, segments, chars };
};
