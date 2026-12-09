import { runSyncOnce } from './lib/sync.mjs';

const STARTED = Symbol.for('magpie.agent.motty.started.v1');
const POLL_MS = 2000;
const SAY_DEDUPE_MS = 5 * 60 * 1000;

function start(input) {
  if (globalThis[STARTED]) return;
  globalThis[STARTED] = true;

  const log = (level, message) => {
    try {
      input?.client?.app?.log?.({ body: { service: 'motty', level, message } })?.catch?.(() => {});
    } catch {
      // Plugin-host logging must not stop background synchronization.
    }
  };
  // Dedupe only for a limited window so a recurring condition (e.g. Motty
  // reopened later) is reported again instead of being swallowed forever.
  let lastKey = '';
  let lastKeyAt = 0;
  const say = (level, message) => {
    const key = `${level}\0${message}`;
    const now = Date.now();
    if (key === lastKey && now - lastKeyAt < SAY_DEDUPE_MS) return;
    lastKey = key;
    lastKeyAt = now;
    log(level, message);
  };

  let busy = false;
  const tick = () => {
    if (busy) return;
    busy = true;
    runSyncOnce()
      .then((result) => {
        if (!result.ok) {
          if (result.stage !== 'detect' || result.home?.reason) say('warn', `motty: ${result.reason ?? result.home.reason}`);
          return;
        }
        if (result.reason) say('warn', `motty: ${result.reason}`);
        if (result.stage === 'sync' && result.changed) {
          say('info', `motty: connected ${result.modelCount} model(s); restart Motty to load them`);
        } else if (result.stage === 'restore' && result.changed) {
          say('info', 'motty: Magpie provider removed and the previous default model restored');
        }
      })
      .catch((error) => say('error', `motty: ${error?.message ?? error}`))
      .finally(() => { busy = false; });
  };

  tick();
  setInterval(tick, POLL_MS).unref?.();
}

async function runPlugin(input) {
  start(input);
  return {};
}

export default { id: 'motty-agent', server: runPlugin };

