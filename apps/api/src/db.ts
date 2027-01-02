import { MongoServerError, type Db, type ObjectId } from 'mongodb';
import type { ReleaseManifest } from '../../release-manifest.mjs';
import type { Site, Vault } from './vaults.js';
import type { StoredMedia } from './media.js';
import type { Inbox } from './feedInbox.js';
import type { Publication } from './publishing.js';

export interface User {
  owner?: true;
  migrating?: string;
  restoring?: string;
  loginDigest?: string;
  email: string;
  passwordHash: string;
  disabled?: boolean;
  sessionVersion?: number;
  theme?: 'system' | 'light' | 'dark';
  devices?: { id: string; label: string; started: Date; lastSeen: Date; version: number }[];
  mfa?: { encrypted: string; step: number; backup: string[] };
}

export interface Workspace {
  ownerId: ObjectId;
  name: string;
  nameKey: string;
}

export interface Release extends ReleaseManifest {
  workspaceId: ObjectId;
  label: string;
  createdAt: Date;
}

export function ensureOwnerIndex(db:Db) {
  return db.collection<User>('users').createIndex({owner:1},{unique:true,partialFilterExpression:{owner:true}});
}

export async function openCollections(db: Db) {
  const users = db.collection<User>('users');
  const workspaces = db.collection<Workspace>('workspaces');
  const releases = db.collection<Release>('releases');
  const vaults = db.collection<Vault>('vaults');
  const publications=db.collection<Publication>('staticPublications');
  const rssInboxes = db.collection<Inbox & {_id:ObjectId}>('rssInboxes');
  // Keep the private Studio library outside the vault's bounded content and
  // release document. Its _id is the vault id, with one version per library.
  const studioPresets = db.collection<{
    _id:ObjectId; workspaceId:ObjectId; version:number;
    entries:{id:string;name:string;savedAt:Date;settings:Vault['settings']}[];
  }>('studioPresets');
  const deployments = db.collection<{
    workspaceId: ObjectId; vaultId: ObjectId; revision: number; publishedAt: Date; archivedAt: Date; site: Site;
  }>('siteDeployments');
  const limits = db.collection<{ _id: string; expires: Date; count: number }>('requestLimits');
  const events = db.collection<{ userId: ObjectId; event: string; at: Date }>('securityEvents');
  const uploads = db.collection<{ _id: ObjectId; lease: string; expires: Date }>('uploadSlots');
  const removals = db.collection<{ vaultId: ObjectId; fileId: string; backend: StoredMedia['backend']; retryAt: Date }>('mediaRemovals');

  await Promise.all([
    users.createIndex({ email: 1 }, { unique: true }),
    ensureOwnerIndex(db),
    vaults.createIndex({ 'canvasDevices.digest': 1 }, { sparse:true }),
    limits.createIndex({ expires: 1 }, { expireAfterSeconds: 0 }),
    events.createIndex({ at: 1 }, { expireAfterSeconds: 30 * 86400 }),
    events.createIndex({ userId: 1, at: -1 }),
    uploads.createIndex({ expires: 1 }, { expireAfterSeconds: 0 }),
    removals.createIndex({ retryAt: 1 }),
    workspaces.createIndex({ ownerId: 1, nameKey: 1 }, { unique: true }),
    vaults.createIndex({ workspaceId: 1, nameKey: 1 }, { unique: true }),
    vaults.createIndex({ publicSlug: 1 }, { unique: true, sparse: true }),
    deployments.createIndex({ vaultId: 1, revision: -1 }, { unique: true }),
    deployments.createIndex({ archivedAt: 1 }, { expireAfterSeconds: 30 * 86400 }),
    publications.createIndex({vaultId:1,kind:1,createdAt:-1}),
    publications.createIndex({kind:1,projectId:1},{unique:true,partialFilterExpression:{active:true}}),
    releases.createIndex({ workspaceId: 1, fingerprint: 1 }, { unique: true }),
    releases.createIndex({ workspaceId: 1, createdAt: -1, _id: -1 }),
  ]);

  return { users, workspaces, releases, vaults, rssInboxes, studioPresets, deployments, publications, limits, events, uploads, removals };
}

export function isDuplicateKey(error: unknown) {
  return error instanceof MongoServerError && error.code === 11000;
}
