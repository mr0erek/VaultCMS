import { createHash } from 'node:crypto';
import { copyFile, cp, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { cleanBoard } from '../dist/canvas-data.js';
import { esc, parseNote, slug, yaml } from '../dist/markdown.js';
import { attachmentType } from '../dist/obsidian-media.js';
import { directory, vaultPath } from '../dist/obsidian-paths.js';
import { startupAppearanceCSS } from '../dist/appearance.js';
import { cleanSiteConfig } from '../dist/site-profile.js';

import { publishWalkthroughs } from './canvas-walkthrough.mjs';
import { publishGraphRelations } from './graph-lessons.mjs';
import { candidateFiles, fileChecksum, inspectRelease, readBaseline, releaseDiff, reviewPage } from './vault-review.mjs';
import { fingerprint, replaceDirectory } from './review-candidate.mjs';

const project = fileURLToPath(new URL('..', import.meta.url));
const args=parseArgs({allowPositionals:true,options:{review:{type:'boolean'},baseline:{type:'string'}}});
if(args.positionals.length>1) throw Error('Provide one vault folder.');
const reviewing=Boolean(args.values.review);
const vault=path.resolve(args.positionals[0]??path.join(project,'vault'));
const dist=path.join(project,'dist');
const reviewDirectory=path.join(project,'.vault-review');
const manifestName='vault-content.json';
const generated=new Set(['published',manifestName,'site-config.json','appearance-default.css','index.html']);
const excluded=[];
const blocking=[];
const extensions = new Set(['png', 'jpeg', 'jpg', 'gif', 'webp', 'avif', 'pdf', 'mp3', 'm4a', 'wav', 'ogg', 'flac', 'mp4', 'webm', 'mov', 'aac', 'ogv']);
const digest = value => createHash('sha256').update(value).digest('hex').slice(0, 32);
const hidden = name => name.startsWith('.') || name.startsWith('_') || name === '__MACOSX';

async function* walk(folder, prefix = '') {
  const files = await readdir(folder, { withFileTypes: true });
  files.sort((a, b) => a.name.localeCompare(b.name, 'en'));
  for (const entry of files) {
    const relative = prefix + entry.name;
    if(hidden(entry.name)) {
      if(reviewing&&relative!=='_Site.md') excluded.push({path:relative+(entry.isDirectory()?'/':''),reason:'Ignored vault path'});
      continue;
    }
    const full = path.join(folder, entry.name);
    if (entry.isDirectory()) yield* walk(full, relative + '/');
    else if (entry.isFile()) yield { relative, full };
  }
}

function idFor(relative, property, scope) {
  const explicit = typeof property === 'string' && /^[a-z0-9][a-z0-9-]{0,159}$/.test(property);
  return explicit ? property : (slug(path.parse(relative).name).slice(0, 65) || scope) + '-' + digest(relative).slice(0, 16);
}

function siteSettings(raw) {
  if (!raw.startsWith('---')) throw Error('_Site.md must start with YAML frontmatter.');
  const header = /^---\r?\n([\s\S]*?)^---[ \t]*(?:\r?\n|$)/m.exec(raw);
  if (!header) throw Error('_Site.md has unfinished YAML frontmatter.');
  const settings = yaml(header[1]);
  if (!settings.profile || !Array.isArray(settings.projects)) throw Error('_Site.md needs a profile and a projects list.');
  return settings;
}

function checkNoteHeader(raw, name) {
  if (!/^(?:\uFEFF)?---\r?\n/.test(raw)) return;
  const header = /^(?:\uFEFF)?---\r?\n([\s\S]*?)^---[ \t]*(?:\r?\n|$)/m.exec(raw);
  if (!header) throw Error(name + ' has unfinished YAML frontmatter.');
  // A parse failure must never make a draft look publishable.
  try { yaml(header[1], true); }
  catch { throw Error(name + ' has invalid YAML frontmatter.'); }
}

const state={version:1,notes:[],boards:[],bases:[],assets:[]};
const drafts={notes:[],boards:[]};
const assetSources=new Map();
const settingsFile = path.join(vault, '_Site.md');
if (!(await lstat(settingsFile)).isFile()) throw Error('The publishing vault needs a regular _Site.md file.');
const settings = siteSettings(await readFile(settingsFile, 'utf8'));
const config = cleanSiteConfig(settings);
const paths = new Set();
const ids = { notes: new Set(), boards: new Set() };
const temp = await mkdtemp(path.join(project, '.vault-build-'));
const reviewStage=path.join(temp,'review');
const output=reviewing?path.join(reviewStage,'site'):temp;
const media=path.join(output,'published');

try {
  if(reviewing) {
    await cp(dist,output,{recursive:true,filter:source=>!generated.has(path.relative(dist,source).split(path.sep)[0])});
  }
  await mkdir(media,{recursive:true});
  for await (const file of walk(vault)) {
    const relative = vaultPath(file.relative);
    if (!relative || paths.has(relative)) throw Error('Invalid or duplicate vault path: ' + file.relative);
    paths.add(relative);
    const ext = path.extname(relative).slice(1).toLowerCase();
    if (['md', 'markdown'].includes(ext)) {
      const text = await readFile(file.full, 'utf8');
      checkNoteHeader(text, relative);
      const parsed = parseNote(text, path.basename(relative));
      const { draft, publish, id: noteId, ...properties } = parsed.properties;
      const omitted=String(draft).toLowerCase()==='true'||String(publish).toLowerCase()==='false';
      const id=idFor(relative,noteId,'note');
      const {title,body,tags,aliases,date,summary}=parsed;
      const item={id,path:relative,title,body,tags,aliases,date,
        summary:summary||(typeof properties.description==='string'?properties.description:''),
        folder:directory(relative)||'Vault',properties};
      if(omitted) {
        drafts.notes.push(item);
        if(reviewing) excluded.push({path:relative,reason:'Draft or publishing disabled'});
      } else {
        if(ids.notes.has(id)) throw Error('Duplicate published note ID: '+id);
        ids.notes.add(id);
        state.notes.push(item);
      }
    } else if (ext === 'canvas') {
      const info = Object.hasOwn(settings.canvases ?? {}, relative) ? settings.canvases[relative] : {};
      const omitted=String(info?.draft).toLowerCase()==='true'||String(info?.publish).toLowerCase()==='false';
      let board;
      try { board=cleanBoard(JSON.parse(await readFile(file.full,'utf8'))); }
      catch(error) {
        if(!omitted) throw Error(relative+': '+error.message);
        if(reviewing) excluded.push({path:relative,reason:'Unpublished canvas with invalid JSON'});
        continue;
      }
      const id=idFor(relative,info?.id,'canvas');
      const item={...board,id,path:relative,title:(typeof info?.title==='string'&&info.title.trim())||path.parse(relative).name,
        summary:typeof info?.summary==='string'?info.summary:''};
      if(omitted) {
        drafts.boards.push(item);
        if(reviewing) excluded.push({path:relative,reason:'Draft or publishing disabled'});
      } else {
        if(ids.boards.has(id)) throw Error('Duplicate published canvas ID: '+id);
        ids.boards.add(id);
        state.boards.push(item);
      }
    } else if (ext === 'base') {
      state.bases.push({ path: relative, text: await readFile(file.full, 'utf8') });
    } else {
      const { size } = await lstat(file.full);
      const extension = extensions.has(ext) && attachmentType(relative) ? ext : 'bin';
      const name = digest(relative) + '.' + extension;
      assetSources.set(relative,{source:file.full,name});
      state.assets.push({path:relative,size,url:'./published/'+name});
    }
  }
  const inspection=inspectRelease(state,drafts,settings);
  excluded.push(...inspection.excluded);
  for(const asset of state.assets) {
    const {source,name}=assetSources.get(asset.path);
    const target=path.join(media,name);
    await copyFile(source,target);
    asset.checksum=await fileChecksum(target);
  }
  const issue=message=>{
    if(!reviewing) throw Error(message);
    blocking.push(message);
  };
  for(const [file,info] of Object.entries(settings.canvases??{})) {
    if(info?.walkthrough!==undefined&&(!paths.has(file)||!/\.canvas$/i.test(file)))
      issue('Walkthrough board is missing: '+file);
  }
  publishWalkthroughs(state,settings.canvases??{},issue);
  publishGraphRelations(state,issue);
  state.notes.sort((a,b)=>b.date.localeCompare(a.date)||a.path.localeCompare(b.path,'en'));
  const hero=config.profile.hero;
  const preload=hero.startsWith('./assets/')?'  <link id="vault-hero" rel="preload" as="image" href="'+esc(hero)+'">\n':'';
  const entry=(await readFile(path.join(dist,'index.html'),'utf8'))
    .replace(/^  <link id="vault-hero"[^>]*>\n/m,'')
    .replace('  <link rel="icon">',match=>preload+match)
    .replace(/<title>[^<]*<\/title>/,()=>`<title>${esc(config.profile.title)}</title>`)
    .replace(/(<meta name="description" content=")[^"]*(">)/,(_match,start,end)=>start+esc(config.profile.description)+end);
  await writeFile(path.join(output,'index.html'),entry);
  await writeFile(path.join(output,manifestName),JSON.stringify(state)+'\n');
  await writeFile(path.join(output,'site-config.json'),JSON.stringify(config,null,2)+'\n');
  await writeFile(path.join(output,'appearance-default.css'),startupAppearanceCSS(config.appearance));
  if(reviewing) {
    const baselinePath=args.values.baseline?path.resolve(args.values.baseline):path.join(dist,manifestName);
    const baseline=await readBaseline(baselinePath);
    const report={createdAt:new Date().toISOString(),baseline:baseline?(args.values.baseline?'the supplied release manifest':'the current dist build'):'an empty release',
      diff:releaseDiff(baseline,state),issues:inspection.issues,excluded,blocking,files:candidateFiles(state),
      fingerprint:await fingerprint(output)};
    await writeFile(path.join(reviewStage,'report.json'),JSON.stringify(report,null,2)+'\n');
    await writeFile(path.join(reviewStage,'index.html'),reviewPage(report));
    await replaceDirectory(reviewStage,reviewDirectory,path.join(temp,'previous-review'));
    console.log(`Prepared a local release review in .vault-review/ with ${blocking.length} build errors and ${report.issues.length} broken references.`);
  } else {
    await replaceDirectory(media,path.join(dist,'published'),path.join(temp,'previous-media'));
    for(const name of [...generated].filter(file=>file!=='published')) await rename(path.join(output,name),path.join(dist,name));
    console.log(`Built ${state.notes.length} notes, ${state.boards.length} canvases and ${state.assets.length} attachments in dist/.`);
    if(excluded.length) console.log(`Excluded ${excluded.length} draft-only attachments. Run npm run review for details.`);
  }
} finally {
  await rm(temp, { recursive: true, force: true });
}
