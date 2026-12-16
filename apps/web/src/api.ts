import type { ReleaseManifest } from '../../release-manifest.mjs';

export interface User {
  email: string;
}

export interface Workspace {
  id: string;
  name: string;
}

export interface NoteFile { path: string; text: string }
export interface Note extends NoteFile { id: string }
export interface Media { id: string; name: string; mime: string; size: number }
export interface StorageInfo {
  backend: 'r2' | 'local' | 'disabled';
  fileLimit: number;
  vaultLimit: number;
  countLimit: number;
}
export interface Site {
  title: string;
  theme: 'midnight' | 'paper' | 'forest';
  notes: Note[];
  media?: Media[];
}
export interface StudioSettings extends Pick<Site, 'theme' | 'title'> { included: string[]; mediaIds?: string[] }
export interface VaultItem {
  id: string;
  name: string;
  updatedAt: string;
  publishedAt: string | null;
  revision: number;
}
export interface TrashedNote { id: string; path: string; savedAt: string }
export interface Revision extends Note { savedAt: string; revision: number }
export interface Vault extends VaultItem {
  notes: Note[]; settings: StudioSettings; trash: TrashedNote[];
  media: Media[]; storage: StorageInfo;
}
export function vaultsPath(workspace: string) {
  return `/workspaces/${workspace}/vaults`;
}

export function siteLink(id: string) {
  return `${location.origin}${location.pathname}#/site/${id}`;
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

export async function request<T>(route: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(`/api/v1${route}`, {
    ...options,
    headers: options.headers ?? (options.body ? { 'Content-Type': 'application/json' } : undefined),
  });
  if (response.status === 204) return undefined as T;

  const isJson = response.headers.get('Content-Type')?.includes('application/json');
  const data = isJson ? await response.json() : null;
  if (!response.ok || !isJson) {
    throw new ApiError(response.status, data?.error ?? 'The VaultCMS API is unavailable.');
  }
  return data as T;
}

export function uploadFile(endpoint: string, revision: number, file: File) {
  const params = new URLSearchParams({ name: file.name, revision: String(revision) });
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
