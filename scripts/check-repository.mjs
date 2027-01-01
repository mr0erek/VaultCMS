// Check the index plus new files, without reading or printing their contents.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const paths = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
  cwd: root, encoding: 'utf8',
}).split('\0').filter(Boolean);
const privatePaths = [
  /(^|\/)(\.obsidian|_private|\.vault-review|\.trash|node_modules|playwright-report|test-results)(\/|$)/i,
  /(^|\/)\.env($|\.)/i,
  /(^|\/)(\.wrangler\/|\.dev\.vars|wrangler\.jsonc?$)/i,
  /(^|\/)storage-connections\.json$/i,
  /(^|\/)session-[^/]+\.(md|json|jsonl|txt)$/i,
  /(^|\/)\.opencode\/sessions?\//i,
  /(^|\/)(vault-release\.json|Vault-Site-Studio\.zip|Obsidian-Vault-Template\.zip)$/i,
  /\.(pem|key|age|p12|pfx|log|sdocx)$/i,
];
const blocked = paths.filter((file) => !['.env.example','apps/api/.env.example'].includes(file)
  && privatePaths.some((pattern) => pattern.test(file)));
if (blocked.length) {
  console.error('Private or generated files included in the repository:', blocked.map((file) => JSON.stringify(file)));
  process.exitCode = 1;
} else {
  console.log('Repository file policy passed.');
}
