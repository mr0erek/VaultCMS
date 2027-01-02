import { parse } from 'yaml';
import { describe } from './editorView.js';
import { publicProperties, publicResources, publicSteps } from './publication.js';
import { isPrivate } from './noteDraft.js';
import { readerTags } from '../../reader-tags.mjs';
import { mediaPath,treeIndex } from '../../vault-paths.mjs';
import type { StudioSource } from './studioDraft.js';
import type { Site } from './vaults.js';
type Note=StudioSource['notes'][number];

function publicNote(note: Note, metadata: boolean, approved: Set<string>) {
  const text = note.text.replace(/^\uFEFF/, '').replaceAll('\r\n', '\n');
  if (isPrivate(note.path)) throw Error('Private path');
  const { id, path } = note;
  if (!/^---[ \t]*(?:\n|$)/.test(text)) return { id, path, text };

  const header = /^---[ \t]*\n([\s\S]*?)^---[ \t]*(?:\n|$)/m.exec(text);
  if (!header || header.index !== 0 || header[1].length > 16384) throw Error('Invalid frontmatter');
  const data = parse(header[1], { maxAliasCount: 0 });
  if (data != null) {
    if (typeof data !== 'object' || Array.isArray(data)) throw Error('Invalid frontmatter');
    if (('draft' in data && !/^false$/i.test(String(data.draft).trim())) ||
        ('publish' in data && !/^true$/i.test(String(data.publish).trim()))) throw Error('Draft');
  }
  return { id, path, text: text.slice(header[0].length),
    ...(metadata && data && { properties: publicProperties(data, approved) }) };
}

export function snapshot(vault:StudioSource): Site {
  const { title, theme, included } = vault.settings;
  const selected = new Set(included);
  const notes = vault.notes.filter((note) => selected.has(note.id));
  if (!notes.length || notes.length !== included.length) throw Error('Invalid selection');
  const unlisted=new Set(vault.settings.unlisted);
  if ([...unlisted].some(id=>!selected.has(id))) throw Error('Unknown unlisted note');
  const ids = vault.settings.mediaIds ?? [];
  const media = (vault.media ?? []).filter((item) => ids.includes(item.id)).map(describe);
  if (media.length !== ids.length || media.some(file=>/\.sdocx$/i.test(file.name))) throw Error('Invalid attachment selection');
  const { resourcePaths = [] } = vault.settings;
  const hiddenFiles=new Set(vault.settings.unlistedResources);
  const hiddenMedia=new Set(vault.settings.unlistedMedia);
  if ([...hiddenFiles].some(path=>!resourcePaths.includes(path)) || [...hiddenMedia].some(id=>!ids.includes(id)))
    throw Error('Unlisted files must be selected');
  const design=vault.settings.design && {...vault.settings.design};
  const approved = new Set([...notes.map((note) => note.path), ...media.map(mediaPath), ...resourcePaths]);
  const publishedNotes=notes.map(note=>({
    ...publicNote(note,!!design?.metadata,approved),...(unlisted.has(note.id) && {unlisted:true}),
  }));
  if (design) {
    if ((design.discovery==='sitemap' || design.rss) && !vault.settings.slug && !vault.publicSlug) throw Error('A feed or sitemap needs a site address');
    if (design.boards) {
      design.boards=design.boards.filter(b=>resourcePaths.includes(b.path));
      if(!design.boards.length) delete design.boards;
    }
    if (design.projects) {
      design.projects=design.projects.filter(p=>p.enabled).map(p=>{
        if(!p.title || p.note && (!selected.has(p.note) || unlisted.has(p.note)) ||
          p.board && (!resourcePaths.includes(p.board) || hiddenFiles.has(p.board))) throw Error('Check project details');
        return {...p,sections:p.sections.filter(([heading])=>heading)};
      });
      if (!design.projects.length) delete design.projects;
    }
    if (!design.sections?.includes('markdown') || design.homeNote || design.homeCanvas || !design.customBlock?.text.trim()) delete design.customBlock;
    if (design.customBlocks) {
      design.customBlocks=design.customBlocks.filter(b=>!design.homeNote && !design.homeCanvas && design.sections?.includes(b.key) && b.text.trim());
      if (!design.customBlocks.length) delete design.customBlocks;
    }
    if (design.homeNote || design.homeCanvas || design.sections && !design.sections.includes('canvas')) delete design.featuredCanvas;
    if (!design.sections?.includes('note') || design.homeNote || design.homeCanvas) delete design.featuredNote;
    if (!design.menuMode || design.menuMode==='automatic') delete design.shortcuts;
    const listedPaths=[
      ...notes.filter(n=>!unlisted.has(n.id)).map(n=>n.path),
      ...media.filter(m=>!hiddenMedia.has(m.id)).map(mediaPath),
      ...resourcePaths.filter(p=>!hiddenFiles.has(p)),
    ];
    const tags=new Set((design.homeBlocks || design.shortcuts)?publishedNotes.filter(n=>!n.unlisted)
      .flatMap(n=>readerTags(n.text,n.properties?.tags)):[]);
    if(design.shortcuts) {
      design.shortcuts=design.shortcuts.filter(item=>{
        if('note' in item) {
          if(!selected.has(item.note) || unlisted.has(item.note)) throw Error('Unlisted shortcut');
          return true;
        }
        switch(item.kind) {
          case 'tag': return tags.has(item.target);
          case 'folder': return listedPaths.some(path=>path.startsWith(item.target+'/'));
          case 'resource': return resourcePaths.includes(item.target) && !hiddenFiles.has(item.target);
          case 'media': return ids.includes(item.target) && !hiddenMedia.has(item.target);
        }
      }).map(({group,...item})=>item.position==='sidebar' && group?{...item,group}:item);
      if(!design.shortcuts.length) delete design.shortcuts;
    }
    if(design.homeBlocks) {
      design.homeBlocks=design.homeBlocks.filter(b=>{
        if(design.homeNote || design.homeCanvas || !design.sections?.includes(b.key)) return false;
        switch(b.kind) {
          case 'folders': return listedPaths.some(p=>p.includes('/'));
          case 'folder': return listedPaths.some(p=>p.startsWith(b.target+'/'));
          case 'tag': return tags.has(b.target);
          case 'pdf': return media.some(m=>m.id===b.target && !hiddenMedia.has(m.id) && m.mime==='application/pdf');
          case 'button': return true;
        }
      });
      if(!design.homeBlocks.length) delete design.homeBlocks;
    }
    if (design.aliases) {
      design.aliases=design.aliases.filter(a=>listedPaths.some(p=>p===a.path || p.startsWith(a.path+'/')))
        .map(a=>a.hidden?{...a,label:''}:a);
      if (!design.aliases.length || design.folders===false || design.menuMode==='manual') delete design.aliases;
    }
  }
  for (const id of [design?.coverId, design?.logoId, design?.faviconId,...(design?.projects ?? []).map(p=>p.imageId)]) {
    if (id && (hiddenMedia.has(id) || !media.some(file => file.id === id && file.mime.startsWith('image/')))) throw Error('Select a listed image');
  }
  for(const id of [design?.homeNote,design?.diffNote,design?.featuredNote]) {
    if(id && (!selected.has(id) || unlisted.has(id))) throw Error('Include each menu and homepage note');
  }
  if (design?.homeCanvas && (design.homeNote || hiddenFiles.has(design.homeCanvas) || !resourcePaths.includes(design.homeCanvas))) throw Error('Unselected homepage Canvas');
  if (design?.featuredCanvas && (hiddenFiles.has(design.featuredCanvas) || !resourcePaths.includes(design.featuredCanvas))) throw Error('Unlisted featured Canvas');
  const lessonPaths=new Set(design?.walkthrough && design.lessons?resourcePaths:[]);
  for(const board of design?.boards ?? []) if(board.guide!=='inherit') lessonPaths.delete(board.path);
  const extra = publicResources(vault.resources ?? [], resourcePaths, approved, lessonPaths,media);
  if(design?.boards?.some(b=>b.steps)) {
    const sources=new Map<string,boolean>();
    for(const n of notes) if(!unlisted.has(n.id)) sources.set(n.id,false);
    for(const m of media) if(!hiddenMedia.has(m.id)) sources.set(m.id,m.mime==='application/pdf');
    for(const p of resourcePaths) if(!hiddenFiles.has(p) && /\.base$/i.test(p)) sources.set(p,false);
    design.boards=design.boards.map(({steps,...details})=>{
      if(!steps || !lessonPaths.has(details.path)) return details;
      const resource=extra.find(f=>f.path===details.path);
      if(!resource) throw Error('Missing board');
      return {...details,steps:publicSteps(steps,resource,sources)};
    });
  }
  const listedNotes=notes.filter(n=>!unlisted.has(n.id));
  const order=vault.order && treeIndex([...listedNotes.map(n=>n.path),
    ...media.filter(m=>!hiddenMedia.has(m.id)).map(mediaPath),...resourcePaths.filter(p=>!hiddenFiles.has(p))],[],vault.order).flat;
  // Newly listed notes share the next publication date. Keep private edit
  // timestamps out of the snapshot and preserve Explorer order for navigation.
  const since=(id:string)=>vault.listedSince?.[id]?.getTime()??Number.MAX_SAFE_INTEGER;
  const recentNotes=listedNotes.map(n=>n.id).sort((a,b)=>since(b)-since(a)).slice(0,6);
  const reordered=recentNotes.some((id,i)=>listedNotes[i].id!==id);
  return { title, theme, ...(order&&{order}),...(reordered&&{recentNotes}),notes:publishedNotes,media:media.map(file=>hiddenMedia.has(file.id)?{...file,unlisted:true}:file),
    ...(vault.settings.authorReader?.sources.length && {authorReader:vault.settings.authorReader}),
    ...(design?.rss && {rssPath:`/s/${vault.publicSlug ?? vault.settings.slug}/rss.xml`}),
    ...(design && { design }), ...(extra.length && { resources: extra.map(file=>hiddenFiles.has(file.path)?{...file,unlisted:true}:file) }) };
}
