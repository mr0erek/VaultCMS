import { createHash } from 'node:crypto';
import { z } from 'zod';
import { resources } from './publication.js';
import type { Site } from './vaults.js';
import { pathsConflict } from '../../vault-paths.mjs';

export type DocumentFile={path:string;text:string};
export const contentBranch='vaultcms-content';
export const contentLimit=3*1024**2;
export class ContentError extends Error {
  constructor(message:string,readonly status=409){ super(message); }
}
export interface ContentHead {
  head:string;
  ref:string;
  files:DocumentFile[];
}
export interface ContentRepository {
  vaultId:string;
  name:string;
  identity:string;
  read():Promise<ContentHead>;
  commit(base:Pick<ContentHead,'head'|'ref'>,files:DocumentFile[],validate:()=>Promise<void>):Promise<string>;
}

// The same path policy applies to the App, the web editor and Actions builds.
export function checkPaths(paths:string[]) {
  const unique=new Set(paths.map(p=>p.normalize().toLowerCase()));
  if(unique.size!==paths.length || paths.length>350 || paths.some(path=>
    path.length>240 || path.trim()!==path || !/\.(md|markdown|canvas|base)$/i.test(path) ||
    /[\\:*?"<>|\x00-\x1f\x7f]/.test(path) || /(^|\/)session-[^/]+\.(md|markdown)$/i.test(path) ||
    path.split('/').some(p=>!p || /^[._]|[. ]$/.test(p))) || pathsConflict(paths,[]))
    throw new ContentError('Use unique, vault-relative Markdown, Canvas and Base paths under content/. Exclude hidden and private files.');
}

export function documents(input:DocumentFile[]) {
  const files=input.map(({path,text})=>({path,text})).sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
  checkPaths(files.map(f=>f.path));
  const notes=files.filter(f=>/\.md$|\.markdown$/i.test(f.path));
  const extra=files.filter(f=>/\.(base|canvas)$/i.test(f.path));
  if(notes.length>300 || Buffer.byteLength(JSON.stringify(notes))>2*1024**2 ||
    files.some(f=>!z.string().max(256*1024).safeParse(f.text).success || f.text.includes('\0') ||
      Buffer.from(f.text).toString()!==f.text) || !resources.safeParse(extra).success)
    throw new ContentError('Check text encoding, file sizes and document limits in content/.',413);
  return files;
}

export function selectedText(site:Site) {
  return documents([...site.notes,...site.resources??[]]);
}
export function textFingerprint(files:DocumentFile[]) {
  return createHash('sha256').update(JSON.stringify(files)).digest('hex');
}
