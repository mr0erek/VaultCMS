import { delimiter, dirname, isAbsolute, join } from 'node:path';
import concurrently from 'concurrently';

if (process.platform === 'win32') {
  const { ComSpec, SystemRoot, windir, PATH } = process.env;
  const windows = SystemRoot || windir;
  const shellDirectory = windows ? join(windows, 'System32') : ComSpec && dirname(ComSpec);
  // Concurrently looks up cmd.exe on PATH, even when npm uses an absolute shell path.
  if (shellDirectory && isAbsolute(shellDirectory)) {
    process.env.PATH = [shellDirectory, PATH].filter(Boolean).join(delimiter);
  }
}

const { result } = concurrently([
  { name: 'api', command: 'npm run dev -w @vaultcms/api' },
  { name: 'web', command: 'npm run dev -w @vaultcms/web' },
], { killOthersOn: ['success', 'failure'] });

try {
  await result;
} catch {
  process.exitCode = 1;
}
