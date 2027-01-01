import type { ReleaseManifest } from '../../release-manifest.mjs';

export type Theme = 'system' | 'light' | 'dark';
export interface User {
  email: string;
  theme?: Theme;
}

export interface Workspace {
  id: string;
  name: string;
}

export interface NoteFile { path: string; text: string }
export interface Note extends NoteFile { id: string }
export interface Media { id: string; name: string; path?:string; mime: string; size: number }
export interface StorageInfo {
  backend: 'r2' | 's3' | 'local' | 'disabled';
  named?:boolean;
  accountMediaBytes: number;
  fileLimit: number;
  vaultLimit: number;
  countLimit: number;
}
export interface StudioProject {
  id:string; enabled:boolean; title:string; summary:string; type:string; status:string; tags:string[];
  sections:[string,string][]; links:{label:string;url:string}[]; note?:string; board?:string;imageId?:string;
}
export type ShortcutTarget={note:string;kind?:never;target?:never} |
  {kind:'folder'|'tag'|'resource'|'media';target:string;note?:never};
export type Shortcut=ShortcutTarget & {label:string;position:'sidebar'|'header'|'footer';group?:string};
export type HomeBlock={key:string;kind:'folders'|'folder'|'tag'|'pdf'|'button';label:string;target:string};
export type GuideStep={node:string;evidence?:{source:string;label:string;page?:number}};
export interface Design {
  floatingMap?:boolean;mapDepth?:number;mapLeft?:boolean;mapExpanded?:boolean;
  homeBlocks?:HomeBlock[];
  boards?:{path:string;title:string;summary:string;guide:'inherit'|'off'|'cards';steps?:GuideStep[]}[];
  discovery?:'default'|'noindex'|'sitemap';
  rss?:boolean;
  projects?:StudioProject[];
  aliases?:{path:string;label:string;hidden:boolean}[];
  menuMode?:'automatic'|'hybrid'|'manual';
  shortcuts?:Shortcut[];
  featuredNote?:string;customBlock?:{label:string;text:string};
  customBlocks?:{key:string;label:string;text:string}[];
  featuredCanvas?:string;language?:string;
  headlineAccent?:string; tagline?:string; location?:string; credit?:string; faviconId?:string;
  headingFont?:string; codeFont?:string; lineHeight?:number; width?:number; motion?:boolean;
  showMeta?:boolean; diagrams?:boolean; autoGuide?:boolean; homeCanvas?:string;
  links?:{position:'profile'|'sidebar'|'header'|'footer';label:string;url:string}[];
  headline?: string; intro?: string; cover?: boolean; folders?: boolean; tags?: boolean;
  graph?: boolean; about?: boolean; walkthrough?: boolean; metadata?: boolean;
  homeNote?: string; diffNote?: string; font?: string; size?: number; accent?: string;
  coverId?: string; logoId?: string;
  lessons?: boolean; name?: string; role?: string; bio?: string; description?: string; footer?: string;
  palette?: Record<string, string>; sections?: string[]; navigation?: string[];
}
export const themes = {
  dusk: 'Alpine dusk', daylight: 'Daylight', midnight: 'Midnight Cyan', paper: 'Paper', forest: 'Forest',
  'noir-dark': 'Terminal Noir Dark', 'noir-light': 'Terminal Noir Light', synthwave: 'Synthwave',
  contrast: 'High Contrast', system: 'System',
};
export interface Site {
  title: string;
  theme: keyof typeof themes;
  design?: Design;
  notes: (Note & {unlisted?:boolean})[];
  media?: (Media & {unlisted?:boolean})[];
  resources?: (NoteFile & {unlisted?:boolean})[];
}
export type VisibilityRule = {path:string;state:'private'|'published'|'unlisted'};
export type ReaderSource={title:string;url:string;entries:{title:string;url:string;summary:string;date:string}[]};
export interface StudioSettings extends Pick<Site, 'theme' | 'title' | 'design'> {
  authorReader?:{title:string;sources:ReaderSource[]};
  slug?:string;
  unlisted?:string[];
  unlistedResources?:string[];
  unlistedMedia?:string[];
  visibilityRules?:VisibilityRule[];
  included: string[]; mediaIds?: string[]; resourcePaths?: string[];
}
export interface VaultItem {
  publicSlug?:string;
  id: string;
  name: string;
  updatedAt: string;
  publishedAt: string | null;
  revision: number;
}
export interface TrashedNote { id: string; path: string; savedAt: string }
export interface Revision extends Note { savedAt: string; revision: number }
export type SavedItem = { kind: 'search'; name: string; query: string } | { kind: 'collection'; name: string; ids: string[] };
export interface Library { version: number; entries: SavedItem[] }
export interface Vault extends VaultItem {
  github?:string;
  folders?:string[];
  order?:string[];
  livePaths?:string[];
  changedPaths?:string[];
  sharedPaths?:string[];
  draftAvailable?:boolean;
  library: Library;
  favoriteIds?: string[];
  resources?: NoteFile[];
  notes: Note[]; settings: StudioSettings; trash: TrashedNote[];
  media: Media[]; storage: StorageInfo;
}
export function vaultsPath(workspace: string) {
  return `/workspaces/${workspace}/vaults`;
}

let siteOrigin = '', csrf = '';
export function setSiteOrigin(origin:string, token:string) {
  siteOrigin = origin;
  csrf = token;
}
export function siteLink(id: string,slug?:string) {
  return slug ? `${siteOrigin}/s/${encodeURIComponent(slug)}` : `${siteOrigin}/reader/index.html?site=${id}`;
}

export interface Release extends Pick<ReleaseManifest, 'counts' | 'fingerprint'> {
  id: string;
  label: string;
  createdAt: string;
}

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function authenticated(route:string,options:RequestInit) {
  const headers = new Headers(options.headers);
  if (options.body && !headers.has('Content-Type')) headers.set('Content-Type','application/json');
  if (options.method && options.method !== 'GET') headers.set('X-CSRF-Token',csrf);
  const response = await fetch(`/api/v1${route}`, { ...options, headers });
  if (response.status === 401) window.dispatchEvent(new Event('session-expired'));
  return response;
}

export async function downloadSite(route:string,body:string,fingerprint:string,format:string) {
  const response=await authenticated(route,{method:'POST',body});
  if(!response.ok || response.headers.get('Content-Type')!=='application/zip') {
    const data=await response.json().catch(()=>null);
    throw new ApiError(response.status,data?.error??'Could not download the reviewed package.');
  }
  const link=document.createElement('a');
  link.href=URL.createObjectURL(await response.blob());
  link.download=`vaultcms-${format==='zip'?'':format+'-'}${fingerprint.slice(0,12)}.zip`;
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),60000);
}

export async function request<T>(route: string, options: RequestInit = {}): Promise<T> {
  const response=await authenticated(route,options);
  if (response.status === 204) return undefined as T;

  const isJson = response.headers.get('Content-Type')?.includes('application/json');
  const data = isJson ? await response.json() : null;
  if (!response.ok || !isJson) {
    throw new ApiError(response.status, data?.error ?? 'The VaultCMS API is unavailable.');
  }
  return data as T;
}

export function uploadFile(endpoint: string, revision: number, file: File, path?:string,connection?:string) {
  const params = new URLSearchParams({ name: file.name, revision: String(revision) });
  if(path)params.set('path',path);
  if(connection)params.set('connection',connection);
  return request<{ file: Media; revision: number }>(`${endpoint}/media?${params}`, {
    method: 'POST', body: file, headers: { 'Content-Type': 'application/octet-stream' },
  });
}

export const mediaUrl = (endpoint: string, file: Media) => `/api/v1${endpoint}/media/${file.id}`;
export function formatBytes(size: number) {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KiB`;
  return `${+(size / 1024 / 1024).toFixed(1)} MiB`;
}

export function errorMessage(error: unknown) {
  return error instanceof ApiError ? error.message : 'Could not complete the request. Try again.';
}
