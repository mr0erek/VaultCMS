// Both Cloud and the desktop plugin use the reviewed Knowledge Explorer shell.
// Never copy an entire dist/ directory: it can contain a user's published vault.
import { readFile, mkdir, writeFile, rm } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanAppearance, startupAppearanceCSS } from '../../dist/appearance.js';

const source = new URL('../../dist/', import.meta.url);
const output = new URL('./public/reader/', import.meta.url);
const manifest = JSON.parse(await readFile(new URL('../../studio/reader-files.json', import.meta.url), 'utf8'));
const skip = new Set(['vault-recovery.js', 'vault-backup.js', 'vault-archive.js', 'obsidian-vaults.js', 'publication.js']);
const text = async (url) => (await readFile(url, 'utf8')).replaceAll('\r\n', '\n');
async function emit(name, data) {
  const file = fileURLToPath(new URL(name, output));
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, data);
}
function replace(content, pattern, replacement) {
  const result = content.replace(pattern, replacement);
  if (result === content) throw Error(`Reader integration needs review: ${pattern}`);
  return result;
}

await rm(output, { recursive: true, force: true });
for (const name of manifest) {
  if (skip.has(name)) continue;
  if (!/^(?:(?:assets|vendor)\/)?[\w.-]+\.(?:js|css|woff2|webp|svg|txt|md)$/.test(name) && name !== 'index.html') {
    throw Error(`Unexpected reader input: ${name}`);
  }
  const url = new URL(name, source);
  if (name === 'index.html') {
    const html = (await text(url)).replace(/  <!-- studio-meta -->[\s\S]*?<!-- end-studio-meta -->\n/, '')
      .replace(/^  <link id="vault-hero"[^\n]*\n/m, '')
      .replace(/<title>.*?<\/title>/, '<title>VaultCMS</title>')
      .replace(/<meta name="description".*?>/, '<meta name="description" content="">')
      .replace('<meta charset="utf-8">', `<meta charset="utf-8">
  <meta name="referrer" content="no-referrer">
  <meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; object-src 'none'; connect-src 'self' https://api.github.com; frame-src 'self' https://www.youtube-nocookie.com https://player.bilibili.com; base-uri 'none'; form-action 'none'">`);
    const boot = html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
    if (!boot || !boot.includes("import('./app.js')") || /IntelOne|MrDerek|data:image|studio-meta/i.test(html)) {
      throw Error('Check reader boot script or embedded site metadata.');
    }
    await emit('boot.js', boot);
    await emit(name, html.replace(/<script>[\s\S]*?<\/script>/, '<script src="./boot.js"></script>'));
  } else if (name === 'app.js') {
    let app = replace(await text(url), /async function loadVault\(\)[\s\S]*?await Promise\.all\(\[loadSiteConfig\(\),loadVault\(\)\]\);/,
      `import { loadSnapshot, reportPreview } from './cloud.js';\nconst { defaults, allContent } = await loadSnapshot();`);
    app = replace(app, "recover:'Recover browser vaults'", '');
    app = replace(app, /    if \(page==='recover'\) \{[\s\S]*?\n    \}\n/, '');
    app = replace(app, "state.notes.find(n=>n.id==='code-changes')", "state.notes.find(n=>n.id===layout.diffNote)");
    app = app.replaceAll("'vault-compact-nav'", "'vault-compact-nav:'+location.search");
    await emit(name, `${app}\nreportPreview(state);\n`);
  } else if (name === 'obsidian-media.js') {
    await emit(name, replace(await text(url), /export function publishedAssetUrl\(value\) \{[\s\S]*?\n\}/,
      `import { publishedAssetUrl } from './endpoint.js';\nexport { publishedAssetUrl };`));
  } else if (name === 'obsidian-paths.js') {
    // Cloud stores unique basenames in Media/, including old imports whose
    // Markdown still uses the original relative folders. Only search the snapshot.
    await emit(name, replace(await text(url), /export const findAttachment = .*?;/,
      `export function findAttachment(assets, reference, source) {
  const path = decodePath(reference.trim());
  if (/^(?:[a-z][a-z+.-]*:|\\/\\/)/i.test(path)) return;
  return findFile(assets ?? [], reference, source, asset => asset.path)
    ?? assets?.find(asset => normalized(asset.path) === normalized('Media/' + path.split('/').at(-1)));
}`));
  } else if (name === 'markdown.js') {
    // Always use the publication fallback for images outside this selection.
    await emit(name, replace(await text(url), /if \(!webUrl\(token.href\) \|\| options.publication\) (return .*;)\n        return false;/, '$1'));
  } else if (name === 'legacy-namespace.js') {
    await emit(name, "export const legacyNamespace='obsidian-reader';\n");
  } else if (name === 'library.js' || name === 'reader-settings.js') {
    await emit(name, replace(await text(url), /('(?:vault-bookmarks|portfolio-reader-preferences)-v1')/, "$1+':'+location.search"));
  } else {
    await emit(name, await readFile(url));
  }
}
await emit('appearance-default.css', startupAppearanceCSS(cleanAppearance({ theme: 'dusk' })));
for (const name of ['cloud.js', 'endpoint.js']) await emit(name, await text(new URL(`./reader/${name}`, import.meta.url)));
for (const name of ['graph-lessons', 'canvas-walkthrough']) {
  const module = await text(new URL(`../../scripts/${name}.mjs`, import.meta.url));
  await emit(`${name}.js`, module.replaceAll("from '../dist/", "from './"));
}
