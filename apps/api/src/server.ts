import { start } from './runtime.js';

try {
  await start();
} catch {
  console.error('VaultCMS startup failed. Check configuration, owner enrollment, temporary setup variables, MongoDB, media backends and ports.');
  process.exitCode = 1;
}
