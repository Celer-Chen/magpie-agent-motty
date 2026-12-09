import { execFile } from 'node:child_process';

function run(command, args) {
  return new Promise((resolve) => {
    execFile(command, args, { encoding: 'utf8', windowsHide: true }, (error, stdout) => {
      resolve({
        error,
        stdout: stdout ?? '',
        status: error ? (typeof error.code === 'number' ? error.code : null) : 0,
        signal: error?.signal ?? null,
      });
    });
  });
}

async function assertMottyStopped(platform = process.platform) {
  const windows = platform === 'win32';
  const checks = windows
    ? [
        ['tasklist', ['/FI', 'IMAGENAME eq motty.exe', '/FO', 'CSV', '/NH']],
        ['tasklist', ['/FI', 'IMAGENAME eq motty-dev.exe', '/FO', 'CSV', '/NH']],
      ]
    : [['pgrep', ['-x', 'motty']], ['pgrep', ['-x', 'Motty']], ['pgrep', ['-x', 'motty-dev']]];
  for (const [command, args] of checks) {
    const result = await run(command, args);
    if (result.status === null) {
      const detail = result.signal ? `terminated by ${result.signal}` : (result.error?.message ?? 'unknown error');
      throw new Error(`Cannot determine whether Motty is running (${command} failed: ${detail}). Quit all Motty windows and the tray/background process before syncing.`);
    }
    if (windows) {
      if (result.status !== 0) throw new Error(`Cannot determine whether Motty is running (tasklist exited ${result.status}). Quit all Motty windows and the tray/background process before syncing.`);
      const matches = result.stdout.split(/\r?\n/).some((line) => {
        const image = /^"([^"]+)"/.exec(line)?.[1];
        return image && ['motty.exe', 'motty-dev.exe'].includes(image.toLowerCase());
      });
      if (matches) throw new Error('Motty is running. Quit all Motty windows and the tray/background process before syncing.');
    } else {
      if (result.status === 0) throw new Error('Motty is running. Quit all Motty windows and the tray/background process before syncing.');
      if (result.status !== 1) throw new Error(`Cannot determine whether Motty is running (pgrep exited ${result.status}). Quit all Motty windows and the tray/background process before syncing.`);
    }
  }
  return true;
}

export { assertMottyStopped };
