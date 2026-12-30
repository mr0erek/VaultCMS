// Maintainer-only, offline import. No remote code is loaded during build or at runtime.
// Usage: node scripts/vendor-canvas.mjs /path/to/ozers/system-design-canvas
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';

const revision = '3c01b48f79289ce2d046f5bda139e100d014e9c1';
const destination = new URL('../apps/web/src/design/upstream/', import.meta.url);
if (!process.argv[2]) throw Error('Supply a local checkout of ozers/system-design-canvas.');
const read = path => execFileSync('git', ['show', `${revision}:${path}`], { cwd: process.argv[2], encoding: 'utf8' });
mkdirSync(destination, { recursive: true });
writeFileSync(new URL('LICENSE', destination), read('LICENSE'));
for (const name of ['types', 'templates', 'briefs', 'brief-checks', 'capacity', 'validation', 'latency',
  'ai-format', 'minimap', 'auto-layout', 'docker-compose']) {
  let source = read(name === 'types' ? 'src/types/index.ts' : `src/lib/${name}.ts`)
    .replaceAll("'@/types'", "'./types'").replaceAll("'@/lib/minimap'", "'./minimap'");
  if (name === 'types') source = source.split('// Project\n')[0].replaceAll('const System', 'export const System');
  if (name === 'latency') {
    // Dense cyclic diagrams can have exponentially many simple paths.
    source = source.replace('const visiting = new Set<string>();', 'const visiting = new Set<string>();\n  let remaining = 25000;')
      .replace('const known = memo.get(id);', `if (--remaining < 0) throw Error('Too many cyclic request paths.');
    const known = memo.get(id);`);
  }
  if (name === 'docker-compose') {
    source = source.split('// --- File picker')[0]
      .replace("import { CORE_SCHEMA, load, mergeTag } from 'js-yaml';", "import { parse } from 'yaml';")
      .replace(/\/\/ js-yaml 5[\s\S]+?export function parseDockerCompose/, 'export function parseDockerCompose')
      .replace(/  \/\/ js-yaml 5.*\n/, '')
      .replace('load(content, { schema: COMPOSE_SCHEMA })', 'parse(content, { merge: true, maxAliasCount: 20 })')
      .replace('const serviceNames = Object.keys(services);', `const serviceNames = Object.keys(services);
  if (!serviceNames.length || serviceNames.length > 100 || serviceNames.some(key => !/^[a-z0-9_.-]{1,80}$/i.test(key))) {
    throw Error('Choose a Compose file with 1–100 named services.');
  }`)
      .replace('return getLayoutedElements(nodes', `if (edges.length > 300) throw Error('Too many service dependencies.');
  return getLayoutedElements(nodes`);
  }
  writeFileSync(new URL(`${name}.ts`, destination),
    `// Adapted from ozers/system-design-canvas ${revision} (MIT). See LICENSE and scripts/vendor-canvas.mjs.\n${source.trimEnd()}\n`);
}
