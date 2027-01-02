import { createHmac,randomBytes } from 'node:crypto';
import { ScureBase32Plugin } from 'otplib';
import { claimLifetime,claimLimit,complete,factorLimit,setupCookie,setupProof,validClaim } from './enrollment.js';
import { input,json,privateForm,privateHeaders,RequestFailure,uniqueCookie,validateEditor,type EditorConfig } from './editorHttp.js';
import { digest,enrollFactor,hashPassword,InvalidEnrollmentCode,newSlug } from './proof.js';
import { draftSchema,type Database } from './sqlNotes.js';
import { ownerSchema } from './sqlOwner.js';

// Isolated local setup rehearsal only. The normal editor never imports this
// module. Only the offline initializer receives the plaintext operator token.
type Options=EditorConfig & {expires:number;proof:string};
const now="CAST(unixepoch('subsec')*1000 AS INTEGER)";
const schema=[...ownerSchema,...draftSchema];
const tables=schema.flatMap(sql=>sql.match(/^CREATE TABLE (private_\w+)/)?.[1]??[]);
const names=schema.map(sql=>{
  const name=sql.match(/^CREATE (?:TABLE|INDEX) (private_\w+)/)?.[1];
  if(!name) throw Error('Unknown private schema statement.');
  return `'${name}'`;
});
// Recheck all private tables and refuse any unexpected schema object even
// if it arrived after a successful claim. _cf_KV belongs to local D1.
const unexpected=(allowed:string[])=>`EXISTS(SELECT 1 FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*'
  AND name NOT IN (${["'private_setup'","'_cf_KV'",...allowed].join(',')}))`;
const fresh=`NOT ${unexpected(names)} AND `+
  tables.map(table=>`NOT EXISTS(SELECT 1 FROM ${table})`).join(' AND ');
const unavailable=()=>Error('Private SQL enrollment unavailable.');

function binding({origin,publicOrigin,mfaKey,sessionSecret,expires,proof}:Options) {
  return createHmac('sha256',sessionSecret)
    .update(JSON.stringify(['vaultcms-setup-1',origin,publicOrigin,mfaKey,expires,proof])).digest('hex');
}

export async function initializeSetup(db:Database,config:EditorConfig,token:string,expires:number) {
  validateEditor(config);
  const proof=setupProof(token,expires,[config.mfaKey,config.sessionSecret]);
  const options={...config,expires,proof};
  const statements=[
    db.prepare(`CREATE TABLE private_setup (
      slot INTEGER PRIMARY KEY CHECK(slot=1), binding TEXT NOT NULL, expires INTEGER NOT NULL,
      claims INTEGER NOT NULL DEFAULT 0, session TEXT, csrf TEXT, deadline INTEGER,
      remaining INTEGER NOT NULL DEFAULT ${factorLimit}
    ) STRICT`),
    // The slot constraint aborts the whole schema batch on a used database.
    db.prepare(`INSERT INTO private_setup(slot,binding,expires)
      SELECT CASE WHEN ${unexpected([])} OR ?<=${now} THEN -1 ELSE 1 END,?,?`)
      .bind(expires,binding(options),expires),
    ...schema.map(sql=>db.prepare(sql)),
  ];
  const results=await db.batch(statements);
  if(results.length!==statements.length || results.some(r=>!r.success)) throw unavailable();
  return {proof,expires};
}

// Recreate the pending TOTP key across isolates without storing it in SQL.
// The cookie and CSRF value are independent 256-bit random values. Only their
// hashes are stored. The permanent factor uses the normal MFA_KEY encryption.
function pendingSecret(key:string,session:string,csrf:string) {
  const bytes=createHmac('sha256',key).update(`vaultcms-setup-totp-1:${session}:${csrf}`).digest();
  return new ScureBase32Plugin().encode(bytes.subarray(0,20));
}

const status=(value:number)=>new Response(null,{status:value});
function cookie(response:Response,value='',seconds=0) {
  response.headers.set('Set-Cookie',`${setupCookie}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${seconds}`);
  return response;
}

export function sqlSetup(db:Database,options:Options,html:string) {
  validateEditor(options);
  const {origin,proof,expires,sessionSecret,mfaKey}=options;
  if(!/^[a-f0-9]{64}$/.test(proof) || !Number.isSafeInteger(expires)) throw unavailable();
  const key=binding(options);
  const authorized=`binding=? AND expires>${now} AND ${fresh}`;
  const available=`${authorized} AND session IS NULL AND claims<${claimLimit}`;
  const pending=`${authorized} AND session=? AND csrf=? AND deadline>${now}`;
  async function one(sql:string,...values:(number|string)[]) {
    const result=await db.prepare(sql).bind(...values).all();
    if(!result.success || result.results.length>1) throw unavailable();
    return result.results[0];
  }
  async function closed() {
    const exhausted=await one(`SELECT slot FROM private_setup WHERE ${authorized}
      AND session IS NULL AND claims>=${claimLimit}`,key);
    return status(exhausted?429:404);
  }
  async function dispatch(request:Request) {
    const {headers,method}=request;
    const url=new URL(request.url);
    if(Date.now()>=expires || url.origin!==origin || request.url!==origin+url.pathname ||
      (headers.has('Host') && headers.get('Host')!==url.host)) return status(404);
    if(method==='GET' && url.pathname==='/setup')
      return await one(`SELECT slot FROM private_setup WHERE ${available}`,key)?privateForm(html):status(404);
    if(method!=='POST' || !['/setup/claim','/setup/finish'].includes(url.pathname)) return status(404);
    if(headers.get('Origin')!==origin) return status(403);
    const body=await input(request,4);
    if(url.pathname==='/setup/claim') {
      if(!validClaim(body,proof)) {
        const failed=await one(`UPDATE private_setup SET claims=claims+1 WHERE ${available} RETURNING slot`,key);
        return failed?status(403):closed();
      }
      const session=newSlug(),csrf=newSlug();
      const grant=await one(`UPDATE private_setup SET session=?,csrf=?,deadline=min(expires,${now}+${claimLifetime}),
        claims=claims+1 WHERE ${available} RETURNING deadline`,digest(session),digest(csrf),key);
      if(!grant || typeof grant.deadline!=='number') return closed();
      const seconds=Math.floor((grant.deadline-Date.now())/1000);
      if(seconds<1) return status(403);
      const secret=pendingSecret(sessionSecret,session,csrf);
      return cookie(json({secret,csrf,until:grant.deadline,profile:'cloud',uploads:false}),session,seconds);
    }
    const session=uniqueCookie(headers.get('Cookie'),setupCookie),csrf=headers.get('X-CSRF-Token')??'';
    if(![session,csrf].every(v=>/^[\w-]{43}$/.test(v))) return status(403);
    const parsed=complete.safeParse(body);
    if(!parsed.success) return status(400);
    const args=[key,digest(session),digest(csrf)];
    // Reserve each attempt before verifying. Concurrent requests on other
    // isolates share the same five attempts and the same fixed deadline.
    const attempt=await one(`UPDATE private_setup SET remaining=remaining-1
      WHERE ${pending} AND remaining>0 RETURNING remaining`,...args);
    if(!attempt) return status(403);
    const {email,password,code}=parsed.data;
    const id=randomBytes(12).toString('hex');
    let factor;
    try { factor=enrollFactor(mfaKey,id,pendingSecret(sessionSecret,session,csrf),code); }
    catch(error) {
      if(!(error instanceof InvalidEnrollmentCode)) throw error;
      return attempt.remaining===0?cookie(status(429)):json({remaining:attempt.remaining},422);
    }
    const slug=newSlug(),login=digest(slug);
    const {encrypted,step,backup}=factor.mfa;
    // Recheck the original grant, database clock and emptiness after scrypt.
    // Exactly one insert can succeed. Remove the setup row in that batch;
    // a lost response cannot reissue the address or recovery codes.
    const [created,removed]=await db.batch([
      db.prepare(`INSERT INTO private_owner(slot,id,state,email,password_hash,login_digest,encrypted,step,backup,version)
        SELECT 1,?,'active',?,?,?,?,?,?,1 FROM private_setup WHERE ${pending} RETURNING id`)
        .bind(id,email,await hashPassword(password),login,encrypted,step,JSON.stringify(backup),...args),
      db.prepare(`DELETE FROM private_setup WHERE binding=? AND EXISTS(
        SELECT 1 FROM private_owner WHERE id=? AND login_digest=?) RETURNING slot`).bind(key,id,login),
    ]);
    if(!created.success || !removed.success) throw unavailable();
    if(created.results[0]?.id!==id || removed.results[0]?.slot!==1) return cookie(status(403));
    return cookie(json({address:`${origin}/${slug}`,codes:factor.codes},201));
  }
  return async(request:Request)=>{
    try { return privateHeaders(await dispatch(request)); }
    catch(error) { return privateHeaders(status(error instanceof RequestFailure?error.response.status:503)); }
  };
}
