import fs from 'node:fs';

let NativeDatabase;
let bunSqlite = false;
if (typeof Bun !== 'undefined') {
  ({ Database: NativeDatabase } = await import('bun:sqlite'));
  bunSqlite = true;
} else {
  ({ DatabaseSync: NativeDatabase } = await import('node:sqlite'));
}

function openDatabase(file, { readonly = false } = {}) {
  try {
    if (!fs.statSync(file).isFile()) throw new Error(`Database path is not a regular file: ${file}`);
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') throw new Error(`Database does not exist: ${file}`, { cause: error });
    throw error;
  }
  const db = bunSqlite
    ? new NativeDatabase(file, { readonly })
    : new NativeDatabase(file, { readOnly: readonly });
  db.exec('PRAGMA busy_timeout=5000');
  db.exec('PRAGMA foreign_keys=ON');
  return db;
}

function withImmediateTx(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const value = fn();
    if (value && typeof value.then === 'function') throw new TypeError('Transaction callback must be synchronous');
    db.exec('COMMIT');
    return value;
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* preserve original error */ }
    throw error;
  }
}

export { openDatabase, withImmediateTx };

