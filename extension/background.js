// 背景程式：協助各 iframe 與擴充頁面。
'use strict';
importScripts('lib/zh-table.js', 'lib/matcher.js', 'lib/colors.js', 'lib/styles.js', 'lib/storage.js', 'lib/counts.js', 'lib/rules.js', 'menus.js');

const { counts, rules, menus } = globalThis.HL;
const countsKey = (tabId) => `counts:${tabId}`;

/**
 * 每個分頁的命中數放在 storage.session（背景程式被暫停後仍在）：
 * { docs: { documentId: { frameId, total, counts } } }
 */
function updateTab(tabId, mutate) {
  return navigator.locks.request(countsKey(tabId), async () => {
    const key = countsKey(tabId);
    const record = (await chrome.storage.session.get(key))[key] || { docs: {} };
    await mutate(record.docs);
    // 沒有任何文件時刪掉紀錄（關閉分頁後才到的訊息不會留下空紀錄）
    if (Object.keys(record.docs).length) await chrome.storage.session.set({ [key]: record });
    else await chrome.storage.session.remove(key);
    const text = counts.formatBadge(counts.aggregate(record.docs).total);
    // 圖示正在顯示右鍵加入的結果時先不覆蓋，結束後會自己恢復
    if (!menus.isFlashing(tabId)) await chrome.action.setBadgeText({ tabId, text }).catch(() => {}); // 分頁可能已關閉
    return record.docs;
  });
}

/** 要求分頁內每份文件立即重算；回不了訊息的（已移除的 iframe 等）就刪掉 */
function recount(tabId) {
  return updateTab(tabId, async (docs) => {
    await Promise.all(Object.entries(docs).map(async ([documentId, doc]) => {
      try {
        const result = await chrome.tabs.sendMessage(tabId, { type: 'recount' }, { documentId });
        Object.assign(doc, result);
      } catch {
        delete docs[documentId];
      }
    }));
  });
}

// 這項設定不會跨瀏覽器重啟保存，所以每次啟動都設
chrome.action.setBadgeBackgroundColor({ color: '#57606a' });

chrome.commands.onCommand.addListener((command, tab) => {
  const direction = { 'next-hit': 1, 'prev-hit': -1 }[command];
  if (direction && tab) chrome.tabs.sendMessage(tab.id, { type: 'nav', direction }, { frameId: 0 }).catch(() => {});
});

chrome.tabs.onRemoved.addListener((tabId) => {
  chrome.storage.session.remove(rules.tempKey(tabId));
  navigator.locks.request(countsKey(tabId), () => chrome.storage.session.remove(countsKey(tabId)));
});

/** content script 讀不到 storage.session，臨時關鍵字變更時由這裡推給分頁內所有框架 */
chrome.storage.session.onChanged.addListener((changes) => {
  for (const [key, change] of Object.entries(changes)) {
    if (!key.startsWith('temp:')) continue;
    const tabId = Number(key.slice(5));
    const temp = change.newValue || rules.emptyTemp();
    chrome.tabs.sendMessage(tabId, { type: 'temp', temp }).catch(() => {}); // 分頁可能無法執行或已關閉
  }
});

/** 向分頁最上層的 content script 詢問網域；它可能比 iframe 晚載入，所以重試幾次 */
async function askTopHost(tabId) {
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      return await chrome.tabs.sendMessage(tabId, { type: 'getHost' }, { frameId: 0 });
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  return null;
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const { tab, frameId, documentId } = sender;
  if (message.type === 'counts' && tab) {
    updateTab(tab.id, (docs) => {
      // 主頁面換了新文件，舊的主頁面紀錄不再有效
      if (frameId === 0) {
        for (const [id, doc] of Object.entries(docs)) {
          if (doc.frameId === 0 && id !== documentId) delete docs[id];
        }
      }
      docs[documentId] = { frameId, total: message.total, counts: message.counts };
    });
  }
  if (message.type === 'bye' && tab) updateTab(tab.id, (docs) => { delete docs[documentId]; });
  if (message.type === 'getTemp' && tab) {
    chrome.storage.session.get(rules.tempKey(tab.id))
      .then((items) => sendResponse(items[rules.tempKey(tab.id)] || rules.emptyTemp()));
    return true;
  }
  if (message.type === 'getCounts') {
    recount(message.tabId).then((docs) => sendResponse(counts.aggregate(docs)));
    return true;
  }
  if (message.type === 'topHost' && sender.tab) {
    askTopHost(sender.tab.id).then(sendResponse);
    return true;
  }
});
