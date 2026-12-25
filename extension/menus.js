// 右鍵選單「加入 highlight」。由 background.js 載入。
(function (root) {
  'use strict';
  const { storage: S, rules, matcher, counts } = root.HL;

  const MAX_LENGTH = 100;
  const FLASH_MS = 2000;
  const TITLE_MS = 8000;
  const PARENT = 'hl-add';
  const TEMP = 'hl-temp';
  const GROUP = 'hl-group:';

  const store = S.createStore(chrome.storage.local);
  const flashing = new Map(); // tabId -> 圖示正在顯示結果

  // ---- 選單 ----

  function create(properties) {
    return new Promise((resolve) => {
      chrome.contextMenus.create({ contexts: ['selection'], ...properties }, () => {
        void chrome.runtime.lastError;
        resolve();
      });
    });
  }

  /** 選單標題裡的 %s 會被換成選取文字，插入零寬字元避開 */
  const menuTitle = (name) => name.replaceAll('%s', '%\u200bs');

  /** 整個重建；上鎖避免同時重建造成重複 */
  function rebuild() {
    return navigator.locks.request('hl-menus', async () => {
      const { groups } = await store.load();
      await chrome.contextMenus.removeAll();
      await create({ id: PARENT, title: '加入 highlight' });
      await create({ id: TEMP, parentId: PARENT, title: '臨時標記' });
      if (groups.length) await create({ id: 'hl-separator', parentId: PARENT, type: 'separator' });
      for (const group of groups) {
        await create({ id: GROUP + group.id, parentId: PARENT, title: menuTitle(group.name) });
      }
    });
  }

  /** 選單遺失時（例如停用後又啟用擴充）補建 */
  function ensure() {
    chrome.contextMenus.update(PARENT, {}, () => {
      if (chrome.runtime.lastError) rebuild();
    });
  }

  // ---- 結果提示 ----

  async function restore(tabId) {
    const key = `counts:${tabId}`;
    const record = (await chrome.storage.session.get(key))[key];
    const text = counts.formatBadge(counts.aggregate(record?.docs || {}).total);
    await chrome.action.setBadgeText({ tabId, text });
    await chrome.action.setBadgeBackgroundColor({ tabId, color: '#57606a' });
  }

  /** 在圖示上短暫顯示結果；完整原因放在圖示的提示文字 */
  async function flash(tabId, { ok, badge, message }) {
    const token = {};
    flashing.set(tabId, token);
    try {
      await chrome.action.setBadgeBackgroundColor({ tabId, color: ok ? '#1a7f37' : '#b42318' });
      await chrome.action.setBadgeText({ tabId, text: badge });
      await chrome.action.setTitle({ tabId, title: message });
    } catch { return; } // 分頁已關閉
    setTimeout(() => {
      if (flashing.get(tabId) !== token) return;
      flashing.delete(tabId);
      restore(tabId).catch(() => {});
    }, FLASH_MS);
    setTimeout(() => {
      if (!flashing.has(tabId)) chrome.action.setTitle({ tabId, title: '關鍵字 Highlight' }).catch(() => {});
    }, TITLE_MS);
  }

  // ---- 加入 ----

  const fail = (badge, message) => ({ ok: false, badge, message });
  const added = (where) => ({ ok: true, badge: '✓', message: `已加入${where}` });

  async function addToTemp(tabId, text) {
    const key = rules.tempKey(tabId);
    return navigator.locks.request(key, async () => {
      const temp = (await chrome.storage.session.get(key))[key] || rules.emptyTemp();
      const word = temp.options.wildcard ? matcher.escapeWildcard(text) : text;
      const next = rules.appendTemp(temp.text, word);
      if (next === null) return fail('已有', `臨時標記裡已經有「${text}」`);
      await chrome.storage.session.set({ [key]: { ...temp, text: next } });
      return added('臨時標記');
    });
  }

  async function addToGroup(groupId, text) {
    let outcome;
    await store.update((data) => {
      const group = data.groups.find((g) => g.id === groupId);
      if (!group) {
        outcome = fail('失敗', '找不到這個群組，可能已被刪除');
        return;
      }
      const word = group.options.wildcard ? matcher.escapeWildcard(text) : text;
      const result = S.addKeywords(data, groupId, [word]);
      if (result.duplicates.length) outcome = fail('已有', `「${group.name}」裡已經有「${text}」`);
      else if (result.invalid.length) outcome = fail('失敗', result.invalid[0].reason);
      else outcome = added(`「${group.name}」`);
    });
    return outcome;
  }

  async function add(menuItemId, selectionText, tabId) {
    const text = String(selectionText || '').replace(/\s+/g, ' ').trim();
    let outcome;
    try {
      if (!text) outcome = fail('空白', '沒有選取可加入的文字');
      else if ([...text].length > MAX_LENGTH) outcome = fail('太長', `選取文字超過 ${MAX_LENGTH} 字元，沒有加入`);
      else if (menuItemId === TEMP) outcome = await addToTemp(tabId, text);
      else if (String(menuItemId).startsWith(GROUP)) outcome = await addToGroup(menuItemId.slice(GROUP.length), text);
      else return undefined;
    } catch (error) {
      outcome = fail('失敗', `儲存失敗：${error.message}`);
    }
    await flash(tabId, outcome);
    return outcome;
  }

  chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (tab?.id >= 0) add(info.menuItemId, info.selectionText, tab.id);
  });
  chrome.runtime.onInstalled.addListener(rebuild);
  chrome.runtime.onStartup.addListener(rebuild);
  chrome.storage.local.onChanged.addListener((changes) => {
    if (changes.groups) rebuild();
  });
  ensure();

  root.HL.menus = { add, rebuild, isFlashing: (tabId) => flashing.has(tabId) };
})(globalThis);
