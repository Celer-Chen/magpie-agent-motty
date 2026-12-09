import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { runSyncOnce } from '../lib/sync.mjs';

function environment(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'motty-sync-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const data = path.join(root, 'motty-data');
  fs.mkdirSync(data, { recursive: true });
  const db = new DatabaseSync(path.join(data, 'ai.db'));
  try {
    db.exec(`CREATE TABLE providers (id TEXT PRIMARY KEY);
      CREATE TABLE models (provider_id TEXT NOT NULL, name TEXT NOT NULL);
      CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      PRAGMA user_version = 10;`);
  } finally {
    db.close();
  }
  return { env: { HOME: root, MOTTY_DATA_DIR: data }, selectionFile: path.join(root, '.config', 'magpie', 'motty-agent.json') };
}

test('a persistently unreadable selection falls back to disconnected idle once', async (t) => {
  const { env, selectionFile } = environment(t);
  fs.mkdirSync(path.dirname(selectionFile), { recursive: true });
  fs.writeFileSync(selectionFile, '{ not json');

  const first = await runSyncOnce(env, process.platform);
  assert.equal(first.ok, false);
  assert.equal(first.stage, 'selection');
  const second = await runSyncOnce(env, process.platform);
  assert.equal(second.ok, false);
  assert.equal(second.stage, 'selection');
  const third = await runSyncOnce(env, process.platform);
  assert.equal(third.ok, true, third.reason);
  assert.equal(third.stage, 'idle');
  assert.equal(third.changed, false);
  assert.match(third.reason, /stayed unreadable/);

  // A readable (disconnected) selection resets the grace counter.
  fs.writeFileSync(selectionFile, '{}');
  const readable = await runSyncOnce(env, process.platform);
  assert.equal(readable.ok, true);
  assert.equal(readable.stage, 'idle');
  assert.equal(readable.reason, undefined);

  fs.writeFileSync(selectionFile, '{ not json');
  const again = await runSyncOnce(env, process.platform);
  assert.equal(again.ok, false);
  assert.equal(again.stage, 'selection');
});
