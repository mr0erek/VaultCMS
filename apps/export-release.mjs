import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fingerprint } from '../scripts/review-candidate.mjs';

async function exportManifest(siteDirectory, destination) {
  const indexPath = path.join(siteDirectory, 'vault-content.json');
  const contents = await readFile(indexPath, 'utf8');
  const index = JSON.parse(contents);
  const fields = ['notes', 'boards', 'assets', 'bases'];
  if (index?.version !== 1 || !fields.every((field) => Array.isArray(index[field]))) {
    throw new Error('Choose a VaultCMS dist directory containing a version 1 vault-content.json.');
  }

  const digest = await fingerprint(siteDirectory);
  if (contents !== await readFile(indexPath, 'utf8')) {
    throw new Error('The site index changed during export. Finish the build and try again.');
  }

  const manifest = {
    version: 1,
    fingerprint: digest,
    counts: {
      notes: index.notes.length,
      canvases: index.boards.length,
      attachments: index.assets.length,
      bases: index.bases.length,
    },
  };
  await writeFile(destination, JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
  console.log(`Release manifest written to ${destination}`);
}

const [site = 'dist', destination = 'vault-release.json', ...extra] = process.argv.slice(2);
try {
  if (extra.length) throw new Error('Usage: node apps/export-release.mjs [dist-directory] [output-file]');
  const siteDirectory = path.resolve(site);
  const output = path.resolve(destination);
  const relative = path.relative(siteDirectory, output);
  if (!relative || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep))) {
    throw new Error('Write the release manifest outside the site directory.');
  }
  await exportManifest(siteDirectory, output);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
