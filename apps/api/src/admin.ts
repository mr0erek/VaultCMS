import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { MongoClient, ObjectId } from 'mongodb';
import { generateSecret } from 'otplib';
import { hashPassword, objectId } from './auth.js';
import { readConfig } from './config.js';
import { activeOwner, createAdmin, digest, enroll, migrateAdmin, migrationReport, newSlug, recover } from './owner.js';
import type { User } from './db.js';
import { credentials } from './validation.js';

async function main() {
  const [command, arg, flag, confirmation, ...extra] = process.argv.slice(2);
  const config = readConfig(process.env);
  const client = new MongoClient(config.mongoUri, { serverSelectionTimeoutMS: 5000 });
  const db = client.db(config.database);
  let hidden = false;
  const output = new Writable({ write(data, _, done) { if (!hidden) process.stdout.write(data); done(); } });
  const prompt = createInterface({ input: process.stdin, output, terminal: !!process.stdin.isTTY, historySize:0 });
  const ask = async (label: string) => {
    process.stdout.write(`${label}: `);
    hidden = true;
    try { return await prompt.question(''); }
    finally { hidden = false; process.stdout.write('\n'); }
  };
  async function password() {
    const value = await ask('New password (12–128 characters)');
    if (value !== await ask('Repeat password')) throw Error();
    return credentials.shape.password.parse(value);
  }
  try {
    if (extra.length || (command !== 'migrate-admin' && arg)) throw Error();
    const users = db.collection<User>('users');
    const migrating = command === 'migrate-admin';
    const owner = await users.findOne(activeOwner);
    const id = migrating ? objectId(arg) : command === 'create-admin' ? new ObjectId() : owner?._id;
    if (!id) throw Error();
    if (migrating) {
      const dry = await migrationReport(db, id, config.publicOrigin);
      console.log(JSON.stringify(dry, null, 2));
      if (!flag) return;
      if (flag !== '--confirm' || confirmation !== dry.confirmation ||
        await ask('Writers stopped and backup verified? Type MIGRATE') !== 'MIGRATE') throw Error();
    }
    if (command === 'create-admin' && await users.findOne({}, { projection: { _id: 1 } })) {
      console.error('Existing users detected. Review migrate-admin instead.');
      throw Error();
    }
    let slug: string | undefined;
    if (command === 'rotate-login-slug') {
      slug = newSlug();
      await recover(db, owner!, { loginDigest: digest(slug) });
    } else if (command === 'reset-password') {
      await recover(db, owner!, { passwordHash: await hashPassword(await password()) });
    } else if (command === 'reset-mfa' || command === 'create-admin' || migrating) {
      const email = command === 'create-admin' ? credentials.shape.email.parse(await ask('Owner email')) : '';
      const value = command === 'reset-mfa' ? '' : await password();
      const secret = generateSecret();
      console.log(`Authenticator setup key: ${secret}`);
      const { mfa, codes } = enroll(config.mfaKey, id, secret, await ask('Six-digit code'));
      if (migrating) slug = await migrateAdmin(db, id, config.publicOrigin, confirmation, value, mfa);
      else if (command === 'create-admin') slug = await createAdmin(db, id, email, value, mfa);
      else await recover(db, owner!, { mfa });
      console.log('Save these one-use recovery codes offline:\n' + codes.join('\n'));
    } else throw Error();
    if (slug) console.log(`Private login (shown once): ${config.origin}/${slug}`);
    console.log('Owner credentials updated. Use a fresh authenticator code to sign in.');
  } finally {
    prompt.close();
    await client.close();
  }
}
main().catch(() => {
  console.error('Owner command failed. Check configuration, credentials and migration selection. No secrets logged.');
  process.exitCode = 1;
});
