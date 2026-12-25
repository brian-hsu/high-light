// 背景程式：協助各 iframe 與擴充頁面。
'use strict';
importScripts('lib/zh-table.js', 'lib/matcher.js', 'lib/colors.js', 'lib/storage.js');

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
  if (message.type === 'topHost' && sender.tab) {
    askTopHost(sender.tab.id).then(sendResponse);
    return true;
  }
});
