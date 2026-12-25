// 群組標記樣式：預設值、可接受的值、驗證。資料層、標記和設定頁共用。
(function (root) {
  'use strict';

  const colors = typeof require === 'function' ? require('./colors.js') : root.HL.colors;

  const DEFAULT_STYLE = Object.freeze({
    background: true, textColor: 'auto', bold: false, line: 'none', lineColor: 'auto', fontScale: 1,
  });
  const LINES = Object.freeze(['none', 'underline', 'wavy', 'strike']);
  const FONT_SCALES = Object.freeze([1, 1.2, 1.4, 1.6, 2]);

  const isBoolean = (value) => typeof value === 'boolean';

  /** 欄位 -> [名稱, 檢查, 可接受的值] */
  const FIELDS = Object.freeze({
    background: ['底色', isBoolean, 'true 或 false'],
    textColor: ['文字色', (v) => v === 'auto' || v === 'keep' || colors.isColor(v), 'auto、keep 或 #rrggbb'],
    bold: ['粗體', isBoolean, 'true 或 false'],
    line: ['線條', (v) => LINES.includes(v), LINES.join('、')],
    lineColor: ['線條顏色', (v) => v === 'auto' || colors.isColor(v), 'auto 或 #rrggbb'],
    fontScale: ['字體大小', (v) => FONT_SCALES.includes(v), FONT_SCALES.join('、')],
  });

  /** 補齊缺少的欄位，只保留認得的欄位，顏色轉小寫 */
  function normalize(style) {
    return Object.fromEntries(Object.keys(FIELDS).map((key) => {
      const value = style && key in style ? style[key] : DEFAULT_STYLE[key];
      return [key, typeof value === 'string' ? value.toLowerCase() : value];
    }));
  }

  /** 完整的樣式是否可以儲存；不行時回傳原因 */
  function validate(style) {
    if (style === null || typeof style !== 'object' || Array.isArray(style)) return '標記樣式格式不正確';
    for (const [key, [label, check, accepted]] of Object.entries(FIELDS)) {
      const value = typeof style[key] === 'string' ? style[key].toLowerCase() : style[key];
      if (!check(value)) {
        return `${label}（${key}）不正確：${JSON.stringify(style[key]) ?? '缺少這個欄位'}，應該是 ${accepted}`;
      }
    }
    const { background, textColor, bold, line, fontScale } = style;
    if (!background && textColor === 'keep' && !bold && line === 'none' && fontScale === 1) {
      return '沒有任何看得見的效果：底色、改變文字色、粗體、線條、放大至少要有一種';
    }
    return null;
  }

  const api = { DEFAULT_STYLE, LINES, FONT_SCALES, FIELDS, normalize, validate };
  (root.HL = root.HL || {}).styles = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);
