import { openDatabase, withImmediateTx } from './sqlite.mjs';

export const MAGPIE_PROVIDER_ID = 'magpie-agent';
export const MAGPIE_PROVIDER_NAME = 'Magpie';
export const MOTTY_SCHEMA_VERSION = 10;

const KEY_DEFAULT_PROVIDER = 'default_model.provider';
const KEY_DEFAULT_MODEL = 'default_model.name';
const KEY_PREVIOUS_DEFAULT = 'magpie.previousDefault';
const REQUIRED_TABLES = ['providers', 'models', 'settings'];

const PROVIDER_COLUMNS = [
  'name', 'kind', 'base_url', 'models_url', 'proxy_url', 'api_key',
  'has_key', 'has_proxy_password', 'enabled', 'cli_path', 'auth_style', 'api_format',
];

function plainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function cleanEfforts(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const efforts = [];
  for (const effort of raw) {
    if (typeof effort !== 'string') continue;
    const value = effort.trim();
    if (!value || value.includes(',') || seen.has(value)) continue;
    seen.add(value);
    efforts.push(value);
  }
  return efforts;
}

function cleanGatewayUrl(raw) {
  const url = typeof raw === 'string' ? raw.trim() : '';
  if (!url) throw new Error('The selection has no gateway URL. Select a model for Motty in Magpie first.');
  const match = /^(https?):\/\/([^/?#]+)(\/[^?#]*)?$/i.exec(url);
  if (!match) throw new Error('The selection gateway URL must be a plain HTTP(S) URL');
  const authority = match[2];
  if (authority.includes('@') || authority.includes('%')) {
    throw new Error('The selection gateway URL must not carry credentials');
  }
  const host = /^(localhost|127\.0\.0\.1|\[::1\])(?::([0-9]{1,5}))?$/i.exec(authority);
  if (!host || (host[2] && (+host[2] < 1 || +host[2] > 65535))) {
    throw new Error('The selection gateway URL must use localhost, 127.0.0.1, or [::1]');
  }
  return url;
}

/**
 * Parse Magpie's selection bridge file. Magpie writes `gateway` either as a
 * nested object or as flat `gateway.url` keys; accept both. Returns null when
 * nothing is selected (disconnected) so the caller can restore the old state.
 */
export function parseSelection(raw) {
  if (!plainObject(raw)) return null;
  const gateway = plainObject(raw.gateway) ? raw.gateway : {};
  const url = String(gateway.url ?? raw['gateway.url'] ?? '').trim();
  const active = typeof raw.model === 'string' ? raw.model.trim() : '';
  const models = [];
  const seen = new Set();
  for (const entry of Array.isArray(raw.models) ? raw.models : []) {
    if (!plainObject(entry) || typeof entry.name !== 'string') continue;
    const name = entry.name.trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    const item = { name };
    const label = typeof entry.label === 'string' ? entry.label.trim() : '';
    if (label && label !== name) item.label = label;
    const efforts = cleanEfforts(entry.efforts);
    if (efforts.length) item.efforts = efforts;
    models.push(item);
  }
  if (!url || (!active && models.length === 0)) return null;
  const model = active || models[0].name;
  if (!seen.has(model)) models.unshift({ name: model });
  return { gatewayUrl: url, model, models };
}

function readUserVersion(db) {
  const row = db.prepare('PRAGMA user_version').get();
  return Number(row?.user_version ?? 0);
}

function hasUpstreamTables(db) {
  const rows = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('providers', 'models', 'settings')")
    .all();
  return rows.length === REQUIRED_TABLES.length;
}

function schemaRefusal(schema) {
  return new Error(
    `Motty ai.db schema user_version is ${schema}; this plugin supports ${MOTTY_SCHEMA_VERSION} ` +
      '(Motty 0.4.69). Update Motty or the plugin instead of editing the database.',
  );
}

function getSetting(db, key) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? String(row.value) : null;
}

function setSetting(db, key, value) {
  db.prepare('INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(
    key,
    value,
  );
}

function getDefault(db) {
  return { provider: getSetting(db, KEY_DEFAULT_PROVIDER), model: getSetting(db, KEY_DEFAULT_MODEL) };
}

function previousDefaultRecord(value) {
  if (!plainObject(value) || typeof value.provider !== 'string') return null;
  const provider = value.provider.trim();
  if (!provider) return null;
  const model = typeof value.model === 'string' ? value.model.trim() : '';
  return { provider, model: model || null };
}

// The captured default lives next to the rows it describes, so losing or
// failing to write the private state file can never erase the user's choice.
function storedPreviousDefault(db) {
  const raw = getSetting(db, KEY_PREVIOUS_DEFAULT);
  if (!raw) return null;
  try {
    return previousDefaultRecord(JSON.parse(raw));
  } catch {
    return null;
  }
}

function savePreviousDefault(db, value, current = storedPreviousDefault(db)) {
  if (!value) {
    if (current) db.prepare('DELETE FROM settings WHERE key = ?').run(KEY_PREVIOUS_DEFAULT);
    return;
  }
  if (!current || current.provider !== value.provider || current.model !== value.model) {
    setSetting(db, KEY_PREVIOUS_DEFAULT, JSON.stringify(value));
  }
}

function desiredProvider(selection) {
  return {
    name: MAGPIE_PROVIDER_NAME,
    kind: 'openai',
    base_url: selection.gatewayUrl,
    models_url: '',
    proxy_url: '',
    api_key: '',
    has_key: 0,
    has_proxy_password: 0,
    enabled: 1,
    cli_path: '',
    auth_style: '',
    api_format: '',
  };
}

function desiredModels(models) {
  return models.map((model) => ({
    name: model.name,
    enabled: 1,
    reasoning_enabled: model.efforts?.length ? 1 : 0,
    reasoning_levels: model.efforts?.length ? model.efforts.join(',') : '',
    reasoning_default: '',
    display_name: model.label ?? '',
    discovered: 0,
  }));
}

function modelRowKey(row) {
  return JSON.stringify([
    row.name, row.enabled, row.reasoning_enabled, row.reasoning_levels,
    row.reasoning_default, row.display_name, row.discovered,
  ]);
}

function modelsMatch(current, desired) {
  if (current.length !== desired.length) return false;
  const before = current.map(modelRowKey).sort();
  const after = desired.map(modelRowKey).sort();
  return before.every((key, index) => key === after[index]);
}

/**
 * Apply Magpie's selection to Motty's ai.db: one provider row owned by this
 * plugin, its enabled models, and the default model pointing at it.
 * The caller must ensure Motty is fully stopped before calling this.
 * Returns { ok, changed, modelCount, state, reason? }.
 */
export function syncToMottyDb(dbPath, selection, prevState = null) {
  let db;
  try {
    db = openDatabase(dbPath);
  } catch (error) {
    return { ok: false, reason: `Cannot open Motty ai.db: ${error.message}` };
  }
  try {
    const schema = readUserVersion(db);
    if (schema !== MOTTY_SCHEMA_VERSION) return { ok: false, reason: schemaRefusal(schema).message };
    if (!hasUpstreamTables(db)) return { ok: false, reason: 'Motty ai.db is missing its AI tables (providers/models/settings)' };
    cleanGatewayUrl(selection.gatewayUrl);

    return withImmediateTx(db, () => {
      const beforeDefault = getDefault(db);
      const desired = desiredProvider(selection);
      let changed = false;

      const existing = db
        .prepare(`SELECT ${PROVIDER_COLUMNS.join(', ')} FROM providers WHERE id = ?`)
        .get(MAGPIE_PROVIDER_ID);
      const providerMatches = existing && PROVIDER_COLUMNS.every((column) => existing[column] === desired[column]);
      if (!providerMatches) {
        db.prepare(
          `INSERT INTO providers(id, name, kind, base_url, api_key, enabled, has_key, cli_path, auth_style, api_format, models_url, proxy_url, has_proxy_password)
           VALUES(?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             name = excluded.name, kind = excluded.kind, base_url = excluded.base_url, api_key = '',
             enabled = excluded.enabled, has_key = excluded.has_key, cli_path = excluded.cli_path,
             auth_style = excluded.auth_style, api_format = excluded.api_format,
             models_url = excluded.models_url, proxy_url = excluded.proxy_url,
             has_proxy_password = excluded.has_proxy_password`,
        ).run(
          MAGPIE_PROVIDER_ID, desired.name, desired.kind, desired.base_url, desired.enabled,
          desired.has_key, desired.cli_path, desired.auth_style, desired.api_format,
          desired.models_url, desired.proxy_url, desired.has_proxy_password,
        );
        changed = true;
      }

      const currentModels = db
        .prepare(
          'SELECT name, enabled, reasoning_enabled, reasoning_levels, reasoning_default, display_name, discovered FROM models WHERE provider_id = ?',
        )
        .all(MAGPIE_PROVIDER_ID);
      const models = desiredModels(selection.models);
      if (!modelsMatch(currentModels, models)) {
        db.prepare('DELETE FROM models WHERE provider_id = ?').run(MAGPIE_PROVIDER_ID);
        const insert = db.prepare(
          'INSERT INTO models(provider_id, name, enabled, reasoning_enabled, reasoning_levels, reasoning_default, display_name, discovered) VALUES(?, ?, ?, ?, ?, ?, ?, ?)',
        );
        for (const model of models) {
          insert.run(
            MAGPIE_PROVIDER_ID, model.name, model.enabled, model.reasoning_enabled,
            model.reasoning_levels, model.reasoning_default, model.display_name, model.discovered,
          );
        }
        changed = true;
      }

      if (beforeDefault.provider !== MAGPIE_PROVIDER_ID || beforeDefault.model !== selection.model) {
        setSetting(db, KEY_DEFAULT_PROVIDER, MAGPIE_PROVIDER_ID);
        setSetting(db, KEY_DEFAULT_MODEL, selection.model);
        changed = true;
      }

      const storedPrevious = storedPreviousDefault(db);
      const previousDefault =
        storedPrevious ??
        previousDefaultRecord(prevState?.active ? prevState.previousDefault : null) ??
        (beforeDefault.provider && beforeDefault.provider !== MAGPIE_PROVIDER_ID
          ? previousDefaultRecord(beforeDefault)
          : null);
      savePreviousDefault(db, previousDefault, storedPrevious);

      return {
        ok: true,
        changed,
        modelCount: models.length,
        state: {
          version: 1,
          active: true,
          provider: MAGPIE_PROVIDER_ID,
          gatewayUrl: selection.gatewayUrl,
          previousDefault,
        },
      };
    });
  } catch (error) {
    return { ok: false, reason: error.message };
  } finally {
    db.close();
  }
}

/**
 * Remove the plugin-owned provider (models cascade) and restore the default
 * model captured on first takeover, but only while the default still points
 * at the plugin provider. The caller must ensure Motty is fully stopped.
 * Returns { ok, changed, reason? }.
 */
export function restoreMottyDb(dbPath, state) {
  let db;
  try {
    db = openDatabase(dbPath);
  } catch (error) {
    return { ok: false, reason: `Cannot open Motty ai.db: ${error.message}` };
  }
  try {
    const schema = readUserVersion(db);
    if (schema !== MOTTY_SCHEMA_VERSION) return { ok: false, reason: schemaRefusal(schema).message };
    if (!hasUpstreamTables(db)) return { ok: false, reason: 'Motty ai.db is missing its AI tables (providers/models/settings)' };

    return withImmediateTx(db, () => {
      const current = getDefault(db);
      const hadProvider = Boolean(db.prepare('SELECT 1 FROM providers WHERE id = ?').get(MAGPIE_PROVIDER_ID));
      const removedModels = db.prepare('DELETE FROM models WHERE provider_id = ?').run(MAGPIE_PROVIDER_ID).changes;
      db.prepare('DELETE FROM providers WHERE id = ?').run(MAGPIE_PROVIDER_ID);
      let changed = hadProvider || Number(removedModels) > 0;

      if (current.provider === MAGPIE_PROVIDER_ID) {
        const previous = storedPreviousDefault(db) ?? previousDefaultRecord(state?.previousDefault);
        const providerStillExists =
          previous?.provider && db.prepare('SELECT 1 FROM providers WHERE id = ?').get(previous.provider);
        const modelStillExists =
          !previous?.model ||
          (providerStillExists && db.prepare('SELECT 1 FROM models WHERE provider_id = ? AND name = ?').get(previous.provider, previous.model));
        if (providerStillExists && modelStillExists) {
          setSetting(db, KEY_DEFAULT_PROVIDER, previous.provider);
          if (previous.model) setSetting(db, KEY_DEFAULT_MODEL, previous.model);
          else db.prepare('DELETE FROM settings WHERE key = ?').run(KEY_DEFAULT_MODEL);
        } else {
          db.prepare('DELETE FROM settings WHERE key IN (?, ?)').run(KEY_DEFAULT_PROVIDER, KEY_DEFAULT_MODEL);
        }
        changed = true;
      }

      db.prepare('DELETE FROM settings WHERE key = ?').run(KEY_PREVIOUS_DEFAULT);
      return { ok: true, changed };
    });
  } catch (error) {
    return { ok: false, reason: error.message };
  } finally {
    db.close();
  }
}

/** True while the plugin-owned provider or default is still present. */
export function mottyTakeoverInstalled(dbPath) {
  let db;
  try {
    db = openDatabase(dbPath, { readonly: true });
  } catch {
    return false;
  }
  try {
    if (db.prepare('SELECT 1 FROM providers WHERE id = ?').get(MAGPIE_PROVIDER_ID)) return true;
    return getDefault(db).provider === MAGPIE_PROVIDER_ID;
  } catch {
    return false;
  } finally {
    db.close();
  }
}

/** Read-only summary for tools/doctor.mjs; tolerates older schemas. */
export function inspectMottyDb(dbPath, configDbPath) {
  const db = openDatabase(dbPath, { readonly: true });
  try {
    const schemaVersion = readUserVersion(db);
    let providerInstalled = false;
    let modelCount = 0;
    let defaultProvider = null;
    let defaultModel = null;
    try {
      providerInstalled = Boolean(db.prepare('SELECT 1 FROM providers WHERE id = ?').get(MAGPIE_PROVIDER_ID));
    } catch {
      /* Older schemas may lack the later columns this plugin relies on. */
    }
    try {
      modelCount = Number(db.prepare('SELECT COUNT(*) AS count FROM models WHERE provider_id = ?').get(MAGPIE_PROVIDER_ID)?.count ?? 0);
    } catch {
      /* Ignore and report zero. */
    }
    try {
      const defaults = getDefault(db);
      defaultProvider = defaults.provider;
      defaultModel = defaults.model;
    } catch {
      /* Ignore and report none. */
    }

    let configSchemaVersion;
    if (configDbPath) {
      try {
        const configDb = openDatabase(configDbPath, { readonly: true });
        try {
          configSchemaVersion = readUserVersion(configDb);
        } finally {
          configDb.close();
        }
      } catch {
        configSchemaVersion = undefined;
      }
    }

    return { schemaVersion, configSchemaVersion, providerInstalled, modelCount, defaultProvider, defaultModel };
  } finally {
    db.close();
  }
}
