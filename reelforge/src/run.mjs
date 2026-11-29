import { spawn } from 'node:child_process';
import { QUIET_ENV } from './config.mjs';

// Streams stdout/stderr lines to onLine; resolves with the exit code. No shell, so args are never re-parsed.
export function runStreaming(cmd, args, { cwd, env, onLine = () => {}, signal } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd,
      // Inside Electron, process.execPath is electron.exe; this flag makes it run the script as plain Node.
      env: { ...process.env, ...QUIET_ENV, ...(process.versions.electron && cmd === process.execPath ? { ELECTRON_RUN_AS_NODE: '1' } : {}), ...env },
      windowsHide: true,
      signal,
    });
    const pipe = (stream) => {
      let buf = '';
      stream.on('data', (d) => {
        buf += d.toString();
        const lines = buf.split(/\r?\n|\r/);
        buf = lines.pop();
        for (const l of lines) if (l.trim()) onLine(l);
      });
      stream.on('end', () => buf.trim() && onLine(buf));
    };
    pipe(child.stdout);
    pipe(child.stderr);
    child.on('error', reject);
    child.on('close', (code) => resolve(code ?? 1));
  });
}

export async function which(cmd) {
  const probe = process.platform === 'win32' ? 'where' : 'which';
  let out = '';
  const code = await runStreaming(probe, [cmd], { onLine: (l) => (out ||= l) }).catch(() => 1);
  return code === 0 ? out.trim() : null;
}
