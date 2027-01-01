import { useState } from 'react';
import { errorMessage,request,type NoteFile } from './api';
import { Compare } from './ImportFiles';

type Plan={
  repository:string;branch:string;head:string;fingerprint:string;approval:string;
  changes:(NoteFile & {previous?:string})[];kept:string[];unchanged:number;
  listed:string[];unlisted:string[];hasMedia:boolean;
};

export default function GitHubReview({endpoint,revision,repository,ready,busy,work}:{
  endpoint:string;revision:number;repository:string;ready:boolean;busy:boolean;work:(busy:boolean)=>void;
}) {
  const [plan,setPlan]=useState<Plan>();
  const [replace,confirm]=useState(false);
  const [error,report]=useState('');
  const [notice,tell]=useState('');
  const conflicts=plan?.changes.filter(f=>f.previous!==undefined).length??0;
  async function run(commit:boolean) {
    work(true);report('');tell('');
    try {
      const path=endpoint+'/github';
      if(commit && plan) {
        const saved=await request<{head:string;count:number}>(path,{method:'POST',body:JSON.stringify({
          action:'commit',revision,approval:plan.approval,replace,
        })});
        tell(`Saved ${saved.count} ${saved.count===1?'file':'files'} in commit ${saved.head.slice(0,12)}. Your live sites are unchanged.`);
        setPlan(undefined);
      } else {
        setPlan(await request<Plan>(path,{method:'POST',body:JSON.stringify({action:'compare',revision})}));
      }
    } catch(err) {report(errorMessage(err));setPlan(undefined);}
    finally {work(false);confirm(false);}
  }
  return <>
    <strong>{repository} · vaultcms-content/content/</strong>
    <small>Only selected Markdown, Canvas and Base text goes to this private repository. The export strips frontmatter and private Canvas fields. It excludes attachments, site settings and history. GitHub retains earlier commits.</small>
    <small>To bring remote edits into this vault, open Import files → Compare GitHub files.</small>
    {notice && <p role="status">{notice}</p>}
    {error && <p className="danger" role="alert">{error}</p>}
    {busy && <small role="status">Checking GitHub…</small>}
    {!ready?<small>Preview your current selection in Site Studio first.</small>:<>
      {plan && <>
        <strong>{plan.repository} · {plan.branch} · {plan.head.slice(0,12)}</strong>
        <small>{plan.changes.length} changes · {plan.unchanged} unchanged · {plan.kept.length} other files kept on GitHub</small>
        <code>{plan.fingerprint}</code>
        {!!plan.unlisted.length && <p role="alert">The commit omits visibility settings. Keep these paths unlisted in any separate build: {plan.unlisted.join(', ')}</p>}
        {plan.hasMedia && <p role="alert">Attachments stay in VaultCMS. Check image links and Canvas references before building a text-only site.</p>}
        <details><summary>Selected paths for GitHub Actions</summary>
          <p>The commit leaves website.json alone. To use this selection in a separate Actions build, review these paths, choose a title and edit website.json on the default branch.</p>
          {!plan.listed.some(path=>/\.(md|markdown)$/i.test(path)) && <p role="alert">Actions requires a listed Markdown note.</p>}
          <textarea aria-label="Suggested website.json" readOnly rows={9} value={JSON.stringify({
            title:'My site',listed:plan.listed,unlisted:plan.unlisted,noindex:true,
          },null,2)}/>
        </details>
        {!!plan.kept.length && <details><summary>Files kept on GitHub</summary><pre>{plan.kept.join('\n')}</pre></details>}
        <div className="import-list">{plan.changes.map(({path,text,previous})=><section key={path}>
          <strong>{previous===undefined?'Add':'Replace'} · {path}</strong>
          <Compare file={{path,text}} old={previous===undefined?undefined:{path,text:previous}}/>
        </section>)}</div>
        {!!conflicts && <label className="check"><input type="checkbox" disabled={busy} checked={replace}
          onChange={e=>confirm(e.target.checked)}/>Replace {conflicts} changed GitHub {conflicts===1?'file':'files'} with the reviewed text</label>}
        {!!plan.changes.length && <button disabled={busy || (!!conflicts && !replace)} onClick={()=>void run(true)}>Approve GitHub commit</button>}
      </>}
      <button className="secondary" disabled={busy} onClick={()=>void run(false)}>{plan?'Compare again':'Compare with GitHub'}</button>
    </>}
  </>;
}
