import path from 'node:path';
import {readFile,writeFile,copyFile,mkdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('..',import.meta.url));
export async function bundleEngine(destination) {
  const shell=JSON.parse(await readFile(path.join(root,'studio/reader-files.json'),'utf8'));
  const files=['LICENSE','NOTICE.md','wrangler.toml','scripts/studio.cjs','scripts/site-builder.mjs',
    'scripts/review-candidate.mjs','scripts/canvas-walkthrough.mjs','scripts/graph-lessons.mjs','scripts/vault-review.mjs',
    ...shell.map(file=>'dist/'+file)];
  for(const file of files){
    const target=path.join(destination,file);
    await mkdir(path.dirname(target),{recursive:true});
    if(file==='dist/index.html'){
      const html=(await readFile(path.join(root,file),'utf8'))
        .replace(/^  <!-- studio-meta -->[\s\S]*?<!-- end-studio-meta -->\n/m,'')
        .replace(/^  <link id="vault-hero"[^\n]*\n/m,'')
        .replace(/<title>[^<]*<\/title>/,'<title>Site</title>')
        .replace(/(<meta name="description" content=")[^"]*/,'$1');
      await writeFile(target,html);
    }else if(file==='dist/legacy-namespace.js'){
      await writeFile(target,"export const legacyNamespace='obsidian-reader';\n");
    }else await copyFile(path.join(root,file),target);
  }
  await writeFile(path.join(destination,'package.json'),JSON.stringify({private:true,type:'module'}));
}

