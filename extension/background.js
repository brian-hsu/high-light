// 背景程式：協助各 iframe 與擴充頁面。
'use strict';
importScripts('lib/zh-table.js', 'lib/matcher.js', 'lib/colors.js', 'lib/storage.js', 'lib/counts.js');

const { counts } = globalThis.HL;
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
    await chrome.storage.session.set({ [key]: record });
    const text = counts.formatBadge(counts.aggregate(record.docs).total);
    await chrome.action.setBadgeText({ tabId, text }).catch(() => {}); // 分頁可能已關閉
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

chrome.runtime.onInstalled.addListener(() => chrome.action.setBadgeBackgroundColor({ color: '#57606a' }));

chrome.tabs.onRemoved.addListener((tabId) => {
  navigator.locks.request(countsKey(tabId), () => chrome.storage.session.remove(countsKey(tabId)));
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
  if (message.type === 'getCounts') {
    recount(message.tabId).then((docs) => sendResponse(counts.aggregate(docs)));
    return true;
  }
  if (message.type === 'topHost' && sender.tab) {
    askTopHost(sender.tab.id).then(sendResponse);
    return true;
  }
});
