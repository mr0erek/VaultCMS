import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { ObjectId, type Db, type WithId } from 'mongodb';
import { verifySync } from 'otplib';
import { hashPassword } from './auth.js';
import { ensureOwnerIndex, openCollections, type User } from './db.js';
import { credentials } from './validation.js';

export const digest = (value: string) => createHash('sha256').update(value).digest('hex');
export const newSlug = () => randomBytes(32).toString('base64url');
export const activeOwner = { owner: true, migrating: { $exists: false }, restoring: { $exists: false }, disabled: { $ne: true },
  'mfa.encrypted': { $exists: true }, loginDigest: { $exists: true } } as const;

export function matchesSlug(value: unknown, expected?: string) {
  return typeof value === 'string' && /^[\w-]{43}$/.test(value) && !!expected &&
    /^[a-f0-9]{64}$/.test(expected) && timingSafeEqual(Buffer.from(digest(value)), Buffer.from(expected));
}

export function enroll(key: string, id: ObjectId, secret: string, code: string) {
  const result = verifySync({ secret, token: code, epochTolerance: 30 });
  if (!result.valid || !('timeStep' in result)) throw Error('Invalid enrollment code.');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(key, 'hex'), iv);
  cipher.setAAD(id.id);
  const data = Buffer.concat([cipher.update(secret), cipher.final()]);
  const encrypted = Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
  const codes = Array.from({ length: 8 }, () => randomBytes(16).toString('hex'));
  return { codes, mfa: { encrypted, step: result.timeStep, backup: codes.map(digest) } };
}

export function unseal(key: string, user: WithId<User>) {
  const data = Buffer.from(user.mfa!.encrypted, 'base64');
  const cipher = createDecipheriv('aes-256-gcm', Buffer.from(key, 'hex'), data.subarray(0, 12));
  cipher.setAAD(user._id.id);
  cipher.setAuthTag(data.subarray(12, 28));
  return Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString();
}

export async function requireInstallation(db: Db, key: string) {
  const user = await db.collection<User>('users').findOne(activeOwner);
  if (!user) throw Error('Owner unavailable. Run create-admin or migrate-admin offline.');
  try { unseal(key, user); } catch { throw Error('Check MFA_KEY against the installation backup.'); }
  return user._id;
}

export async function createAdmin(db: Db, id: ObjectId, email: string, password: string, mfa: NonNullable<User['mfa']>) {
  const input = credentials.parse({ email, password });
  const slug = newSlug();
  const users = db.collection<User>('users');
  await ensureOwnerIndex(db);
  // An empty filter matches ANY legacy user. Concurrent upserts on an empty
  // collection are serialized by the unique partial index on owner:true.
  const previous = await users.findOneAndUpdate({}, { $setOnInsert: {
    _id: id, owner: true, email: input.email, passwordHash: await hashPassword(password),
    loginDigest: digest(slug), mfa, sessionVersion: 1, devices: [],
  } }, { upsert: true, returnDocument: 'before', projection: { _id: 1 } });
  if (previous) throw Error('Existing users require migration.');
  return slug;
}

export async function recover(db: Db, user: WithId<User>, fields: {passwordHash:string} | {loginDigest:string} | {mfa:NonNullable<User['mfa']>}) {
  const result = await db.collection<User>('users').updateOne({
    ...activeOwner, _id: user._id, sessionVersion: user.sessionVersion,
  }, { $set: { ...fields, devices: [] }, $inc: { sessionVersion: 1 } });
  if (!result.matchedCount) throw Error('Owner changed during recovery.');
  // Old sessions and tokens already fail the version check, even across replicas.
  await db.collection('securityEvents').insertOne({ userId: user._id, at: new Date(),
    event: 'mfa' in fields ? 'MFA replaced by CLI' : 'passwordHash' in fields ? 'Password reset by CLI' : 'Login address rotated' });
}

// Read-only: even creating an index or a TTL policy during inspection could change legacy data.
export async function migrationReport(db: Db, id: ObjectId, publicOrigin: string) {
  const users = await db.collection('users').find({}, { projection: { email: 1, owner: 1, migrating: 1, disabled: 1 } })
    .sort({ _id: 1 }).toArray();
  if (!users.some(u => u._id.equals(id)) || users.some(u => u.owner && (!u.migrating || !u._id.equals(id)))) {
    throw Error('Select a legacy owner or the same unfinished migration.');
  }
  const workspaces = await db.collection('workspaces').find({}, { projection: { ownerId: 1 } }).sort({ _id: 1 }).toArray();
  const owners = new Map(workspaces.map(w => [String(w._id), String(w.ownerId)]));
  const files = db.collection('vaults');
  const sites = [];
  for await (const v of files.find({ 'live.title': { $exists: true } }, {
    projection: { workspaceId: 1, publicSlug: 1, publishedAt: 1, revision: 1 },
  }).sort({ _id: 1 })) {
    const owner = owners.get(String(v.workspaceId)) ?? 'unknown';
    sites.push({ owner, vault: v._id, publishedAt: v.publishedAt, revision: v.revision,
      address: publicOrigin + (v.publicSlug ? `/s/${v.publicSlug}` : `/reader/index.html?site=${v._id}`),
      status: owner === String(id) ? 'remains live' : 'GOES OFFLINE' });
  }
  const report = { database: db.databaseName, selected: id, users, workspaces, sites,
    backends: [...new Set([...await files.distinct('media.backend'),
      ...await db.collection('mediaRemovals').distinct('backend')])].sort(),
    sharedVaults: await files.countDocuments({ 'canvasEditors.0': { $exists: true } }),
    linkedVaults: await files.countDocuments({ 'canvasDevices.0': { $exists: true } }) };
  return { report, confirmation: digest(JSON.stringify(report)) };
}

export async function migrateAdmin(db: Db, id: ObjectId, origin: string, confirmation: string,
  password: string, mfa: NonNullable<User['mfa']>) {
  const passwordHash = await hashPassword(credentials.shape.password.parse(password));
  const slug = newSlug();
  const { report, confirmation: expected } = await migrationReport(db, id, origin);
  if (confirmation !== expected) throw Error('Migration report changed. Review a new dry run.');
  const { users } = await openCollections(db);
  const selected = report.users.find(u => u._id.equals(id))!;
  const lock = await users.updateOne({ _id: id, ...(selected.migrating ?
    { migrating: selected.migrating } : { owner: { $ne: true } }) },
    { $set: { owner: true, migrating: confirmation } });
  if (!lock.matchedCount) throw Error('Another migration is in progress.');
  // Run offline. All cleanup is idempotent; until the final update no account
  // can serve requests. A fresh dry run can resume with this same owner.
  await db.collection('sessions').deleteMany({});
  await db.collection('accountTickets').deleteMany({});
  await db.collection('users').updateMany({}, { $unset: { canvasCode: '' }, $set: { devices: [] } });
  await db.collection('vaults').updateMany({}, { $unset: { canvasEditors: '', canvasDevices: '' },
    $set: { previewed: false, previewDeployment: null } });
  for (const [collection, index] of [['users','canvasCode_1'], ['vaults','canvasEditors.userId_1']]) {
    try { await db.collection(collection).dropIndex(index); }
    catch (err) { if ((err as { code?: number }).code !== 27) throw err; }
  }
  const result = await users.updateOne({ _id: id, owner: true, migrating: confirmation }, {
    $unset: { migrating: '' }, $inc: { sessionVersion: 1 },
    $set: { passwordHash, mfa, loginDigest: digest(slug), disabled: false },
  });
  if (!result.matchedCount) throw Error('Migration did not finish.');
  return slug;
}
