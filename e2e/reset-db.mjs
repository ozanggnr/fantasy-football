import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

const E2E_PORT = 3000;

// On Windows Playwright can leave the server it started listening after a run; the next run then refuses to start.
if (process.platform === 'win32') {
  const lines = execFileSync('netstat', ['-ano', '-p', 'tcp'], { encoding: 'utf8' }).split('\n');
  const pids = new Set(
    lines
      .filter((line) => line.includes(`:${E2E_PORT} `) && line.includes('LISTENING'))
      .map((line) => line.trim().split(/\s+/).at(-1))
      .filter((pid) => pid && pid !== '0'),
  );
  for (const pid of pids) execFileSync('taskkill', ['/PID', String(pid), '/F', '/T'], { stdio: 'ignore' });
}

const dir = resolve(import.meta.dirname, '.tmp');
mkdirSync(dir, { recursive: true });
for (const suffix of ['', '-wal', '-shm']) rmSync(resolve(dir, `e2e.db${suffix}`), { force: true });
