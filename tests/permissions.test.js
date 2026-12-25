'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../extension');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
const files = fs.readdirSync(root, { recursive: true }).map(String);

test('權限只有 SPEC 6.4 所列項目', () => {
  assert.deepStrictEqual(manifest.permissions, ['storage', 'contextMenus']);
  for (const key of ['host_permissions', 'optional_permissions', 'optional_host_permissions',
    'web_accessible_resources', 'externally_connectable', 'content_security_policy']) {
    assert.strictEqual(manifest[key], undefined, key);
  }
  assert.strictEqual(manifest.content_scripts.length, 1);
  assert.deepStrictEqual(manifest.content_scripts[0].matches, ['http://*/*', 'https://*/*']);
  assert.strictEqual(manifest.content_scripts[0].all_frames, true);
});

test('程式碼沒有任何對外連線的寫法', () => {
  const network = /\bfetch\s*\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon|RTCPeerConnection|new Image\b|\bimport\s*\(/;
  for (const file of files.filter((f) => /\.(js|html|css)$/.test(f))) {
    const source = fs.readFileSync(path.join(root, file), 'utf8');
    assert.doesNotMatch(source, network, file);
    // 網址只允許出現在註解和比對用的樣式
    const code = source.split('\n').filter((line) => !/^\s*\/\//.test(line)).join('\n');
    assert.doesNotMatch(code, /(src|href)\s*=\s*["']https?:|url\(\s*["']?https?:|@import/i, file);
  }
});
