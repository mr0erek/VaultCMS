import { MongoServerError, type Db, type ObjectId } from 'mongodb';
import type { ReleaseManifest } from '../../release-manifest.mjs';
import type { Vault } from './vaults.js';

export interface User {
  email: string;
  passwordHash: string;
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

export async function openCollections(db: Db) {
  const users = db.collection<User>('users');
  const workspaces = db.collection<Workspace>('workspaces');
  const releases = db.collection<Release>('releases');
  const vaults = db.collection<Vault>('vaults');

  await Promise.all([
    users.createIndex({ email: 1 }, { unique: true }),
    workspaces.createIndex({ ownerId: 1, nameKey: 1 }, { unique: true }),
    vaults.createIndex({ workspaceId: 1, nameKey: 1 }, { unique: true }),
    releases.createIndex({ workspaceId: 1, fingerprint: 1 }, { unique: true }),
    releases.createIndex({ workspaceId: 1, createdAt: -1, _id: -1 }),
  ]);

  return { users, workspaces, releases, vaults };
}

export function isDuplicateKey(error: unknown) {
  return error instanceof MongoServerError && error.code === 11000;
}
