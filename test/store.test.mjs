import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  MAGPIE_PROVIDER_ID,
  inspectMottyDb,
  mottyTakeoverInstalled,
  parseSelection,
  restoreMottyDb,
  syncToMottyDb,
} from '../lib/motty-store.mjs';

// The exact migration statements from t8y2/motty internal/ai/store/store.go (schemaVersion 10).
const MIGRATIONS = [
  `CREATE TABLE providers (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL,
    base_url TEXT NOT NULL, api_key TEXT NOT NULL, enabled INTEGER NOT NULL);
  CREATE TABLE models (
    provider_id TEXT NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
    name TEXT NOT NULL, enabled INTEGER NOT NULL, PRIMARY KEY (provider_id, name));
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE conversations (
    id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, session_label TEXT NOT NULL,
    created INTEGER NOT NULL, updated INTEGER NOT NULL);
  CREATE TABLE messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    role TEXT NOT NULL, text TEXT NOT NULL, reasoning TEXT NOT NULL,
    tool_json BLOB, created INTEGER NOT NULL);`,
  `ALTER TABLE providers ADD COLUMN has_key INTEGER NOT NULL DEFAULT 0;
  UPDATE providers SET has_key = (api_key <> '');`,
  `ALTER TABLE providers ADD COLUMN cli_path TEXT NOT NULL DEFAULT '';`,
  `ALTER TABLE providers ADD COLUMN auth_style TEXT NOT NULL DEFAULT '';`,
  `CREATE TABLE agent_audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, host_id TEXT NOT NULL,
    host_label TEXT NOT NULL, tool TEXT NOT NULL, summary TEXT NOT NULL, outcome TEXT NOT NULL);`,
  `ALTER TABLE providers ADD COLUMN api_format TEXT NOT NULL DEFAULT '';`,
  `ALTER TABLE providers ADD COLUMN models_url TEXT NOT NULL DEFAULT '';`,
  `ALTER TABLE models ADD COLUMN reasoning_enabled INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE models ADD COLUMN reasoning_levels TEXT NOT NULL DEFAULT '';
  ALTER TABLE models ADD COLUMN reasoning_default TEXT NOT NULL DEFAULT '';`,
  `ALTER TABLE providers ADD COLUMN proxy_url TEXT NOT NULL DEFAULT '';
  ALTER TABLE providers ADD COLUMN has_proxy_password INTEGER NOT NULL DEFAULT 0;`,
  `ALTER TABLE models ADD COLUMN display_name TEXT NOT NULL DEFAULT '';
  ALTER TABLE models ADD COLUMN discovered INTEGER NOT NULL DEFAULT 0;`,
];

const GATEWAY = 'http://127.0.0.1:3425/agent/motty/v1';

function makeDb(t, { schema = 10, userDefault = null } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'motty-store-'));
  const file = path.join(dir, 'ai.db');
  const db = new DatabaseSync(file);
  try {
    for (const migration of MIGRATIONS) db.exec(migration);
    db.prepare('INSERT INTO providers(id, name, kind, base_url, api_key, enabled) VALUES(?, ?, ?, ?, ?, ?)').run(
      'mine', 'My API', 'openai', 'https://example.com/v1', 'sk-secret', 1,
    );
    db.prepare('INSERT INTO models(provider_id, name, enabled) VALUES(?, ?, ?)').run('mine', 'gpt-x', 1);
    if (userDefault) {
      db.prepare('INSERT INTO settings(key, value) VALUES(?, ?)').run('default_model.provider', userDefault.provider);
      db.prepare('INSERT INTO settings(key, value) VALUES(?, ?)').run('default_model.name', userDefault.model);
    }
    db.exec(`PRAGMA user_version = ${schema}`);
  } finally {
    db.close();
  }
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return file;
}

function withDb(t, file, fn) {
  const db = new DatabaseSync(file);
  try {
    fn(db);
  } finally {
    db.close();
  }
}

function selection(overrides = {}) {
  return parseSelection({
    'gateway.url': GATEWAY,
    model: 'model-a',
    models: [
      { name: 'model-a', label: 'Model A', efforts: ['low', 'high'] },
      { name: 'model-b' },
    ],
    ...overrides,
  });
}

test('parseSelection accepts flat and nested gateway shapes and drops disconnected files', () => {
  const flat = selection();
  assert.equal(flat.gatewayUrl, GATEWAY);
  assert.equal(flat.model, 'model-a');
  assert.deepEqual(flat.models, [
    { name: 'model-a', label: 'Model A', efforts: ['low', 'high'] },
    { name: 'model-b' },
  ]);
  const nested = parseSelection({ gateway: { url: GATEWAY }, model: 'm', models: [{ name: 'm' }] });
  assert.equal(nested.gatewayUrl, GATEWAY);
  assert.equal(parseSelection(null), null);
  assert.equal(parseSelection({}), null);
  assert.equal(parseSelection({ model: 'm', models: [{ name: 'm' }] }), null);
  const amended = parseSelection({ 'gateway.url': GATEWAY, model: 'ghost', models: [{ name: 'real' }] });
  assert.deepEqual(amended.models, [{ name: 'ghost' }, { name: 'real' }]);
});

test('sync installs the Magpie provider, models, and default without the gateway key', (t) => {
  const file = makeDb(t);
  const first = syncToMottyDb(file, selection());
  assert.equal(first.ok, true, first.reason);
  assert.equal(first.changed, true);
  assert.equal(first.modelCount, 2);
  assert.equal(first.state.previousDefault, null);

  withDb(t, file, (db) => {
    const provider = db.prepare('SELECT * FROM providers WHERE id = ?').get(MAGPIE_PROVIDER_ID);
    assert.equal(provider.name, 'Magpie');
    assert.equal(provider.kind, 'openai');
    assert.equal(provider.base_url, GATEWAY);
    assert.equal(provider.api_key, '');
    assert.equal(provider.has_key, 0);
    assert.equal(provider.enabled, 1);
    const models = db
      .prepare('SELECT name, enabled, reasoning_enabled, reasoning_levels, display_name FROM models WHERE provider_id = ? ORDER BY name')
      .all(MAGPIE_PROVIDER_ID);
    assert.deepEqual(models.map((m) => ({ ...m })), [
      { name: 'model-a', enabled: 1, reasoning_enabled: 1, reasoning_levels: 'low,high', display_name: 'Model A' },
      { name: 'model-b', enabled: 1, reasoning_enabled: 0, reasoning_levels: '', display_name: '' },
    ]);
    const defaults = db.prepare('SELECT key, value FROM settings ORDER BY key').all();
    assert.deepEqual(defaults.map((row) => ({ ...row })), [
      { key: 'default_model.name', value: 'model-a' },
      { key: 'default_model.provider', value: MAGPIE_PROVIDER_ID },
    ]);
  });

  const second = syncToMottyDb(file, selection(), first.state);
  assert.equal(second.ok, true);
  assert.equal(second.changed, false);
});

test('first takeover snapshots the user default and restore reinstates it', (t) => {
  const file = makeDb(t, { userDefault: { provider: 'mine', model: 'gpt-x' } });
  const synced = syncToMottyDb(file, selection());
  assert.equal(synced.ok, true, synced.reason);
  assert.deepEqual(synced.state.previousDefault, { provider: 'mine', model: 'gpt-x' });
  assert.equal(inspectMottyDb(file).providerInstalled, true);

  const restored = restoreMottyDb(file, synced.state);
  assert.equal(restored.ok, true, restored.reason);
  assert.equal(restored.changed, true);
  const summary = inspectMottyDb(file);
  assert.equal(summary.providerInstalled, false);
  assert.equal(summary.modelCount, 0);
  assert.equal(summary.defaultProvider, 'mine');
  assert.equal(summary.defaultModel, 'gpt-x');
  withDb(t, file, (db) => {
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM providers WHERE id = ?').get(MAGPIE_PROVIDER_ID).n, 0);
  });
  const again = restoreMottyDb(file, synced.state);
  assert.equal(again.ok, true);
  assert.equal(again.changed, false);
});

test('a failed state write cannot erase the captured default', (t) => {
  const file = makeDb(t, { userDefault: { provider: 'mine', model: 'gpt-x' } });
  const first = syncToMottyDb(file, selection());
  assert.deepEqual(first.state.previousDefault, { provider: 'mine', model: 'gpt-x' });

  // The state file vanished or was rewritten with a null capture; the
  // database copy is authoritative from here on.
  const stale = syncToMottyDb(file, selection(), { active: true, previousDefault: null });
  assert.equal(stale.ok, true, stale.reason);
  assert.deepEqual(stale.state.previousDefault, { provider: 'mine', model: 'gpt-x' });

  const restored = restoreMottyDb(file, { active: true, previousDefault: null });
  assert.equal(restored.ok, true, restored.reason);
  const summary = inspectMottyDb(file);
  assert.equal(summary.defaultProvider, 'mine');
  assert.equal(summary.defaultModel, 'gpt-x');
  withDb(t, file, (db) => {
    assert.equal(db.prepare('SELECT 1 FROM settings WHERE key = ?').get('magpie.previousDefault'), undefined);
  });
});

test('legacy state still restores when the database copy is absent', (t) => {
  const file = makeDb(t, { userDefault: { provider: 'mine', model: 'gpt-x' } });
  const synced = syncToMottyDb(file, selection());
  withDb(t, file, (db) => {
    db.prepare('DELETE FROM settings WHERE key = ?').run('magpie.previousDefault');
  });
  const restored = restoreMottyDb(file, synced.state);
  assert.equal(restored.ok, true, restored.reason);
  const summary = inspectMottyDb(file);
  assert.equal(summary.defaultProvider, 'mine');
  assert.equal(summary.defaultModel, 'gpt-x');
});

test('takeover detection survives a missing state file', (t) => {
  const file = makeDb(t);
  assert.equal(mottyTakeoverInstalled(file), false);
  syncToMottyDb(file, selection());
  assert.equal(mottyTakeoverInstalled(file), true);
  restoreMottyDb(file, null);
  assert.equal(mottyTakeoverInstalled(file), false);
});

test('restore keeps a default the user changed away from the plugin provider', (t) => {
  const file = makeDb(t, { userDefault: { provider: 'mine', model: 'gpt-x' } });
  const synced = syncToMottyDb(file, selection());
  withDb(t, file, (db) => {
    db.prepare('UPDATE settings SET value = ? WHERE key = ?').run('mine', 'default_model.provider');
    db.prepare('UPDATE settings SET value = ? WHERE key = ?').run('gpt-x', 'default_model.name');
  });
  const restored = restoreMottyDb(file, synced.state);
  assert.equal(restored.ok, true);
  const summary = inspectMottyDb(file);
  assert.equal(summary.defaultProvider, 'mine');
  assert.equal(summary.defaultModel, 'gpt-x');
});

test('restore clears the default when the previous one no longer exists', (t) => {
  const file = makeDb(t, { userDefault: { provider: 'mine', model: 'gpt-x' } });
  const synced = syncToMottyDb(file, selection());
  withDb(t, file, (db) => {
    db.prepare('DELETE FROM models WHERE provider_id = ?').run('mine');
    db.prepare('DELETE FROM providers WHERE id = ?').run('mine');
  });
  assert.equal(restoreMottyDb(file, synced.state).ok, true);
  const summary = inspectMottyDb(file);
  assert.equal(summary.defaultProvider, null);
  assert.equal(summary.defaultModel, null);
});

test('unsupported schemas and non-loopback gateways are refused without writes', (t) => {
  const old = makeDb(t, { schema: 9 });
  const refused = syncToMottyDb(old, selection());
  assert.equal(refused.ok, false);
  assert.match(refused.reason, /user_version is 9/);
  assert.equal(restoreMottyDb(old, { previousDefault: null }).ok, false);

  const file = makeDb(t);
  const before = fs.statSync(file).size;
  const bad = syncToMottyDb(file, { ...selection(), gatewayUrl: 'http://example.com/v1' });
  assert.equal(bad.ok, false);
  assert.match(bad.reason, /localhost|loopback|127\.0\.0\.1/i);
  assert.equal(fs.statSync(file).size, before);
});
