import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DICT } from '../src/i18n.js';

function flatten(obj, prefix = '') {
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      Object.assign(out, flatten(v, key));
    } else {
      out[key] = v;
    }
  }
  return out;
}

function extractPlaceholders(str) {
  return [...String(str).matchAll(/\{(\w+)\}/g)]
    .map((m) => m[1])
    .sort()
    .join(',');
}

test('All 4 languages have identical i18n keys, non-empty strings, and matching placeholders', () => {
  const langs = ['yue', 'zh-TW', 'zh-CN', 'en'];
  const maps = Object.fromEntries(langs.map((l) => [l, flatten(DICT[l])]));
  const baseKeys = Object.keys(maps.yue).sort();

  for (const l of langs) {
    const keys = Object.keys(maps[l]).sort();
    const missing = baseKeys.filter((k) => !(k in maps[l]));
    const extra = keys.filter((k) => !(k in maps.yue));
    assert.deepEqual(missing, [], `Missing keys in ${l}: ${missing.join(', ')}`);
    assert.deepEqual(extra, [], `Extra keys in ${l}: ${extra.join(', ')}`);

    for (const k of baseKeys) {
      assert.equal(typeof maps[l][k], 'string', `${l}.${k} must be a string`);
      assert.ok(maps[l][k].length > 0, `${l}.${k} must not be empty`);
      assert.equal(
        extractPlaceholders(maps[l][k]),
        extractPlaceholders(maps.yue[k]),
        `Placeholder mismatch for ${l}.${k}`
      );
    }
  }
});

test('Every DOM id referenced by getElementById in src/main.js exists in index.html', () => {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const mainJs = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const htmlIds = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
  const referenced = [...mainJs.matchAll(/getElementById\(['"]([a-zA-Z0-9_-]+)['"]\)/g)].map((m) => m[1]);

  const missing = [...new Set(referenced)].filter((id) => !htmlIds.has(id));
  assert.deepEqual(missing, [], `Missing DOM IDs in index.html: ${missing.join(', ')}`);
});
