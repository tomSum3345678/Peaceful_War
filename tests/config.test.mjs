import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  BUILDINGS,
  BUILDING_ORDER,
  DOCTRINES,
  DOCTRINE_ORDER,
  TRAPS,
  TRAP_ORDER,
  ENERGY_SINKS,
  ENERGY_SINK_ORDER,
  SURVIVAL_PERKS,
  FACTION_META,
  getSideIdsForCount,
} from '../src/config.js';
import { DICT } from '../src/i18n.js';

test('All buildings in BUILDING_ORDER have valid numeric config and 4-language i18n entries', () => {
  assert.equal(BUILDING_ORDER.length, 12);
  for (const id of BUILDING_ORDER) {
    const def = BUILDINGS[id];
    assert.ok(def, `Missing BUILDINGS.${id}`);
    assert.ok(Number.isInteger(def.cost) && def.cost > 0, `Invalid cost for ${id}`);
    assert.ok(Number.isInteger(def.maxPerBase) && def.maxPerBase >= 1, `Invalid maxPerBase for ${id}`);
    for (const lang of ['yue', 'zh-TW', 'zh-CN', 'en']) {
      const tr = DICT[lang].buildings[id];
      assert.ok(tr && tr.name && tr.short && tr.cardDesc && tr.desc, `Missing ${lang}.buildings.${id}`);
    }
  }
});

test('All doctrines, traps, energy sinks, perks & 2-8P factions have complete metadata', () => {
  for (const id of DOCTRINE_ORDER) {
    assert.ok(DOCTRINES[id]);
    for (const lang of ['yue', 'zh-TW', 'zh-CN', 'en']) {
      assert.ok(DICT[lang].doctrines[id]?.name && DICT[lang].doctrines[id]?.desc);
    }
  }
  for (const id of TRAP_ORDER) {
    assert.ok(TRAPS[id] && TRAPS[id].cost > 0);
  }
  for (const id of ENERGY_SINK_ORDER) {
    assert.ok(ENERGY_SINKS[id] && ENERGY_SINKS[id].baseCost > 0);
  }
  assert.ok(SURVIVAL_PERKS.length >= 6);
  for (const count of [2, 4, 5, 6, 7, 8]) {
    const ids = getSideIdsForCount(count);
    assert.equal(ids.length, count);
    ids.forEach((s) => assert.ok(FACTION_META[s]?.emoji && FACTION_META[s]?.accentHex));
  }
});

test('Open-source hygiene: public source files contain zero hardcoded Supabase URLs or secrets', () => {
  const files = [
    '../index.html',
    '../package.json',
    '../vite.config.js',
    '../.env.example',
    '../README.md',
    '../src/main.js',
    '../src/net/MultiplayerManager.js',
    '../src/net/protocol.js',
  ];
  for (const rel of files) {
    const text = fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
    assert.equal(/eyJhbGciOi/.test(text), false, `JWT/key leaked in ${rel}`);
    assert.equal(/sb_publishable_[a-zA-Z0-9]+/.test(text), false, `Supabase key leaked in ${rel}`);
    assert.equal(/sb_secret_[a-zA-Z0-9]+/.test(text), false, `Secret key leaked in ${rel}`);
    assert.equal(/https:\/\/(?!YOUR_PROJECT_ID)[a-z0-9-]+\.supabase\.co/i.test(text), false, `Hardcoded Supabase URL in ${rel}`);
  }
});
