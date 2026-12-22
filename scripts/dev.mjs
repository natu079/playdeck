import { spawn } from 'node:child_process';

const children = [];
let shuttingDown = false;

function launch(command, args) {
  const child = spawn(command, args, { stdio: 'inherit' });
  children.push(child);
  child.on('exit', (code, signal) => {
    if (shuttingDown) return;
    if (signal) return;
    const exitCode = code ?? 0;
    if (exitCode !== 0) {
      console.error(`\n[dev] ${command} が終了しました (code ${exitCode})`);
    }
    shutdown(exitCode);
  });
  return child;
}

function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    if (!child.killed) child.kill('SIGTERM');
  }
  setTimeout(() => process.exit(code), 250);
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

console.log('\n  ansible-workbench dev\n  API  http://127.0.0.1:8788\n  Web  http://127.0.0.1:5180\n');
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
launch(npm, ['run', 'dev:api']);
launch(npm, ['run', 'dev:web']);
