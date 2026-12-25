// 擴充頁面（設定頁、popup）共用的 DOM 小工具。
(function (root) {
  'use strict';

  function h(tag, props = {}, ...children) {
    const element = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (key.startsWith('on')) element.addEventListener(key.slice(2), value);
      else if (key in element) element[key] = value;
      else element.setAttribute(key, value);
    }
    element.append(...children);
    return element;
  }

  /**
   * 依 id 就地更新清單：沿用既有元素，避免重畫時打斷正在進行的輸入或點擊。
   */
  function reconcile(container, items, create, update) {
    const existing = new Map([...container.children].map((el) => [el.dataset.id, el]));
    items.forEach((item, index) => {
      let element = existing.get(item.id);
      if (element) existing.delete(item.id);
      else {
        element = create(item);
        element.dataset.id = item.id;
      }
      update(element, item);
      if (container.children[index] !== element) {
        const focused = element.contains(document.activeElement) && document.activeElement;
        container.insertBefore(element, container.children[index] || null);
        if (focused) focused.focus();
      }
    });
    for (const element of existing.values()) element.remove();
  }

  /** 不覆蓋使用者正在編輯的欄位 */
  function setValue(input, value) {
    if (document.activeElement !== input && !input.dataset.dirty && input.value !== value) input.value = value;
  }

  root.HL.ui = { h, reconcile, setValue };
})(globalThis);
