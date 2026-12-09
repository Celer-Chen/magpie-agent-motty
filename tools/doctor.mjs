import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { paths } from '../lib/paths.mjs';
import { assertMottyStopped } from '../lib/process.mjs';
import { inspectMottyDb } from '../lib/motty-store.mjs';

async function doctor(env = process.env, platform = process.platform) {
  const locations = paths(env, platform);
  console.log(`Motty data directory: ${locations.dataDir ?? 'NOT FOUND'}`);
  console.log(`Motty ai.db: ${locations.db ?? 'NOT FOUND'}`);
  let linkStatus = 'missing';
  try {
    const link = fs.lstatSync(locations.homeLink);
    if (link.isSymbolicLink()) {
      const raw = fs.readlinkSync(locations.homeLink);
      const target = path.resolve(path.dirname(locations.homeLink), raw);
      linkStatus = `symlink -> ${target}${target === locations.dataDir ? ' (correct)' : ' (target differs)'}`;
    } else linkStatus = 'NOT A SYMLINK (left untouched)';
  } catch (error) {
    if (error.code !== 'ENOENT') linkStatus = `error: ${error.message}`;
  }
  console.log(`Motty home link: ${linkStatus}`);

  let selectionCount = 0;
  let selectionStatus = 'missing';
  try {
    const selection = JSON.parse(fs.readFileSync(locations.selection, 'utf8'));
    selectionCount = Array.isArray(selection.models) ? selection.models.length : 0;
    selectionStatus = `present (${selectionCount} models)`;
  } catch (error) {
    if (error.code !== 'ENOENT') selectionStatus = `invalid/unreadable (${error.message})`;
  }
  console.log(`Selection: ${selectionStatus}`);

  let processStatus = 'stopped';
  try { assertMottyStopped(platform); }
  catch (error) { processStatus = error.message; }
  console.log(`Motty process: ${processStatus}`);

  if (!locations.db) {
    console.error('Database check failed: no existing Motty ai.db was detected.');
    return 1;
  }
  let summary;
  try { summary = await inspectMottyDb(locations.db, locations.configDb); }
  catch (error) {
    console.error(`Database check failed: ${error.message}`);
    return 1;
  }
  console.log(`AI schema user_version: ${summary.schemaVersion}`);
  if (summary.configSchemaVersion !== undefined) console.log(`Config schema user_version: ${summary.configSchemaVersion}`);
  console.log(`Magpie provider installed: ${summary.providerInstalled ? 'yes' : 'no'}`);
  console.log(`Magpie model count: ${summary.modelCount}`);
  console.log(`Default provider: ${summary.defaultProvider ?? '(none)'}`);
  console.log(`Default model: ${summary.defaultModel ?? '(none)'}`);
  if (summary.schemaVersion !== 10) {
    console.error('Database schema is incompatible; expected Motty schema 10.');
    return 1;
  }
  return 0;
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (invokedPath && fileURLToPath(import.meta.url) === invokedPath) {
  doctor().then((code) => { process.exitCode = code; }).catch((error) => {
    console.error(`Doctor failed: ${error.message}`);
    process.exitCode = 1;
  });
}

export { doctor };
