(function () {
  'use strict';
  const { storage: S, colors, styles, scanner, highlighter, enlarger, ui: { h, reconcile, setValue } } = globalThis.HL;
  const $ = (selector) => document.querySelector(selector);

  const store = S.createStore(chrome.storage.local);
  let data = S.defaults();
  let selectedId = location.hash.slice(1);
  let view = selectedId === 'general' ? 'general' : 'group';

  const group = () => data.groups.find((g) => g.id === selectedId);

  function showStatus(message) {
    $('#status').textContent = message || '';
    $('#status').hidden = !message;
  }

  /** 所有修改都經過這裡：上鎖讀寫，失敗時顯示原因。回傳是否成功 */
  async function save(mutate) {
    try {
      await store.update(mutate);
      showStatus('');
      return true;
    } catch (error) {
      showStatus(`儲存失敗：${error.message}`);
      return false;
    } finally {
      await reload();
    }
  }

  async function reload() {
    data = await store.load();
    render();
  }

  // ---- 顏色 ----

  /** 色盤加自訂顏色；onPick 收到顏色 */
  function swatches(container, onPick) {
    const buttons = colors.PALETTE.map((color) => h('button', {
      type: 'button', className: 'swatch', title: color, 'aria-label': `顏色 ${color}`, 'data-color': color,
      onclick: () => onPick(color),
    }));
    for (const button of buttons) button.style.background = button.dataset.color;
    const custom = h('input', { type: 'color', title: '自訂顏色', onchange: (e) => onPick(e.target.value) });
    container.append(...buttons, custom);
  }

  function markSwatch(container, color) {
    for (const button of container.querySelectorAll('.swatch[data-color]')) {
      button.setAttribute('aria-pressed', String(button.dataset.color === color));
    }
    const custom = container.querySelector('input[type="color"]');
    if (color) custom.value = color;
  }

  // ---- 標記樣式 ----

  // 預覽用和網頁上相同的標記、放大程式，外觀才會一致
  const preview = $('#preview');
  const previewMarker = highlighter.createHighlighter();
  const previewEnlarger = enlarger.createEnlarger();
  const sample = preview.textContent;
  const sampleStart = sample.indexOf('這是標記的文字');
  const sampleEnd = sampleStart + '這是標記的文字'.length;

  function renderPreview({ color, style }) {
    previewMarker.clear();
    previewEnlarger.restore(preview);
    let segment = { text: sample, parts: [{ node: preview.firstChild, start: 0 }] };
    if (style.fontScale > 1) {
      const task = previewEnlarger.prepare(preview, segment,
        [{ start: sampleStart, end: sampleEnd, scale: style.fontScale }]);
      task.run(Infinity);
      segment = task.segment;
    }
    previewMarker.add(color, style, scanner.toRange(segment, sampleStart, sampleEnd));
  }

  function renderStyle(current) {
    const { style } = current;
    const custom = (value) => (value.startsWith('#') ? 'custom' : value);
    $('#style-background').checked = style.background;
    $('#style-bold').checked = style.bold;
    $('#style-text-color').value = custom(style.textColor);
    $('#style-text-custom').hidden = !style.textColor.startsWith('#');
    if (style.textColor.startsWith('#')) $('#style-text-custom').value = style.textColor;
    $('#style-line').value = style.line;
    $('#line-color').hidden = style.line === 'none';
    $('#style-line-color').value = custom(style.lineColor);
    $('#style-line-custom').hidden = !style.lineColor.startsWith('#');
    if (style.lineColor.startsWith('#')) $('#style-line-custom').value = style.lineColor;
    $('#style-font-scale').value = String(style.fontScale);
    $('#scale-hint').hidden = style.fontScale === 1;
    renderPreview(current);
  }

  /** 控制項改變時只更新那一個欄位；不接受的組合由 save 顯示原因，重畫後還原 */
  function styleControl(selector, field, read) {
    const control = $(selector);
    // 顏色選擇視窗開著時可能切換群組，所以開啟時就記下目標
    let target = '';
    if (control.type === 'color') control.addEventListener('click', () => { target = selectedId; });
    control.addEventListener('change', () => {
      const id = target || selectedId;
      target = '';
      const value = read(control, data.groups.find((g) => g.id === id));
      save((d) => S.updateGroup(d, id, { style: { [field]: value } }));
    });
  }

  /** 選「自訂」時，以目前實際畫出的顏色當起點 */
  const startingColor = (current, part) => {
    const value = styles.resolve(current.color, current.style)[part];
    return colors.isColor(value) ? value : current.color;
  };

  styleControl('#style-background', 'background', (e) => e.checked);
  styleControl('#style-bold', 'bold', (e) => e.checked);
  styleControl('#style-text-color', 'textColor',
    (e, current) => (e.value === 'custom' ? startingColor(current, 'color') : e.value));
  styleControl('#style-text-custom', 'textColor', (e) => e.value);
  styleControl('#style-line', 'line', (e) => e.value);
  styleControl('#style-line-color', 'lineColor',
    (e, current) => (e.value === 'custom' ? startingColor(current, 'lineColor') : e.value));
  styleControl('#style-line-custom', 'lineColor', (e) => e.value);
  styleControl('#style-font-scale', 'fontScale', (e) => Number(e.value));

  // ---- 群組清單 ----

  let dragId = null;

  function select(id) {
    if (id !== selectedId || view !== 'group') {
      selectedId = id;
      view = 'group';
      resetDrafts();
      showStatus('');
    }
    history.replaceState(null, '', `#${selectedId}`);
    render();
  }

  function moveGroup(id, toIndex) {
    return save((d) => S.moveGroup(d, id, toIndex));
  }

  function createGroupItem(item) {
    const id = item.id;
    const li = h('li', { draggable: true },
      h('input', {
        type: 'checkbox', className: 'enabled',
        onchange: (e) => { const enabled = e.target.checked; save((d) => S.updateGroup(d, id, { enabled })); },
      }),
      h('button', {
        type: 'button', className: 'select', onclick: () => select(id),
        onkeydown: (e) => {
          if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
          e.preventDefault();
          const index = data.groups.findIndex((g) => g.id === id);
          moveGroup(id, index + (e.key === 'ArrowUp' ? -1 : 1));
        },
      }, h('span', { className: 'dot' }), h('span', { className: 'name' })),
      h('button', {
        type: 'button', className: 'delete', title: '刪除群組', textContent: '✕',
        onclick: () => {
          const name = data.groups.find((g) => g.id === id)?.name;
          if (confirm(`確定要刪除群組「${name}」和其中的關鍵字嗎？`)) save((d) => S.removeGroup(d, id));
        },
      }));
    li.addEventListener('dragstart', (e) => {
      dragId = id;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', id);
    });
    li.addEventListener('dragover', (e) => {
      if (!dragId) return;
      e.preventDefault();
      const after = isAfter(e, li);
      li.classList.toggle('drop-after', after);
      li.classList.toggle('drop-before', !after);
    });
    li.addEventListener('dragleave', () => li.classList.remove('drop-after', 'drop-before'));
    li.addEventListener('drop', (e) => {
      e.preventDefault();
      li.classList.remove('drop-after', 'drop-before');
      const moved = dragId;
      dragId = null;
      if (!moved || moved === id) return;
      const rest = data.groups.filter((g) => g.id !== moved);
      moveGroup(moved, rest.findIndex((g) => g.id === id) + (isAfter(e, li) ? 1 : 0));
    });
    li.addEventListener('dragend', () => { dragId = null; });
    return li;
  }

  function isAfter(event, element) {
    const rect = element.getBoundingClientRect();
    return event.clientY > rect.top + rect.height / 2;
  }

  function updateGroupItem(li, item) {
    li.classList.toggle('selected', view === 'group' && item.id === selectedId);
    li.querySelector('.enabled').checked = item.enabled;
    li.querySelector('.enabled').setAttribute('aria-label', `啟用 ${item.name}`);
    li.querySelector('.dot').style.background = item.color;
    li.querySelector('.name').textContent = `${item.name}（${item.keywords.length}）`;
  }

  // ---- 網域清單欄位 ----

  /**
   * 每行一個網域。全部可辨識才儲存，否則保留輸入內容並顯示原因。
   * 輸入中只在內容有效時自動儲存，離開欄位時才提示錯誤。
   */
  function domainField(textarea, errorElement, write) {
    let timer = 0;
    async function commit(final) {
      clearTimeout(timer);
      // 寫入是非同步的，期間使用者可能切換群組，所以目標和內容都在這裡先記下
      const target = selectedId;
      const { domains, invalid } = S.parseDomainLines(textarea.value);
      if (invalid.length) {
        if (final) {
          errorElement.textContent = `無法辨識的網域，尚未儲存：${invalid.join('、')}`;
          errorElement.hidden = false;
        }
        return;
      }
      errorElement.hidden = true;
      if (await save((d) => write(d, domains, target)) && final && target === selectedId) {
        delete textarea.dataset.dirty;
        textarea.value = domains.join('\n');
      }
    }
    textarea.addEventListener('input', () => {
      textarea.dataset.dirty = '1';
      errorElement.hidden = true;
      clearTimeout(timer);
      timer = setTimeout(() => commit(false), 600);
    });
    textarea.addEventListener('change', () => commit(true));
  }

  // ---- 群組編輯 ----

  function resetDrafts() {
    for (const field of [$('#group-name'), $('#group-sites'), $('#new-keywords')]) {
      delete field.dataset.dirty;
      field.value = '';
    }
    $('#sites-error').hidden = true;
    $('#keywords-error').textContent = '';
    $('#keywords').replaceChildren();
  }

  let nameTimer = 0;
  $('#group-name').addEventListener('input', (e) => {
    const id = selectedId;
    const name = e.target.value;
    clearTimeout(nameTimer);
    if (name.trim()) nameTimer = setTimeout(() => save((d) => S.updateGroup(d, id, { name })), 400);
  });
  $('#group-name').addEventListener('change', async (e) => {
    const id = selectedId;
    const name = e.target.value;
    clearTimeout(nameTimer);
    if (!await save((d) => S.updateGroup(d, id, { name }))) e.target.value = group()?.name || '';
  });
  $('#group-enabled').addEventListener('change', (e) => {
    const id = selectedId;
    const enabled = e.target.checked;
    save((d) => S.updateGroup(d, id, { enabled }));
  });
  swatches($('#group-colors'), (color) => {
    const id = selectedId;
    save((d) => S.updateGroup(d, id, { color }));
  });
  $('#group-options').addEventListener('change', (e) => {
    const id = selectedId;
    const options = { [e.target.dataset.option]: e.target.checked };
    save((d) => S.updateGroup(d, id, { options }));
  });
  $('#site-mode').addEventListener('change', (e) => {
    const id = selectedId;
    const siteMode = e.target.value;
    save((d) => S.updateGroup(d, id, { siteMode }));
  });
  domainField($('#group-sites'), $('#sites-error'), (d, sites, id) => S.updateGroup(d, id, { sites }));

  async function addKeywords() {
    const field = $('#new-keywords');
    const texts = S.parseKeywordLines(field.value);
    if (!texts.length) return;
    const id = selectedId;
    let result;
    if (!await save((d) => { result = S.addKeywords(d, id, texts); }) || id !== selectedId) return;
    // 不接受的留在輸入框讓使用者修改
    field.value = result.invalid.map((i) => i.text).join('\n');
    const messages = result.invalid.map((i) => `「${i.text}」未新增：${i.reason}`);
    if (result.duplicates.length) messages.push(`已經有的略過：${result.duplicates.join('、')}`);
    $('#keywords-error').textContent = messages.join('；');
  }
  $('#add-keywords').addEventListener('click', addKeywords);
  $('#new-keywords').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
    e.preventDefault();
    addKeywords();
  });

  function createKeywordItem(item) {
    const groupId = selectedId;
    const id = item.id;
    const current = () => group()?.keywords.find((k) => k.id === id);
    const picker = h('div', { className: 'swatches', hidden: true },
      h('button', {
        type: 'button', className: 'inherit', textContent: '用群組色',
        onclick: () => { picker.hidden = true; save((d) => S.updateKeyword(d, groupId, id, { color: null })); },
      }));
    swatches(picker, (color) => {
      picker.hidden = true;
      save((d) => S.updateKeyword(d, groupId, id, { color }));
    });
    const text = h('input', {
      type: 'text', className: 'keyword-text', 'aria-label': '關鍵字',
      onchange: async () => {
        const value = text.value;
        const ok = await save((d) => S.updateKeyword(d, groupId, id, { text: value }));
        if (!ok) text.value = current()?.text || '';
      },
    });
    return h('li', {},
      h('div', { className: 'row' },
        h('button', { type: 'button', className: 'swatch color', onclick: () => { picker.hidden = !picker.hidden; } }),
        text,
        h('button', {
          type: 'button', className: 'delete', title: '刪除關鍵字', textContent: '✕',
          onclick: () => save((d) => S.removeKeyword(d, groupId, id)),
        })),
      picker);
  }

  function updateKeywordItem(li, item) {
    setValue(li.querySelector('.keyword-text'), item.text);
    const button = li.querySelector('.color');
    button.style.background = item.color || group().color;
    button.title = item.color ? `個別顏色 ${item.color}` : '使用群組色';
    markSwatch(li.querySelector('.swatches'), item.color);
  }

  function renderEditor(current) {
    setValue($('#group-name'), current.name);
    $('#group-enabled').checked = current.enabled;
    markSwatch($('#group-colors'), current.color);
    renderStyle(current);
    for (const box of $('#group-options').querySelectorAll('input')) box.checked = current.options[box.dataset.option];
    for (const radio of $('#site-mode').querySelectorAll('input')) radio.checked = radio.value === current.siteMode;
    $('#sites-label').hidden = current.siteMode === 'all';
    setValue($('#group-sites'), current.sites.join('\n'));
    reconcile($('#keywords'), current.keywords, createKeywordItem, updateKeywordItem);
  }

  // ---- 停用網站、匯入匯出、快捷鍵 ----

  domainField($('#disabled-sites'), $('#disabled-error'), (d, domains) => { d.disabledSites = domains; });

  async function exportFile() {
    const blob = new Blob([S.exportData(await store.load())], { type: 'application/json' });
    const date = new Date().toLocaleDateString('sv');
    const link = h('a', { href: URL.createObjectURL(blob), download: `highlight-backup-${date}.json` });
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  }
  $('#export').addEventListener('click', exportFile);

  let pendingImport = null;
  $('#import').addEventListener('click', () => $('#import-file').click());
  $('#import-file').addEventListener('change', async (e) => {
    const [file] = e.target.files;
    if (!file) return;
    const result = S.parseImport(await file.text());
    e.target.value = '';
    if (!result.ok) {
      showStatus(`匯入失敗，現有資料沒有改動。${result.error}`);
      return;
    }
    showStatus('');
    pendingImport = result.data;
    $('#import-summary').textContent = `「${file.name}」內有 ${result.data.groups.length} 個群組、`
      + `${result.data.disabledSites.length} 個停用網站。要怎麼匯入？`;
    $('#import-dialog').showModal();
  });
  $('#import-dialog').addEventListener('click', async (e) => {
    const { mode } = e.target.dataset;
    if (!mode) return;
    if (mode === 'backup') return exportFile();
    if (mode === 'replace'
      && !confirm('全部取代會刪除目前的群組和停用網站清單，無法復原。需要保留的話請先匯出備份。確定要取代嗎？')) return;
    $('#import-dialog').close();
    if (mode === 'cancel') return;
    const imported = pendingImport;
    await save((d) => { Object.assign(d, S.applyImport(d, imported, mode)); });
  });

  $('#open-shortcuts').addEventListener('click', () => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }));
  chrome.commands?.getAll().then((commands) => {
    $('#shortcuts').replaceChildren(...commands.filter((c) => c.description)
      .map((c) => h('li', {}, `${c.description}：${c.shortcut || '未設定'}`)));
  });

  // ---- 整頁 ----

  function render() {
    if (view === 'group' && !group()) {
      selectedId = data.groups[0]?.id || '';
      resetDrafts();
    }
    reconcile($('#groups'), data.groups, createGroupItem, updateGroupItem);
    const current = view === 'group' && group();
    $('#editor').hidden = !current;
    $('#general').hidden = view !== 'general';
    $('#empty').hidden = !(view === 'group' && !current);
    if (current) renderEditor(current);
    if (view === 'general') setValue($('#disabled-sites'), data.disabledSites.join('\n'));
  }

  $('#add-group').addEventListener('click', async () => {
    let id;
    if (!await save((d) => { id = S.addGroup(d).id; })) return;
    select(id);
    $('#group-name').select();
  });
  $('#show-general').addEventListener('click', () => {
    view = 'general';
    history.replaceState(null, '', '#general');
    render();
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local') reload();
  });
  reload().then(() => { document.body.dataset.ready = '1'; });
})();
