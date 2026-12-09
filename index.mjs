import { runSyncOnce } from './lib/sync.mjs';

const STARTED = Symbol.for('magpie.agent.motty.started.v1');
const POLL_MS = 2000;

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
  let lastMessage = '';
  const say = (level, message) => {
    if (message === lastMessage) return;
    lastMessage = message;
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

