(async function () {
  'use strict';
  const { storage: S, rules, matcher, counts: C, ui: { h, reconcile, setValue } } = globalThis.HL;
  const $ = (selector) => document.querySelector(selector);
  const APPLY_DELAY_MS = 300;

  const store = S.createStore(chrome.storage.local);
  // ?tabId= 供把 popup 當一般分頁開啟時（測試用）指定目標
  const tabId = Number(new URLSearchParams(location.search).get('tabId'))
    || (await chrome.tabs.query({ active: true, currentWindow: true }))[0].id;

  $('#manage').addEventListener('click', () => chrome.runtime.openOptionsPage());

  let host;
  try {
    host = await chrome.tabs.sendMessage(tabId, { type: 'getHost' }, { frameId: 0 });
  } catch {
    host = undefined;
  }
  if (typeof host !== 'string') {
    $('#unavailable').hidden = false;
    document.body.dataset.ready = '1';
    return;
  }

  const tempKey = rules.tempKey(tabId);
  const countsKey = `counts:${tabId}`;
  let data = await store.load();
  let temp = (await chrome.storage.session.get(tempKey))[tempKey] || rules.emptyTemp();
  let totals = await chrome.runtime.sendMessage({ type: 'getCounts', tabId });
  let nav = { index: 0, total: 0, filter: null };

  /** 跳轉在主頁面的 content script 進行 */
  async function ask(message) {
    try {
      nav = (await chrome.tabs.sendMessage(tabId, message, { frameId: 0 })) || nav;
    } catch { /* 分頁正在換頁或已關閉 */ }
    render();
  }
  $('#prev').addEventListener('click', () => ask({ type: 'nav', direction: -1 }));
  $('#next').addEventListener('click', () => ask({ type: 'nav', direction: 1 }));

  function showStatus(message) {
    $('#status').textContent = message || '';
    $('#status').hidden = !message;
  }

  async function save(mutate) {
    try {
      await store.update(mutate);
      showStatus('');
    } catch (error) {
      showStatus(`儲存失敗：${error.message}`);
    }
    data = await store.load();
    render();
  }

  // ---- 臨時關鍵字 ----

  const tempField = $('#temp');
  let timer = 0;
  let composing = false;

  async function applyTemp() {
    clearTimeout(timer);
    timer = 0;
    const options = Object.fromEntries([...$('#temp-options').querySelectorAll('input')]
      .map((box) => [box.dataset.option, box.checked]));
    temp = { text: tempField.value, options };
    delete tempField.dataset.dirty;
    try {
      await chrome.storage.session.set({ [tempKey]: temp });
      showStatus('');
    } catch (error) {
      showStatus(`儲存失敗：${error.message}`);
    }
    render();
  }

  /** 停止輸入約 300 毫秒後套用；中文輸入法選字期間不套用 */
  function scheduleApply() {
    clearTimeout(timer);
    timer = 0;
    tempField.dataset.dirty = '1';
    if (!composing) timer = setTimeout(applyTemp, APPLY_DELAY_MS);
  }
  tempField.addEventListener('compositionstart', () => { composing = true; clearTimeout(timer); timer = 0; });
  tempField.addEventListener('compositionend', () => { composing = false; scheduleApply(); });
  tempField.addEventListener('input', scheduleApply);
  // popup 在等待時間內被關掉也不遺失
  addEventListener('pagehide', () => { if (timer) applyTemp(); });
  $('#temp-options').addEventListener('change', applyTemp);

  $('#save-group').addEventListener('click', async () => {
    await applyTemp();
    const words = rules.parseTemp(temp.text);
    const invalid = words.filter((w) => matcher.validateKeyword(w.text, temp.options));
    const valid = words.filter((w) => !invalid.includes(w));
    if (!valid.length) return;
    let saved = false;
    await save((d) => {
      const date = new Date();
      const group = S.addGroup(d, { name: `臨時關鍵字 ${date.getMonth() + 1}/${date.getDate()}`, options: temp.options });
      group.color = valid[0].color;
      S.addKeywords(d, group.id, valid.map((w) => w.text), Object.fromEntries(valid.map((w) => [w.text, w.color])));
      saved = true;
    });
    if (!saved || !$('#status').hidden) return;
    tempField.value = invalid.map((w) => w.text).join('\n');
    await applyTemp();
  });

  // ---- 開關 ----

  $('#enabled').addEventListener('change', (e) => {
    const enabled = e.target.checked;
    save((d) => { d.enabled = enabled; });
  });
  $('#site-disabled').addEventListener('change', (e) => {
    const disabled = e.target.checked;
    save((d) => S.setSiteDisabled(d, host, disabled));
  });

  // ---- 清單 ----

  function createKeyword(item) {
    const key = item.id;
    // 點一下只在這個關鍵字之間跳轉，再點一次取消
    return h('li', {}, h('button', {
      type: 'button', className: 'keyword', onclick: () => ask({ type: 'filter', key: nav.filter === key ? null : key }),
    }, h('span', { className: 'dot' }), h('span', { className: 'text' }), h('span', { className: 'count' })));
  }

  function updateKeyword(li, item) {
    const n = totals.counts[item.id] || 0;
    li.querySelector('.keyword').classList.toggle('zero', n === 0);
    li.querySelector('.keyword').setAttribute('aria-pressed', String(nav.filter === item.id));
    li.querySelector('.dot').style.background = item.color;
    li.querySelector('.text').textContent = item.text;
    li.querySelector('.count').textContent = n;
  }

  function createGroup(item) {
    const id = item.id;
    return h('li', { className: 'group' },
      h('label', { className: 'group-head' },
        h('input', {
          type: 'checkbox', className: 'group-enabled',
          onchange: (e) => { const enabled = e.target.checked; save((d) => S.updateGroup(d, id, { enabled })); },
        }),
        h('span', { className: 'dot' }), h('span', { className: 'name' }), h('span', { className: 'total' })),
      h('ul', {}));
  }

  function updateGroup(li, group) {
    li.classList.toggle('off', !group.enabled);
    li.querySelector('.group-enabled').checked = group.enabled;
    li.querySelector('.group-head .dot').style.background = group.color;
    li.querySelector('.name').textContent = group.name;
    const keywords = group.keywords.map((k) => ({ id: `${group.id}:${k.id}`, text: k.text, color: k.color || group.color }));
    li.querySelector('.total').textContent = keywords.reduce((sum, k) => sum + (totals.counts[k.id] || 0), 0);
    reconcile(li.querySelector('ul'), group.enabled ? keywords : [], createKeyword, updateKeyword);
  }

  function render() {
    $('#enabled').checked = data.enabled;
    $('#site-disabled').checked = S.isSiteDisabled(data, host);
    setValue(tempField, temp.text);
    for (const box of $('#temp-options').querySelectorAll('input')) box.checked = temp.options[box.dataset.option];

    const words = rules.parseTemp(temp.text);
    const reasons = words.map((w) => [w.text, matcher.validateKeyword(w.text, temp.options)]).filter(([, r]) => r);
    $('#temp-error').textContent = reasons.map(([text, r]) => `「${text}」不會標記：${r}`).join('；');
    $('#temp-error').hidden = !reasons.length;
    $('#save-group').disabled = words.length === reasons.length;
    reconcile($('#temp-list'), words.map((w) => ({ id: `temp:${w.text}`, ...w })), createKeyword, updateKeyword);

    // 網站範圍適用目前網頁的群組（含已關閉的，才能再打開）
    const applicable = data.groups.filter((g) => S.isGroupActive({ ...g, enabled: true }, host));
    reconcile($('#groups'), applicable, createGroup, updateGroup);
    $('#no-groups').hidden = applicable.length > 0;
    renderNav(applicable, words);
  }

  function renderNav(groups, words) {
    $('#position').textContent = `${nav.index} / ${nav.total}`;
    $('#prev').disabled = $('#next').disabled = nav.total === 0;
    const filtered = nav.filter && [
      ...words.map((w) => [`temp:${w.text}`, w.text]),
      ...groups.flatMap((g) => g.keywords.map((k) => [`${g.id}:${k.id}`, k.text])),
    ].find(([key]) => key === nav.filter)?.[1];
    $('#filter-note').hidden = !filtered;
    $('#filter-note').textContent = filtered ? `只在「${filtered}」之間跳轉，再點一次取消` : '';
    const inFrames = nav.filter
      ? (totals.counts[nav.filter] || 0) - (totals.topCounts[nav.filter] || 0)
      : totals.frameTotal;
    $('#frame-note').hidden = !inFrames;
    $('#frame-note').textContent = `另有 ${inFrames} 處在頁面內嵌框架（iframe）中，不列入跳轉`;
  }

  chrome.storage.onChanged.addListener(async (changes, area) => {
    if (area === 'local') data = await store.load();
    else if (area === 'session' && changes[countsKey]) totals = C.aggregate(changes[countsKey].newValue?.docs || {});
    else if (area === 'session' && changes[tempKey]) temp = changes[tempKey].newValue || rules.emptyTemp();
    else return;
    render();
    // 命中數變了，位置和總數也要跟著更新
    ask({ type: 'navState' });
  });

  await ask({ type: 'navState' });
  $('#main').hidden = false;
  document.body.dataset.ready = '1';
})();
