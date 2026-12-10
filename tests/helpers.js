import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';

export const root = fileURLToPath(new URL('..', import.meta.url));

// Parses JSON log lines (the logger writes one object per line); ignores anything else.
export function logs(output) {
  return output
    .split('\n')
    .filter((line) => line.startsWith('{'))
    .map((line) => JSON.parse(line));
}

// Runs a script to completion and collects its output.
export async function run(script, env = {}) {
  const child = spawn(process.execPath, [script], { cwd: root, env: { PATH: process.env.PATH, ...env } });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (d) => (stdout += d));
  child.stderr.on('data', (d) => (stderr += d));
  const [code] = await once(child, 'exit');
  return { code, stdout, stderr };
}

// Starts the server on a random port and resolves once it is listening.
export async function startServer(script, env = {}) {
  const child = spawn(process.execPath, [script], { cwd: root, env: { PATH: process.env.PATH, PORT: '0', ...env } });
  let stdout = '';
  let stderr = '';
  child.stderr.on('data', (d) => (stderr += d));
  const port = await new Promise((resolve, reject) => {
    child.stdout.on('data', (d) => {
      stdout += d;
      const listening = logs(stdout).find((l) => l.msg === 'API listening');
      if (listening) resolve(listening.port);
    });
    child.on('exit', (code) => reject(new Error(`server exited with ${code}: ${stderr}`)));
  });
  const exited = once(child, 'exit').then(([code, signal]) => ({ code, signal, stdout, stderr }));
  return { child, port, url: `http://127.0.0.1:${port}`, exited, output: () => stdout };
}
