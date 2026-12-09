import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
function windowsHomeDir(env) {
  for (const candidate of [env.USERPROFILE, env.HOME]) {
    if (typeof candidate !== 'string') continue;
    const value = candidate.trim();
    if (/^[A-Za-z]:[\\/]/.test(value) || /^\\\\[^\\]/.test(value)) return value;
  }
  return os.homedir();
}

function homeDir(env = process.env, platform = process.platform) {
  // A Git-Bash-style HOME ("/c/Users/...") would resolve under the current
  // drive on Windows, so only trust native-looking Windows paths there.
  if (platform === 'win32') return windowsHomeDir(env);
  return env.HOME || os.homedir();
}

function defaultMottyDataDir(env = process.env, platform = process.platform) {
  if (platform === 'win32') {
    const appData = env.APPDATA || path.join(homeDir(env, platform), 'AppData', 'Roaming');
    return path.join(appData, 'motty');
  }
  if (platform === 'darwin') return path.join(homeDir(env, platform), 'Library', 'Application Support', 'motty');
  const configHome = env.XDG_CONFIG_HOME || path.join(homeDir(env, platform), '.config');
  return path.join(configHome, 'motty');
}
function readJson(file) {
  try { return { ok: true, value: JSON.parse(fs.readFileSync(file, 'utf8')) }; }
  catch (error) { return { ok: false, missing: error.code === 'ENOENT', error: error.message }; }
}

function writeJsonAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.tmp-${process.pid}-${Math.random().toString(16).slice(2)}`;
  try {
    fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(temp, file);
    try { fs.chmodSync(file, 0o600); } catch { /* Windows may not expose POSIX modes. */ }
  } catch (error) {
    fs.rmSync(temp, { force: true });
    throw error;
  }
}

function existingAiDb(dir) {
  if (!dir) return false;
  try {
    return fs.statSync(path.join(dir, 'ai.db')).isFile();
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return false;
    throw new Error(`Cannot inspect Motty data directory ${dir}: ${error.message}`, { cause: error });
  }
}

function executableFromPath(env) {
  const pathValue = env.PATH || env.Path || '';
  const extensions = (env.PATHEXT || '.EXE;.CMD;.BAT;.COM').split(';');
  for (const dir of pathValue.split(path.delimiter).filter(Boolean)) {
    for (const name of ['motty.exe', 'motty']) {
      const candidates = [name, ...(path.extname(name) ? [] : extensions.map((ext) => `${name}${ext.toLowerCase()}`))];
      for (const candidate of candidates) {
        const file = path.join(dir.replace(/^"|"$/g, ''), candidate);
        try { if (fs.statSync(file).isFile()) return file; }
        catch (error) { if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error; }
      }
    }
  }
  return null;
}

function canonicalExisting(file) {
  try { return fs.realpathSync.native(file); }
  catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return path.resolve(file);
    throw error;
  }
}

function portableCandidates(env) {
  const explicitExe = env.MOTTY_EXECUTABLE;
  const executable = explicitExe ? path.resolve(explicitExe) : executableFromPath(env);
  const candidates = [];
  if (executable) {
    const original = path.resolve(executable).replaceAll('\\', '/');
    const actual = canonicalExisting(executable);
    candidates.push(path.join(path.dirname(actual), 'motty-data'));
    candidates.push(path.join(path.dirname(executable), 'motty-data'));
    // Scoop's shim targets apps/motty/current, whose portable data lives there.
    const shim = /^(.*)\/scoop\/shims\/motty(?:\.exe)?$/i.exec(original);
    if (shim) candidates.push(path.join(shim[1], 'scoop', 'apps', 'motty', 'current', 'motty-data'));
    const normalized = actual.replaceAll('\\', '/');
    const scoop = /^(.*\/scoop)\/apps\/motty\/[^/]+\/[^/]+$/i.exec(normalized);
    if (scoop) {
      candidates.push(path.join(scoop[1], 'persist', 'motty', 'motty-data'));
      candidates.push(path.join(scoop[1], 'apps', 'motty', 'current', 'motty-data'));
    }
  }
  return [...new Set(candidates)];
}

function resolveMottyDataDir(env = process.env, platform = process.platform) {
  if (Object.hasOwn(env, 'MOTTY_DATA_DIR')) {
    const override = env.MOTTY_DATA_DIR;
    if (typeof override !== 'string' || !override.trim()) return null;
    const dir = path.resolve(override);
    return existingAiDb(dir) ? dir : null;
  }
  if (platform === 'win32') {
    for (const candidate of portableCandidates(env)) if (existingAiDb(candidate)) return candidate;
  }
  const standard = defaultMottyDataDir(env, platform);
  return existingAiDb(standard) ? standard : null;
}

function paths(env = process.env, platform = process.platform) {
  const root = path.join(homeDir(env, platform), '.config', 'magpie');
  const dataDir = resolveMottyDataDir(env, platform);
  return {
    root,
    dataDir,
    db: dataDir ? path.join(dataDir, 'ai.db') : null,
    configDb: dataDir ? path.join(dataDir, 'config.db') : null,
    homeLink: path.join(root, 'motty-home'),
    selection: path.join(root, 'motty-agent.json'),
    state: path.join(root, '.magpie-motty-state.json'),
  };
}

function syncHomeLink(env = process.env, platform = process.platform) {
  const resolved = paths(env, platform);
  const link = resolved.homeLink;
  if (!resolved.dataDir) {
    try {
      if (fs.lstatSync(link).isSymbolicLink()) fs.unlinkSync(link);
    } catch (error) {
      if (error.code !== 'ENOENT') return { ok: false, reason: `Cannot clean old Motty link ${link}: ${error.message}` };
    }
    return { ok: false, reason: 'Motty data directory with an existing ai.db was not found' };
  }
  try { fs.mkdirSync(resolved.root, { recursive: true }); }
  catch (error) { return { ok: false, reason: `Cannot create link parent directory ${resolved.root}: ${error.message}` }; }
  const target = path.resolve(resolved.dataDir);
  let stat;
  try { stat = fs.lstatSync(link); }
  catch (error) {
    if (error.code !== 'ENOENT') return { ok: false, reason: `Cannot inspect link path ${link}: ${error.message}` };
  }
  if (stat) {
    if (!stat.isSymbolicLink()) return { ok: false, reason: `Refusing to replace existing non-link path ${link}` };
    let current;
    try { current = fs.readlinkSync(link); }
    catch (error) { return { ok: false, reason: `Cannot read link ${link}: ${error.message}` }; }
    const currentTarget = path.resolve(path.dirname(link), current);
    let sameTarget = currentTarget === target;
    if (!sameTarget) {
      try { sameTarget = fs.realpathSync(currentTarget) === fs.realpathSync(target); }
      catch (error) {
        if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') return { ok: false, reason: `Cannot verify Motty link target: ${error.message}` };
      }
    }
    if (sameTarget) return { ok: true, target };
    try { fs.unlinkSync(link); }
    catch (error) { return { ok: false, reason: `Cannot remove old link ${link}: ${error.message}` }; }
  }
  try {
    fs.symlinkSync(target, link, platform === 'win32' ? 'junction' : 'dir');
    return { ok: true, created: true, target };
  } catch (error) {
    return { ok: false, reason: `Cannot create Motty data link ${link}: ${error.message}` };
  }
}

export { homeDir, defaultMottyDataDir, resolveMottyDataDir, paths, syncHomeLink, readJson, writeJsonAtomic };
export default paths;
