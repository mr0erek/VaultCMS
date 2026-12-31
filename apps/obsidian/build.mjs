import { build } from 'vite';
import { fileURLToPath } from 'node:url';
import { mkdir,readFile,writeFile } from 'node:fs/promises';
import { zipSync } from 'fflate';

const local=path=>fileURLToPath(new URL(path,import.meta.url));
const result=await build({
  configFile:false,root:local('./'),publicDir:false,
  define:{'process.env.NODE_ENV':'"production"'},
  // File cards remain path references in Obsidian. No cloud media workers.
  plugins:[{name:'local-canvas',enforce:'pre',resolveId(id){if(id==='./SamsungNote')return '\0no-media';},
    load(id){if(id==='\0no-media')return 'export default function Unavailable(){return null;}';}}],
  build:{write:false,license:{fileName:'licenses.txt'},lib:{
    entry:local('view.tsx'),name:'VaultCanvas',formats:['iife'],fileName:'board',
  },rolldownOptions:{output:{codeSplitting:false}}},
});
const output=(Array.isArray(result)?result[0]:result).output;
const script=output.find(f=>f.type==='chunk'&&f.isEntry).code;
const style=output.find(f=>f.fileName.endsWith('.css')).source;
const plugin=await readFile(local('plugin.cjs'),'utf8');
const files={
  'main.js':Buffer.from(`const boardScript=${JSON.stringify(script)},boardStyle=${JSON.stringify(style)};\n`+plugin),
  'manifest.json':await readFile(local('manifest.json')),
  'licenses.txt':Buffer.from(output.find(f=>f.fileName==='licenses.txt').source+'\n'+await readFile(local('../web/src/design/upstream/LICENSE'),'utf8')),
};
const folder='dist/vaultcms-canvas';
await mkdir(local(folder),{recursive:true});
await Promise.all(Object.entries(files).map(([key,data])=>writeFile(local(`${folder}/${key}`),data)));
await writeFile(local('dist/vaultcms-canvas.zip'),zipSync(Object.fromEntries(Object.entries(files).map(([k,v])=>['vaultcms-canvas/'+k,v]))));
