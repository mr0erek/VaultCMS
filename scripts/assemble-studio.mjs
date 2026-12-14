// Rebuild the single-file Obsidian entry point without npm dependencies.
import {readFile,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {themes,colorLabels} from '../dist/appearance.js';
import path from 'node:path';
const root=fileURLToPath(new URL('..',import.meta.url));
const read=file=>readFile(path.join(root,file),'utf8');
const [editor,views,core,runtime,files]=await Promise.all(['studio/editor.cjs','studio/views.cjs','scripts/studio.cjs','studio/runtime.cjs','studio/reader-files.json'].map(read));
const values=Object.fromEntries(Object.entries(themes).map(([id,t])=>[id,t.colors]));
const output=editor.replace('// STUDIO_CORE',()=>core.replace('module.exports = Studio;',''))
  .replace('// STUDIO_RUNTIME',()=>runtime+'\nconst engineFiles='+files.trim()+';\nconst colorLabels='+JSON.stringify(colorLabels)+';\nconst themeValues='+JSON.stringify(values)+';')
  .replace('  // STUDIO_VIEWS',()=>views);
const name='vault/.obsidian/plugins/vault-site-settings/main.js';
if(process.argv.includes('--check')) {
  if(await read(name)!==output)throw Error('Outdated plugin bundle. Run npm run studio.');
} else await writeFile(path.join(root,name),output);

if(!process.argv.includes('--check')) {
  const {bundleEngine}=await import('./studio-engine.mjs');
  await bundleEngine(path.join(root,path.dirname(name),'engine'));
}
