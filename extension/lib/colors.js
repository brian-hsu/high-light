// 色盤與文字色。content script、擴充頁面、Node 共用。
(function (root) {
  'use strict';

  const PALETTE = Object.freeze([
    '#ffe066', '#8ce99a', '#74c0fc', '#ffa8a8', '#e599f7',
    '#ffc078', '#66d9e8', '#c0eb75', '#f783ac', '#5f3dc4',
  ]);

  const isColor = (value) => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);

  /** 依背景亮度選黑或白，取對比較高者 */
  function textColor(background) {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const v = parseInt(background.slice(i, i + 2), 16) / 255;
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    return (luminance + 0.05) / 0.05 >= 1.05 / (luminance + 0.05) ? '#000000' : '#ffffff';
  }

  const api = { PALETTE, isColor, textColor };
  (root.HL = root.HL || {}).colors = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);
