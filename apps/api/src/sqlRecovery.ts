import { generateSecret } from 'otplib';
import { validateEditor,type EditorConfig } from './editorHttp.js';
import { digest,enrollFactor,hashPassword,newSlug } from './proof.js';
import type { Database } from './sqlNotes.js';
import { credentials } from './validation.js';

// Offline contract for disposable installations. Neither Worker imports this
// module. There is deliberately no HTTP recovery path or database selector.
const eligible=`slot=1 AND state='active' AND length(login_digest)=64 AND length(encrypted)>0
  AND NOT EXISTS(SELECT 1 FROM private_setup)
  AND NOT EXISTS(SELECT 1 FROM sqlite_schema WHERE name IN ('vaultcms_site','private_rehearsal'))`;
const unavailable=()=>Error('Private SQL owner recovery unavailable.');

export async function prepareRecovery(db:Database,config:EditorConfig) {
  validateEditor(config);
  const {mfaKey}=config;
  const result=await db.prepare(`SELECT id,version FROM private_owner WHERE ${eligible}`).all();
  if(!result.success || result.results.length!==1) throw unavailable();
  const {id,version}=result.results[0];
  if(typeof id!=='string' || !/^[a-f0-9]{24}$/.test(id) || typeof version!=='number' ||
    !Number.isSafeInteger(version+1) || version<1) throw unavailable();
  const match=`${eligible} AND id=? AND version=?`;
  const target=[id,version];
  const next=version+1;
  // Capture the target before collecting a new password or TOTP. Another
  // recovery or a logout-all invalidates this operation. A single batch
  // records the event, replaces one credential and removes every device.
  async function commit(event:string,fields:string,...values:(string|number)[]) {
    try {
      const [logged,updated]=await db.batch([
        db.prepare(`INSERT INTO private_events(owner,event,at)
          SELECT id,?,? FROM private_owner WHERE ${match} RETURNING owner`).bind(event,Date.now(),...target),
        db.prepare(`UPDATE private_owner SET ${fields},devices='[]',version=version+1
          WHERE ${match} RETURNING version`).bind(...values,...target),
      ]);
      if(!logged.success || !updated.success || logged.results[0]?.owner!==id ||
        updated.results[0]?.version!==next) throw unavailable();
    } catch { throw unavailable(); }
  }
  return {
    async rotateAddress() {
      const slug=newSlug();
      await commit('Login address rotated','login_digest=?',digest(slug));
      return slug;
    },
    async resetPassword(password:string,repeat:string) {
      if(password!==repeat || !credentials.shape.password.safeParse(password).success) throw unavailable();
      await commit('Password reset offline','password_hash=?',await hashPassword(password));
    },
    replaceFactor() {
      const secret=generateSecret();
      return {secret,async confirm(code:string) {
        const {mfa,codes}=enrollFactor(mfaKey,id,secret,code);
        await commit('MFA replaced offline','encrypted=?,step=?,backup=?',
          mfa.encrypted,mfa.step,JSON.stringify(mfa.backup));
        return codes;
      }};
    },
  };
}
