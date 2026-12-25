// 依設定和網站算出目前生效的比對規則。純函式。
(function (root) {
  'use strict';

  const storage = typeof require === 'function' ? require('./storage.js') : root.HL.storage;
  const matcher = typeof require === 'function' ? require('./matcher.js') : root.HL.matcher;
  const colors = typeof require === 'function' ? require('./colors.js') : root.HL.colors;
  const styles = typeof require === 'function' ? require('./styles.js') : root.HL.styles;

  const emptyTemp = () => ({ text: '', options: { ...matcher.DEFAULT_OPTIONS } });
  const tempKey = (tabId) => `temp:${tabId}`;

  /**
   * 臨時關鍵字以換行或逗號（, ，）分隔；`\,` 表示關鍵字本身含逗號。
   * 回傳 [{ text, color }]，顏色依順序輪流取自色盤。
   */
  function parseTemp(input) {
    const words = String(input).split(/\r\n|\r|\n|(?<!\\)[,，]/)
      .map((s) => s.replace(/\\([,，])/g, '$1').trim())
      .filter(Boolean);
    return [...new Set(words)].map((text, i) => ({ text, color: colors.PALETTE[i % colors.PALETTE.length] }));
  }

  /** 把一個關鍵字接到臨時關鍵字輸入內容後面；已存在時回傳 null */
  function appendTemp(input, text) {
    if (parseTemp(input).some((k) => k.text === text)) return null;
    const escaped = text.replace(/[,，]/g, '\\$&');
    const base = String(input).replace(/\s+$/, '');
    return base ? `${base}\n${escaped}` : escaped;
  }

  /** 回傳 matcher.compile 的輸入；data 帶標記色、標記樣式和統計用的 key */
  function buildSpecs(data, host, temp) {
    if (!data.enabled || storage.isSiteDisabled(data, host)) return [];
    const specs = parseTemp(temp?.text || '').map(({ text, color }, order) => ({
      text,
      options: temp.options,
      rank: 0,
      order,
      data: { color, style: styles.DEFAULT_STYLE, key: `temp:${text}` },
    }));
    data.groups.forEach((group, groupIndex) => {
      if (!storage.isGroupActive(group, host)) return;
      const style = styles.normalize(group.style);
      group.keywords.forEach((keyword, order) => {
        specs.push({
          text: keyword.text,
          options: group.options,
          rank: groupIndex + 1,
          order,
          data: { color: keyword.color || group.color, style, key: `${group.id}:${keyword.id}` },
        });
      });
    });
    return specs;
  }

  const api = { buildSpecs, parseTemp, appendTemp, emptyTemp, tempKey };
  (root.HL = root.HL || {}).rules = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);
