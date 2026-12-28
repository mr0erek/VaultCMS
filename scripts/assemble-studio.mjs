// Rebuild the single-file Obsidian entry point without npm dependencies.
import {copyFile,mkdir,readFile,writeFile} from 'node:fs/promises';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {bundleEngine} from './studio-engine.mjs';
import {themes,colorLabels} from '../dist/appearance.js';
import path from 'node:path';
const root=fileURLToPath(new URL('..',import.meta.url));
const read=async file=>(await readFile(path.join(root,file),'utf8')).replaceAll('\r\n','\n');
const [editor,views,core,runtime,files]=await Promise.all(['studio/editor.cjs','studio/views.cjs','scripts/studio.cjs','studio/runtime.cjs','studio/reader-files.json'].map(read));
const values=Object.fromEntries(Object.entries(themes).map(([id,t])=>[id,t.colors]));
const output=editor.replace('// STUDIO_CORE',()=>core.replace('module.exports = Studio;',''))
  .replace('// STUDIO_RUNTIME',()=>runtime+'\nconst engineFiles='+files.trim()+';\nconst colorLabels='+JSON.stringify(colorLabels)+';\nconst themeValues='+JSON.stringify(values)+';')
  .replace('  // STUDIO_VIEWS',()=>views);

const assets='template/obsidian/plugins/vault-site-settings';
export async function assembleStudio(destination) {
  await mkdir(destination,{recursive:true});
  for(const file of ['manifest.json','styles.css']) {
    await copyFile(path.join(root,assets,file),path.join(destination,file));
  }
  await writeFile(path.join(destination,'main.js'),output);
  await bundleEngine(path.join(destination,'engine'));
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url) {
  const folder='vault/.obsidian/plugins/vault-site-settings';
  if(process.argv.includes('--check')) {
    if(await read(folder+'/main.js')!==output)throw Error('Outdated plugin bundle. Run npm run studio.');
    for(const file of ['manifest.json','styles.css']) {
      if(await read(folder+'/'+file)!==await read(assets+'/'+file))throw Error('Outdated '+file+'. Run npm run studio.');
    }
  } else await assembleStudio(path.join(root,folder));
}
