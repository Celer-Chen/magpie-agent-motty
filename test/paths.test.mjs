import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { homeDir, paths, defaultMottyDataDir, resolveMottyDataDir, syncHomeLink } from '../lib/paths.mjs';

function temporary(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'motty-paths-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('platform defaults follow Motty user config directories', () => {
  assert.equal(defaultMottyDataDir({ HOME: '/home/u', XDG_CONFIG_HOME: '/config' }, 'linux'), path.join('/config', 'motty'));
  assert.equal(defaultMottyDataDir({ HOME: '/home/u', XDG_DATA_HOME: '/data' }, 'linux'), path.join('/home/u', '.config', 'motty'));
  assert.equal(defaultMottyDataDir({ HOME: '/home/u' }, 'darwin'), path.join('/home/u', 'Library', 'Application Support', 'motty'));
  assert.equal(defaultMottyDataDir({ APPDATA: 'C:\\Users\\u\\AppData\\Roaming' }, 'win32'), path.join('C:\\Users\\u\\AppData\\Roaming', 'motty'));
});

test('Windows home ignores POSIX-style HOME values from Git-Bash environments', (t) => {
  const root = temporary(t);
  assert.equal(homeDir({ USERPROFILE: root, HOME: '/c/Users/u' }, 'win32'), root);
  assert.equal(homeDir({ HOME: 'C:/Users/u' }, 'win32'), 'C:/Users/u');
  assert.equal(homeDir({ USERPROFILE: '\\\\server\\share' }, 'win32'), '\\\\server\\share');
  assert.equal(homeDir({ HOME: '/c/Users/u' }, 'win32'), os.homedir());
  assert.equal(homeDir({ HOME: '/home/u', USERPROFILE: 'C:\\Users\\u' }, 'linux'), '/home/u');
  const resolved = paths({ USERPROFILE: root, HOME: '/c/Users/u', APPDATA: path.join(root, 'AppData') }, 'win32');
  assert.equal(resolved.root, path.join(root, '.config', 'magpie'));
});

test('explicit missing data directory is authoritative and never falls back', (t) => {
  const root = temporary(t);
  const standard = path.join(root, 'standard');
  fs.mkdirSync(standard);
  fs.writeFileSync(path.join(standard, 'ai.db'), '');
  const env = { HOME: root, APPDATA: root, MOTTY_DATA_DIR: path.join(root, 'absent') };
  assert.equal(resolveMottyDataDir(env, 'linux'), null);
  assert.equal(resolveMottyDataDir({ ...env, MOTTY_DATA_DIR: standard }, 'linux'), standard);
  assert.equal(paths({ ...env, MOTTY_DATA_DIR: standard }, 'linux').db, path.join(standard, 'ai.db'));
});

test('portable Windows lookup requires an existing ai.db beside executable', (t) => {
  const root = temporary(t);
  const executable = path.join(root, 'portable', 'motty.exe');
  const data = path.join(root, 'portable', 'motty-data');
  fs.mkdirSync(data, { recursive: true });
  fs.writeFileSync(executable, '');
  const env = { HOME: root, MOTTY_EXECUTABLE: executable };
  assert.equal(resolveMottyDataDir(env, 'win32'), null);
  fs.writeFileSync(path.join(data, 'ai.db'), '');
  assert.equal(resolveMottyDataDir(env, 'win32'), data);
});

test('home link refuses real folders and replaces only an old link', (t) => {
  const root = temporary(t);
  const home = path.join(root, 'home');
  const data = path.join(root, 'motty-data');
  fs.mkdirSync(home);
  fs.mkdirSync(data);
  fs.writeFileSync(path.join(data, 'ai.db'), '');
  const env = { HOME: home, MOTTY_DATA_DIR: data };
  const link = path.join(home, '.config', 'magpie', 'motty-home');
  fs.mkdirSync(link, { recursive: true });
  fs.writeFileSync(path.join(link, 'keep'), 'safe');
  assert.equal(syncHomeLink(env, 'linux').ok, false);
  assert.equal(fs.readFileSync(path.join(link, 'keep'), 'utf8'), 'safe');
  fs.rmSync(link, { recursive: true });
  const stale = path.join(root, 'stale');
  fs.mkdirSync(stale);
  fs.writeFileSync(path.join(stale, 'keep'), 'safe');
  fs.symlinkSync(stale, link, process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(syncHomeLink(env, process.platform).ok, true);
  assert.equal(fs.readFileSync(path.join(stale, 'keep'), 'utf8'), 'safe');
  assert.equal(fs.realpathSync(link), fs.realpathSync(data));
  assert.equal(syncHomeLink(env, process.platform).ok, true);
});
