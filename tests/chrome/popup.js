'use strict';
// popup 相關測試共用：把 popup.html 開在另一個視窗並指定目標分頁
const { ready } = require('./helpers.js');

async function openPage(browser, url) {
  const page = await browser.newPage();
  await page.send('Page.bringToFront');
  const worker = await browser.worker();
  page.tabId = await worker.eval('chrome.tabs.query({ active: true, lastFocusedWindow: true }).then(([t]) => t.id)');
  await page.navigate(url);
  if (url.startsWith('http')) await ready(page);
  return page;
}

async function openPopup(browser, tabId) {
  const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank', newWindow: true });
  const popup = await browser.attach(targetId);
  await popup.navigate(`chrome-extension://${browser.extensionId}/popup.html?tabId=${tabId}`);
  await popup.waitFor('document.body.dataset.ready === "1"');
  return popup;
}

module.exports = { openPage, openPopup };
