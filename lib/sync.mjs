import fs from 'node:fs';
import { paths, readJson, syncHomeLink, writeJsonAtomic } from './paths.mjs';
import { mottyTakeoverInstalled, parseSelection, restoreMottyDb, syncToMottyDb } from './motty-store.mjs';
import { assertMottyStopped } from './process.mjs';

function stoppedOrReason(platform) {
  try {
    assertMottyStopped(platform);
    return null;
  } catch (error) {
    return error.message;
  }
}

function storedState(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
}

function stateWithoutStamp(state) {
  const { lastSyncedAt, ...rest } = state ?? {};
  return JSON.stringify(rest);
}

/**
 * One reconciliation pass: maintain the detection link, apply Magpie's
 * selection to Motty's ai.db while Motty is stopped, or restore the previous
 * default once the selection is gone.
 * Returns { ok, stage, home, changed?, modelCount?, reason? }.
 */
export async function runSyncOnce(env = process.env, platform = process.platform) {
  const home = syncHomeLink(env, platform);
  const p = paths(env, platform);
  if (!p.db) {
    return { ok: false, stage: 'detect', home, reason: home.reason || 'Motty ai.db was not found' };
  }

  const selectionFile = readJson(p.selection);
  if (!selectionFile.ok && !selectionFile.missing) {
    return { ok: false, stage: 'selection', home, reason: `Unreadable Motty selection file ${p.selection}: ${selectionFile.error}` };
  }
  const selection = selectionFile.ok ? parseSelection(selectionFile.value) : null;

  const stateFile = readJson(p.state);
  const prevState = storedState(stateFile.ok ? stateFile.value : null);

  if (!selection) {
    if (prevState?.active !== true && !mottyTakeoverInstalled(p.db)) {
      return { ok: true, stage: 'idle', home, changed: false };
    }
    const waitReason = stoppedOrReason(platform);
    if (waitReason) return { ok: false, stage: 'restore', home, reason: waitReason };
    const restored = restoreMottyDb(p.db, prevState);
    if (restored.ok) fs.rmSync(p.state, { force: true });
    return { ...restored, stage: 'restore', home };
  }

  const waitReason = stoppedOrReason(platform);
  if (waitReason) return { ok: false, stage: 'sync', home, reason: waitReason };
  const synced = syncToMottyDb(p.db, selection, prevState);
  if (synced.ok && synced.state) {
    const nextState = { ...synced.state, lastSyncedAt: new Date().toISOString() };
    if (!prevState || synced.changed || stateWithoutStamp(prevState) !== stateWithoutStamp(nextState)) {
      writeJsonAtomic(p.state, nextState);
    }
  }
  return { ...synced, stage: 'sync', home };
}
