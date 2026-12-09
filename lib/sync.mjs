import fs from 'node:fs';
import { paths, readJson, syncHomeLink, writeJsonAtomic } from './paths.mjs';
import { mottyTakeoverInstalled, parseSelection, restoreMottyDb, syncToMottyDb } from './motty-store.mjs';
import { assertMottyStopped } from './process.mjs';

const CORRUPT_SELECTION_TICKS = 3;
const corruptSelectionTicks = new Map();

async function stoppedOrReason(platform) {
  try {
    await assertMottyStopped(platform);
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

  const stateFile = readJson(p.state);
  const prevState = storedState(stateFile.ok ? stateFile.value : null);

  const selectionFile = readJson(p.selection);
  let selection = null;
  let corruptReason = null;
  if (selectionFile.ok) {
    corruptSelectionTicks.delete(p.selection);
    selection = parseSelection(selectionFile.value);
  } else if (selectionFile.missing) {
    corruptSelectionTicks.delete(p.selection);
  } else {
    // Magpie rewrites this file on every change; a single unreadable read is
    // likely a partial write, so only treat it as disconnected once it stays
    // broken across several ticks.
    const ticks = (corruptSelectionTicks.get(p.selection) ?? 0) + 1;
    corruptSelectionTicks.set(p.selection, ticks);
    if (ticks < CORRUPT_SELECTION_TICKS) {
      return { ok: false, stage: 'selection', home, reason: `Unreadable Motty selection file ${p.selection}: ${selectionFile.error}` };
    }
    corruptReason = `Motty selection file stayed unreadable for ${ticks} checks (${selectionFile.error}); treating the selection as disconnected.`;
  }

  if (!selection) {
    if (prevState?.active !== true && !mottyTakeoverInstalled(p.db)) {
      return corruptReason
        ? { ok: true, stage: 'idle', home, changed: false, reason: corruptReason }
        : { ok: true, stage: 'idle', home, changed: false };
    }
    const waitReason = await stoppedOrReason(platform);
    if (waitReason) {
      return { ok: false, stage: 'restore', home, reason: corruptReason ? `${corruptReason} ${waitReason}` : waitReason };
    }
    const restored = restoreMottyDb(p.db, prevState);
    if (restored.ok) fs.rmSync(p.state, { force: true });
    if (corruptReason) {
      return { ...restored, stage: 'restore', home, reason: restored.ok ? corruptReason : `${corruptReason} ${restored.reason}` };
    }
    return { ...restored, stage: 'restore', home };
  }

  const waitReason = await stoppedOrReason(platform);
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
