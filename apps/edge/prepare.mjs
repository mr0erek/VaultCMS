import { copyFile, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readerSettings } from '../api/dist/d1Settings.js';

const repo=fileURLToPath(new URL('../../',import.meta.url));
const reader=join(repo,'apps/web/dist/reader');

// Create a standalone deployment directory. Never point the assets binding
// at a web build root or a desktop dist that may contain a user's own site.
export async function prepareReader(folder,env) {
  const {CF_D1_ORIGIN:origin,CF_D1_SLUG:slug,CF_D1_DATABASE_ID:database}=readerSettings.parse(env);
  const name=new URL(origin).hostname.split('.')[0];
  if(!isAbsolute(folder)) throw Error();
  const destination=resolve(folder);
  const parent=relative(await realpath(repo),await realpath(dirname(destination)));
  if(!isAbsolute(parent) && parent!=='..' && !parent.startsWith('..'+sep)) throw Error();
  const names=JSON.parse(await readFile(join(reader,'static-files.json'),'utf8'));
  if(!['index.html','app.js','cloud.js','boot.js','endpoint.js'].every(name=>names.includes(name))) throw Error();
  await mkdir(destination,{mode:0o700});
  const assets=join(destination,'assets/reader');
  for(const name of names) {
    if(name==='standalone.js') continue;
    if(name!=='index.html' && !/^(?:(?:assets|vendor)\/)?[\w-][\w.-]*\.(?:js|css|woff2|webp|svg|txt|md)$/.test(name)) throw Error();
    await mkdir(dirname(join(assets,name)),{recursive:true});
    await copyFile(join(reader,name),join(assets,name));
  }
  await copyFile(join(repo,'LICENSE'),join(assets,'LICENSE.txt'));
  await copyFile(join(repo,'NOTICE.md'),join(assets,'NOTICE.md'));
  for(const file of ['d1Reader.js','publicPages.js'])
    await copyFile(join(repo,'apps/api/dist',file),join(destination,file));
  const schema=await readFile(new URL('schema.sql',import.meta.url),'utf8');
  await writeFile(join(destination,'schema.sql'),schema.replace('SITE_ORIGIN',origin).replace('SITE_SLUG',slug));
  const config={name,main:'d1Reader.js',compatibility_date:'2026-06-01',workers_dev:true,preview_urls:false,
    observability:{enabled:false},vars:{SITE_ORIGIN:origin,SITE_SLUG:slug},
    assets:{directory:'./assets',binding:'ASSETS',run_worker_first:true,html_handling:'none',not_found_handling:'none'},
    d1_databases:[{binding:'LIVE',database_id:database}]};
  await writeFile(join(destination,'wrangler.jsonc'),JSON.stringify(config,null,2)+'\n',{mode:0o600});
}

if(process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
  try {
    if(process.argv.length!==3) throw Error();
    await prepareReader(process.argv[2],process.env);
    console.log('Private Worker project prepared. No resources created or published.');
  } catch {
    console.error('Check the D1 settings, built reader and a new absolute output path outside the checkout.');
    process.exitCode=1;
  }
}
