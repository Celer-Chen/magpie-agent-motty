import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { paths } from '../lib/paths.mjs';
import { assertMottyStopped } from '../lib/process.mjs';
import { MOTTY_SCHEMA_VERSION, inspectMottyDb } from '../lib/motty-store.mjs';

async function doctor(env = process.env, platform = process.platform) {
  const problems = [];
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
      if (target !== locations.dataDir) problems.push(`home link targets ${target}, expected ${locations.dataDir ?? '(none)'}`);
    } else {
      linkStatus = 'NOT A SYMLINK (left untouched)';
      problems.push(`${locations.homeLink} exists but is not a symlink`);
    }
  } catch (error) {
    if (error.code !== 'ENOENT') {
      linkStatus = `error: ${error.message}`;
      problems.push(`cannot inspect ${locations.homeLink}: ${error.message}`);
    }
  }
  console.log(`Motty home link: ${linkStatus}`);

  let selectionStatus = 'missing';
  try {
    const selection = JSON.parse(fs.readFileSync(locations.selection, 'utf8'));
    const count = Array.isArray(selection.models) ? selection.models.length : 0;
    selectionStatus = `present (${count} models)`;
  } catch (error) {
    if (error.code !== 'ENOENT') {
      selectionStatus = `invalid/unreadable (${error.message})`;
      problems.push(`selection file ${locations.selection} is invalid/unreadable: ${error.message}`);
    }
  }
  console.log(`Selection: ${selectionStatus}`);

  let processStatus = 'stopped';
  try { await assertMottyStopped(platform); }
  catch (error) {
    processStatus = error.message;
    problems.push(error.message);
  }
  console.log(`Motty process: ${processStatus}`);

  const failures = [...problems];
  if (!locations.db) {
    failures.unshift('Database check failed: no existing Motty ai.db was detected.');
  } else {
    let summary;
    try { summary = await inspectMottyDb(locations.db, locations.configDb); }
    catch (error) {
      failures.unshift(`Database check failed: ${error.message}`);
    }
    if (summary) {
      console.log(`AI schema user_version: ${summary.schemaVersion}`);
      if (summary.configSchemaVersion !== undefined) console.log(`Config schema user_version: ${summary.configSchemaVersion}`);
      console.log(`Magpie provider installed: ${summary.providerInstalled ? 'yes' : 'no'}`);
      console.log(`Magpie model count: ${summary.modelCount}`);
      console.log(`Default provider: ${summary.defaultProvider ?? '(none)'}`);
      console.log(`Default model: ${summary.defaultModel ?? '(none)'}`);
      if (summary.schemaVersion !== MOTTY_SCHEMA_VERSION) {
        failures.push(`Database schema is incompatible; expected Motty schema ${MOTTY_SCHEMA_VERSION}.`);
      }
    }
  }
  if (failures.length) {
    for (const failure of failures) console.error(`Problem: ${failure}`);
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
