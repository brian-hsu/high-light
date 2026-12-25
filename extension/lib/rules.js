// 依設定和網站算出目前生效的比對規則。純函式。
(function (root) {
  'use strict';

  const storage = typeof require === 'function' ? require('./storage.js') : root.HL.storage;

  /** 回傳 matcher.compile 的輸入；data 帶顏色和統計用的 key */
  function buildSpecs(data, host) {
    if (!data.enabled || storage.isSiteDisabled(data, host)) return [];
    const specs = [];
    data.groups.forEach((group, groupIndex) => {
      if (!storage.isGroupActive(group, host)) return;
      group.keywords.forEach((keyword, order) => {
        specs.push({
          text: keyword.text,
          options: group.options,
          rank: groupIndex + 1,
          order,
          data: { color: keyword.color || group.color, key: `${group.id}:${keyword.id}` },
        });
      });
    });
    return specs;
  }

  const api = { buildSpecs };
  (root.HL = root.HL || {}).rules = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);
