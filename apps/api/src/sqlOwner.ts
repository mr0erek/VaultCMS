import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { authorize,deviceLimit,idleMs,lifetimeMs,seenIntervalMs,sessionData,
  type Actor,type OwnerSession,type OwnerStore } from './ownerAccess.js';
import { digest } from './proof.js';
import type { Database } from './sqlNotes.js';

// Disposable private SQLite/D1 compatibility tests only. The public Worker
// must never have access to this database. No production bootstrap or switch.
export const ownerSchema=[
  `CREATE TABLE private_owner (
    slot INTEGER PRIMARY KEY CHECK(slot=1), id TEXT UNIQUE NOT NULL,
    state TEXT NOT NULL CHECK(state IN ('active','disabled','migrating','restoring')),
    email TEXT NOT NULL, password_hash TEXT NOT NULL, login_digest TEXT NOT NULL,
    encrypted TEXT NOT NULL, step INTEGER NOT NULL CHECK(step>=0),
    backup TEXT NOT NULL CHECK(json_type(backup)='array' AND json_array_length(backup)<=8),
    version INTEGER NOT NULL CHECK(version>=0), theme TEXT CHECK(theme IN ('system','light','dark')),
    devices TEXT NOT NULL DEFAULT '[]'
      CHECK(json_type(devices)='array' AND json_array_length(devices)<=${deviceLimit})
  ) STRICT`,
  `CREATE TABLE private_events (owner TEXT NOT NULL, event TEXT NOT NULL, at INTEGER NOT NULL) STRICT`,
  `CREATE INDEX private_event_time ON private_events(at)`,
  `CREATE TABLE private_limits (key TEXT PRIMARY KEY, count INTEGER NOT NULL, expires INTEGER NOT NULL) STRICT`,
  `CREATE INDEX private_limit_expiry ON private_limits(expires)`,
  // A denied write must abort its entire D1 batch. This table stays empty:
  // the guard selects no rows on success and violates the check on denial.
  `CREATE TABLE private_write_guard (denied INTEGER NOT NULL CHECK(denied=0)) STRICT`,
];

const version=z.int().nonnegative();
const hash=z.string().regex(/^[0-9a-f]{64}$/);
const id=z.string().regex(/^[0-9a-f]{24}$/);
const address=z.object({id,loginDigest:hash});
const login=z.object({id,version,passwordHash:z.string().regex(/^[0-9a-f]{32}:[0-9a-f]{128}$/),
  encrypted:z.string().min(1),step:version,backup:z.string()});
const profile=z.object({email:z.string(),theme:z.enum(['system','dark','light']).nullable(),seen:z.int()});
const date=z.int().positive().transform(ms=>new Date(ms));
const devices=z.array(z.object({id:z.uuid(),version,label:z.string(),started:date,lastSeen:date})).max(deviceLimit);
const events=z.array(z.object({event:z.string(),at:date})).max(10);
const active=`state='active' AND length(encrypted)>0 AND length(login_digest)=64`;
// Locate the requesting device in the same statement as each change. A
// concurrent eviction or logout must never redirect a stale array index.
const device=`SELECT fullkey FROM json_each(devices) WHERE value->>'id'=? AND value->>'version'=version
  AND json_type(value,'$.started')='integer' AND json_type(value,'$.lastSeen')='integer'
  AND value->>'started'>? AND value->>'lastSeen'>?`;
const allowed=`${active} AND id=? AND version=? AND EXISTS(${device})`;
const bounds=(actor:Actor,now:Date)=>[actor.deviceId,+now-lifetimeMs,+now-idleMs] as const;
const scope=(actor:Actor,now:Date)=>[actor.userId,actor.version,...bounds(actor,now)] as const;
type Value=string|number;

export class AccessChanged extends Error {}

// Bind every statement in one private request to the same authenticated
// owner and device. The transport checks Origin and CSRF before enabling
// writes. Recheck membership, session lifetime and revocation in the same
// transaction as the content change, including after slow request bodies.
export function sessionDatabase(db:Database,actor:OwnerSession,handle:string,writable:boolean,workspace?:string):Database {
  const now=`CAST(unixepoch('subsec')*1000 AS INTEGER)`;
  const valid=`EXISTS(SELECT 1 FROM private_owner o,json_each(o.devices) d
    WHERE ${active} AND o.id=? AND o.version=? AND d.value->>'version'=o.version
    AND json_type(d.value,'$.started')='integer' AND json_type(d.value,'$.lastSeen')='integer'
    AND d.value->>'id'=? AND d.value->>'started'=? AND d.value->>'started'>${now}-${lifetimeMs}
    AND d.value->>'lastSeen'>${now}-${idleMs} AND d.value->>'$.session.hash'=? AND d.value->>'$.session.csrf'=?
    ${workspace?'AND EXISTS(SELECT 1 FROM private_workspaces w WHERE w.id=? AND w.owner=o.id)':''})`;
  const args=[actor.userId,actor.version,actor.deviceId,actor.issuedAt,digest(handle),actor.csrf,...(workspace?[workspace]:[])];
  const check=()=>db.prepare(`SELECT ${valid} AS allowed`).bind(...args);
  type Statement=ReturnType<Database['prepare']>;
  const originals=new WeakMap<Statement,{raw:Statement;write:boolean}>();
  function wrap(raw:Statement,write:boolean):Statement {
    const statement:Statement={
      bind:(...params)=>wrap(raw.bind(...params),write),
      async all(){return (await scoped.batch([statement]))[0];},
    };
    originals.set(statement,{raw,write});
    return statement;
  }
  const scoped:Database={
    prepare(sql) {
      const write=!/^\s*SELECT\b/i.test(sql);
      if(write && !writable) throw new AccessChanged();
      return wrap(db.prepare(sql),write);
    },
    async batch(statements) {
      let writes=false;
      const raw=statements.map(statement=>{
        const item=originals.get(statement);
        if(!item) throw new AccessChanged();
        writes||=item.write;
        return item.raw;
      });
      const guard=writes?db.prepare(`INSERT INTO private_write_guard(denied) SELECT 1 WHERE NOT ${valid}`).bind(...args):check();
      try {
        const [access,...results]=await db.batch([guard,...raw]);
        if(!access.success || (!writes && access.results[0]?.allowed!==1)) throw new AccessChanged();
        if(results.length!==raw.length || results.some(r=>!r.success)) throw Error('Private database unavailable.');
        return results;
      } catch(error) {
        if(writes && (await check().all()).results[0]?.allowed!==1) throw new AccessChanged();
        throw error;
      }
    },
  };
  return scoped;
}

export function sqlOwner(db:Database) {
  async function one(sql:string,...args:Value[]) {
    const result=await db.prepare(sql).bind(...args).all();
    if(!result.success || result.results.length>1) throw Error('Private account unavailable.');
    return result.results[0];
  }
  async function update(set:string,actor:Actor,now:Date,...args:Value[]) {
    return !!await one(`UPDATE private_owner SET ${set} WHERE ${allowed} RETURNING id`,...args,...scope(actor,now));
  }
  const store:OwnerStore={
    async address() {
      const row=await one(`SELECT id,login_digest AS loginDigest FROM private_owner WHERE ${active}`);
      return row?address.parse(row):null;
    },
    async login(email,loginDigest) {
      const row=await one(`SELECT id,version,password_hash AS passwordHash,encrypted,step,backup
        FROM private_owner WHERE ${active} AND email=? AND login_digest=?`,email,loginDigest);
      if(!row) return null;
      const {encrypted,step,backup,...record}=login.parse(row);
      return {...record,mfa:{encrypted,step,backup:hash.array().max(8).parse(JSON.parse(backup))}};
    },
    async claim(record,factor,item) {
      const device=JSON.stringify({...item,started:+item.started,lastSeen:+item.lastSeen});
      const append=`devices=json_insert(CASE WHEN json_array_length(devices)>=${deviceLimit}
        THEN json_remove(devices,'$[0]') ELSE devices END,'$[#]',json(?))`;
      const owner=`${active} AND id=? AND version=? AND encrypted=?`;
      const args=[device,record.id,record.version,record.mfa.encrypted];
      if('step' in factor) return !!await one(`UPDATE private_owner SET step=?,${append}
        WHERE ${owner} AND step<? RETURNING id`,factor.step,...args,factor.step);
      const code=`SELECT fullkey FROM json_each(backup) WHERE value=?`;
      return !!await one(`UPDATE private_owner SET backup=json_remove(backup,(${code})),${append}
        WHERE ${owner} AND EXISTS(${code}) RETURNING id`,factor.backup,...args,factor.backup);
    },
    async current(actor,now) {
      const row=await one(`SELECT email,theme,json_extract(devices,(${device})||'.lastSeen') AS seen
        FROM private_owner WHERE ${allowed}`,...bounds(actor,now),...scope(actor,now));
      if(!row) return null;
      const {email,theme,seen}=profile.parse(row);
      if(+now-seen>=seenIntervalMs) {
        const path=`(${device})||'.lastSeen'`;
        // SQLite can bind a JS number as REAL. Keep the millisecond value an
        // integer in JSON so the next authorization accepts the refreshed device.
        if(!await update(`devices=json_set(devices,${path},max(json_extract(devices,${path}),CAST(? AS INTEGER)))`,
          actor,now,...bounds(actor,now),...bounds(actor,now),+now)) return null;
      }
      return {email,theme:theme??undefined};
    },
    async security(actor,now) {
      const row=await one(`SELECT devices,json_array_length(backup) AS remaining,
        (SELECT json_group_array(json_object('event',event,'at',at)) FROM
          (SELECT event,at FROM private_events WHERE owner=? AND at>? ORDER BY at DESC,rowid DESC LIMIT 10)) AS recent
        FROM private_owner WHERE ${allowed}`,actor.userId,+now-30*idleMs,...scope(actor,now));
      return row?{devices:devices.parse(JSON.parse(String(row.devices))),remaining:version.parse(row.remaining),
        recent:events.parse(JSON.parse(String(row.recent)))}:null;
    },
    async revoke(actor,target,now) {
      const match=`SELECT fullkey FROM json_each(devices) WHERE value->>'id'=? AND value->>'version'=version`;
      return !!await one(`UPDATE private_owner SET devices=json_remove(devices,(${match}))
        WHERE ${allowed} AND EXISTS(${match}) RETURNING id`,target,...scope(actor,now),target);
    },
    revokeAll:(actor,now)=>update(`version=version+1,devices='[]'`,actor,now),
    appearance:(actor,theme,now)=>update('theme=?',actor,now,theme),
    async audit(owner,event) {
      const now=Date.now();
      const results=await db.batch([
        db.prepare('DELETE FROM private_events WHERE at<=?').bind(now-30*idleMs),
        db.prepare('INSERT INTO private_events(owner,event,at) VALUES(?,?,?)').bind(owner,event,now),
      ]);
      if(results.some(r=>!r.success)) throw Error('Private audit unavailable.');
    },
    async count(key,expires) {
      const [cleanup,result]=await db.batch([
        db.prepare('DELETE FROM private_limits WHERE expires<=?').bind(Date.now()),
        db.prepare(`INSERT INTO private_limits(key,count,expires) VALUES(?,1,?)
          ON CONFLICT(key) DO UPDATE SET count=count+1 RETURNING count`).bind(key,+expires),
      ]);
      if(!cleanup.success || !result.success) throw Error('Rate limiter unavailable.');
      return z.int().positive().parse(result.results[0]?.count);
    },
  };

  // A handle is issued once per sign-in. Only its digest and CSRF token are
  // stored on the device so revocation also removes the session atomically.
  async function bindSession(session:OwnerSession,now=new Date()) {
    if(!sessionData(session,now)) return null;
    const handle=randomBytes(32).toString('base64url');
    const path=`(${device})`;
    const data=JSON.stringify({hash:digest(handle),csrf:session.csrf});
    const args=bounds(session,now);
    const bound=await one(`UPDATE private_owner SET devices=json_set(devices,${path}||'.session',json(?))
      WHERE ${allowed} AND json_type(devices,${path}||'.session') IS NULL
        AND json_extract(devices,${path}||'.started')=? RETURNING id`,
      ...args,data,...scope(session,now),...args,...args,session.issuedAt);
    return bound?handle:null;
  }
  async function resume(handle:string,now=new Date()) {
    if(!/^[\w-]{43}$/.test(handle)) return null;
    const row=await one(`SELECT o.id AS userId,o.version,d.value->>'id' AS deviceId,
      d.value->>'started' AS issuedAt,d.value->>'$.session.csrf' AS csrf
      FROM private_owner o,json_each(o.devices) d WHERE ${active}
      AND d.value->>'version'=o.version AND d.value->>'$.session.hash'=?`,digest(handle));
    return row?authorize(store,row,now):null;
  }
  return {...store,bindSession,resume};
}
