// 長期設定的讀寫、驗證、匯入匯出。其他模組不直接操作 storage.local。
// content script、背景程式、擴充頁面、Node 共用。
(function (root) {
  'use strict';

  const matcher = typeof require === 'function' ? require('./matcher.js') : root.HL.matcher;
  const colors = typeof require === 'function' ? require('./colors.js') : root.HL.colors;
  const styles = typeof require === 'function' ? require('./styles.js') : root.HL.styles;

  const SCHEMA_VERSION = 1;
  const KEYS = ['schemaVersion', 'enabled', 'disabledSites', 'groups'];
  const SITE_MODES = ['all', 'include', 'exclude'];
  const OPTION_KEYS = Object.keys(matcher.DEFAULT_OPTIONS);

  const newId = () => crypto.randomUUID();
  const defaults = () => ({ schemaVersion: SCHEMA_VERSION, enabled: true, disabledSites: [], groups: [] });

  // ---- 關鍵字與網域 ----

  /** 多行關鍵字：去除前後空白、略過空行、去除重複 */
  function parseKeywordLines(text) {
    return [...new Set(String(text).split(/\r\n|\r|\n/).map((s) => s.trim()).filter(Boolean))];
  }

  /** 接受網域或完整網址，回傳網域；無法辨識時回傳 null */
  function normalizeDomain(input) {
    let value = String(input).trim().toLowerCase();
    if (!value || /\s/.test(value)) return null;
    value = value.replace(/^\*\./, '');
    let host;
    try {
      host = new URL(/^[a-z][a-z0-9+.-]*:\/\//.test(value) ? value : `http://${value}`).hostname;
    } catch {
      return null;
    }
    host = host.replace(/\.$/, '');
    if (/^\[[0-9a-f:.]+\]$/.test(host) || host === 'localhost') return host;
    const labels = host.split('.');
    const valid = labels.length >= 2 && labels.every((l) => /^[a-z0-9_]([a-z0-9_-]*[a-z0-9_])?$/.test(l));
    return valid ? host : null;
  }

  function parseDomainLines(text) {
    const domains = new Set();
    const invalid = [];
    for (const line of parseKeywordLines(text)) {
      const domain = normalizeDomain(line);
      if (domain) domains.add(domain);
      else invalid.push(line);
    }
    return { domains: [...domains], invalid };
  }

  /** example.com 同時包含所有子網域 */
  function hostMatches(host, domains) {
    return domains.some((d) => host === d || host.endsWith(`.${d}`));
  }

  const isSiteDisabled = (data, host) => hostMatches(host, data.disabledSites);

  function isGroupActive(group, host) {
    if (!group.enabled) return false;
    if (group.siteMode === 'include') return hostMatches(host, group.sites);
    if (group.siteMode === 'exclude') return !hostMatches(host, group.sites);
    return true;
  }

  // ---- 修改操作（直接修改傳入的 data；不接受時丟出錯誤） ----

  function findGroup(data, groupId) {
    const group = data.groups.find((g) => g.id === groupId);
    if (!group) throw new Error('找不到這個群組，可能已被刪除');
    return group;
  }

  function move(list, id, toIndex) {
    const from = list.findIndex((item) => item.id === id);
    if (from === -1) return;
    const [item] = list.splice(from, 1);
    list.splice(Math.max(0, Math.min(toIndex, list.length)), 0, item);
  }

  function addGroup(data, fields = {}) {
    const group = {
      id: newId(),
      name: fields.name?.trim() || `群組 ${data.groups.length + 1}`,
      enabled: true,
      color: colors.PALETTE[data.groups.length % colors.PALETTE.length],
      style: { ...styles.DEFAULT_STYLE },
      options: { ...matcher.DEFAULT_OPTIONS, ...fields.options },
      siteMode: 'all',
      sites: [],
      keywords: [],
    };
    if (fields.color) group.color = fields.color;
    data.groups.push(group);
    return group;
  }

  function updateGroup(data, groupId, patch) {
    const group = findGroup(data, groupId);
    if ('name' in patch) {
      const name = String(patch.name).trim();
      if (!name) throw new Error('群組名稱不能是空白');
      group.name = name;
    }
    if ('enabled' in patch) group.enabled = Boolean(patch.enabled);
    if ('color' in patch) {
      if (!colors.isColor(patch.color)) throw new Error('顏色格式不正確');
      group.color = patch.color.toLowerCase();
    }
    if ('style' in patch) {
      // 只改傳入的欄位
      const style = styles.normalize({ ...group.style, ...patch.style });
      const reason = styles.validate(style);
      if (reason) throw new Error(`群組「${group.name}」的${reason}`);
      group.style = style;
    }
    if ('options' in patch) {
      const options = { ...group.options, ...patch.options };
      for (const keyword of group.keywords) {
        const reason = matcher.validateKeyword(keyword.text, options);
        if (reason) throw new Error(`關鍵字「${keyword.text}」不適用這個選項：${reason}`);
      }
      group.options = options;
    }
    if ('siteMode' in patch) {
      if (!SITE_MODES.includes(patch.siteMode)) throw new Error('網站範圍模式不正確');
      group.siteMode = patch.siteMode;
    }
    if ('sites' in patch) group.sites = [...patch.sites];
    return group;
  }

  function removeGroup(data, groupId) {
    data.groups = data.groups.filter((g) => g.id !== groupId);
  }

  const moveGroup = (data, groupId, toIndex) => move(data.groups, groupId, toIndex);

  /** texts 為字串陣列；colorsByText 可指定個別顏色 */
  function addKeywords(data, groupId, texts, colorsByText = {}) {
    const group = findGroup(data, groupId);
    const existing = new Set(group.keywords.map((k) => k.text));
    const result = { added: [], duplicates: [], invalid: [] };
    for (const raw of texts) {
      const text = String(raw).trim();
      if (!text) continue;
      const reason = matcher.validateKeyword(text, group.options);
      if (reason) result.invalid.push({ text, reason });
      else if (existing.has(text)) result.duplicates.push(text);
      else {
        existing.add(text);
        group.keywords.push({ id: newId(), text, color: colorsByText[raw] || null });
        result.added.push(text);
      }
    }
    return result;
  }

  function updateKeyword(data, groupId, keywordId, patch) {
    const group = findGroup(data, groupId);
    const keyword = group.keywords.find((k) => k.id === keywordId);
    if (!keyword) throw new Error('找不到這個關鍵字，可能已被刪除');
    if ('text' in patch) {
      const text = String(patch.text).trim();
      const reason = matcher.validateKeyword(text, group.options);
      if (reason) throw new Error(reason);
      if (group.keywords.some((k) => k !== keyword && k.text === text)) throw new Error(`群組裡已經有「${text}」`);
      keyword.text = text;
    }
    if ('color' in patch) {
      if (patch.color !== null && !colors.isColor(patch.color)) throw new Error('顏色格式不正確');
      keyword.color = patch.color && patch.color.toLowerCase();
    }
    return keyword;
  }

  function removeKeyword(data, groupId, keywordId) {
    const group = findGroup(data, groupId);
    group.keywords = group.keywords.filter((k) => k.id !== keywordId);
  }

  const moveKeyword = (data, groupId, keywordId, toIndex) => move(findGroup(data, groupId).keywords, keywordId, toIndex);

  function setSiteDisabled(data, host, disabled) {
    if (disabled) {
      if (!isSiteDisabled(data, host)) data.disabledSites.push(host);
    } else {
      data.disabledSites = data.disabledSites.filter((d) => !hostMatches(host, [d]));
    }
  }

  // ---- 匯入匯出 ----

  const exportData = (data) => JSON.stringify(Object.fromEntries(KEYS.map((k) => [k, data[k]])), null, 2);

  const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

  function check(condition, message) {
    if (!condition) throw new Error(message);
  }

  function readDomains(list, where) {
    check(Array.isArray(list), `${where}應該是網域清單`);
    return [...new Set(list.map((item) => {
      const domain = typeof item === 'string' && normalizeDomain(item);
      check(domain, `${where}有無法辨識的網域：${JSON.stringify(item)}`);
      return domain;
    }))];
  }

  function readGroup(group, index, groupIds) {
    let where = `第 ${index + 1} 個群組`;
    check(isObject(group), `${where}格式不正確`);
    check(typeof group.name === 'string' && group.name.trim(), `${where}缺少名稱`);
    where += `「${group.name}」`;
    check(typeof group.id === 'string' && group.id, `${where}缺少 id`);
    check(!groupIds.has(group.id), `${where}的 id 和其他群組重複`);
    groupIds.add(group.id);
    check(typeof group.enabled === 'boolean', `${where}的 enabled 應該是 true 或 false`);
    check(colors.isColor(group.color), `${where}的顏色格式不正確`);
    check(isObject(group.options) && OPTION_KEYS.every((k) => typeof group.options[k] === 'boolean'),
      `${where}的比對選項不完整`);
    check(SITE_MODES.includes(group.siteMode), `${where}的 siteMode 應該是 all、include 或 exclude`);
    check(Array.isArray(group.keywords), `${where}缺少關鍵字清單`);

    // 舊的匯出檔沒有 style；有的話必須完整且正確
    const hasStyle = 'style' in group;
    const styleError = hasStyle && styles.validate(group.style);
    check(!styleError, `${where}的${styleError}`);

    const options = Object.fromEntries(OPTION_KEYS.map((k) => [k, group.options[k]]));
    const ids = new Set();
    const texts = new Set();
    const keywords = [];
    group.keywords.forEach((keyword, i) => {
      const at = `${where}的第 ${i + 1} 個關鍵字`;
      check(isObject(keyword) && typeof keyword.id === 'string' && keyword.id, `${at}格式不正確`);
      check(!ids.has(keyword.id), `${at}的 id 重複`);
      ids.add(keyword.id);
      check(typeof keyword.text === 'string' && !/[\r\n]/.test(keyword.text), `${at}的文字格式不正確`);
      const text = keyword.text.trim();
      const reason = matcher.validateKeyword(text, options);
      check(!reason, `${at}：${reason}`);
      check(keyword.color === null || colors.isColor(keyword.color), `${at}的顏色格式不正確`);
      if (texts.has(text)) return;
      texts.add(text);
      keywords.push({ id: keyword.id, text, color: keyword.color });
    });

    return {
      id: group.id,
      name: group.name,
      enabled: group.enabled,
      color: group.color,
      style: styles.normalize(group.style),
      options,
      siteMode: group.siteMode,
      sites: readDomains(group.sites, `${where}的網站清單`),
      keywords,
    };
  }

  /** 驗證整個檔案。回傳 { ok: true, data } 或 { ok: false, error } */
  function parseImport(text) {
    try {
      let raw;
      try {
        raw = JSON.parse(String(text).replace(/^\ufeff/, ''));
      } catch {
        throw new Error('不是有效的 JSON 檔');
      }
      check(isObject(raw), '檔案內容不是本擴充的匯出格式');
      check('schemaVersion' in raw, '缺少 schemaVersion，不是本擴充的匯出檔');
      check(raw.schemaVersion === SCHEMA_VERSION,
        `不支援的 schemaVersion：${JSON.stringify(raw.schemaVersion)}（目前只支援 ${SCHEMA_VERSION}）`);
      check(typeof raw.enabled === 'boolean', 'enabled 應該是 true 或 false');
      check(Array.isArray(raw.groups), '缺少群組清單');
      const groupIds = new Set();
      return {
        ok: true,
        data: {
          schemaVersion: SCHEMA_VERSION,
          enabled: raw.enabled,
          disabledSites: readDomains(raw.disabledSites, '停用網站清單'),
          groups: raw.groups.map((g, i) => readGroup(g, i, groupIds)),
        },
      };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  }

  /** mode 為 merge（加入為新群組）或 replace（全部取代） */
  function applyImport(current, imported, mode) {
    if (mode === 'replace') return structuredClone(imported);
    const data = structuredClone(current);
    for (const group of structuredClone(imported.groups)) {
      group.id = newId();
      for (const keyword of group.keywords) keyword.id = newId();
      data.groups.push(group);
    }
    data.disabledSites = [...new Set([...data.disabledSites, ...imported.disabledSites])];
    return data;
  }

  // ---- 讀寫 ----

  /**
   * area 為 chrome.storage.local（或相同介面）。
   * 寫入一律經過 update()：上鎖後讀最新資料再修改，避免不同頁面互相覆蓋。
   */
  function createStore(area) {
    async function load() {
      const data = { ...defaults(), ...(await area.get(KEYS)) };
      // 既有群組沒有 style 時使用預設樣式，外觀和原本相同
      data.groups = data.groups.map((group) => ({ ...group, style: styles.normalize(group.style) }));
      return data;
    }
    function update(mutate) {
      return navigator.locks.request('hl-settings', async () => {
        const data = await load();
        const result = await mutate(data);
        await area.set(Object.fromEntries(KEYS.map((k) => [k, data[k]])));
        return result;
      });
    }
    return { load, update };
  }

  const api = {
    SCHEMA_VERSION, KEYS, SITE_MODES, defaults,
    parseKeywordLines, normalizeDomain, parseDomainLines, hostMatches, isSiteDisabled, isGroupActive,
    addGroup, updateGroup, removeGroup, moveGroup, addKeywords, updateKeyword, removeKeyword, moveKeyword,
    setSiteDisabled, exportData, parseImport, applyImport, createStore,
  };
  (root.HL = root.HL || {}).storage = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);
