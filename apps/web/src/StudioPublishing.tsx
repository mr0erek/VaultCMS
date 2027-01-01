import { useEffect, useState } from 'react';
import { Download, Globe, RefreshCw } from 'lucide-react';
import { downloadSite, errorMessage, formatBytes, request } from './api';
import { Modal } from './Picker';
import GitHubReview from './GitHubReview';

const names={zip:'Static ZIP',vercel:'Vercel · ZIP',netlify:'Netlify · ZIP',render:'Render Static Site · ZIP',
  pages:'Cloudflare Pages',workers:'Workers Static Assets',d1:'Cloudflare Worker + D1'};
const instructions={
  zip:'Extract the ZIP and serve the folder over HTTPS.',
  vercel:'Extract the ZIP. Deploy the project root with vercel.json and its public folder to a dedicated Vercel project.',
  netlify:'Extract the ZIP. Drop the folder with index.html and _headers into Netlify’s manual deploy screen.',
  render:'Extract into a new site-only repository. Use render.yaml in an isolated workspace with no existing vaultcms-reader service.',
};
const isDownload=(kind:string):kind is keyof typeof instructions=>Object.hasOwn(instructions,kind);
type Kind=keyof typeof names;
type RecordItem={
  _id:string;kind:Kind;origin:string;revision:number;status:string;active:boolean;createdAt:string;
  fingerprint:string;restorable:boolean;withdraw:boolean;
};
type Overview={destinations:Kind[];history:RecordItem[]};
type Selection={kind:Kind;revision:number;restore?:string;withdraw?:true};
type Review={
  approval:string;fingerprint:string;bytes:number;origin?:string;address?:string;content?:string;
  config?:{name:string;text:string};
  files:{name:string;size:number;checksum:string}[];
};

export default function StudioPublishing({endpoint,revision,ready,close,github}:{
  endpoint:string;revision:number;ready:boolean;close:()=>void;github?:string;
}) {
  const path=endpoint+'/publishing';
  const [overview,setOverview]=useState<Overview>();
  const [kind,select]=useState<Kind|'github'>('zip');
  const [review,setReview]=useState<(Review & Selection)>();
  const [busy,work]=useState(false);
  const [error,report]=useState('');
  const [notice,tell]=useState('');
  useEffect(()=>{
    const controller=new AbortController();
    request<Overview>(path,{signal:controller.signal}).then(setOverview).catch(err=>{
      if(!controller.signal.aborted) report(errorMessage(err));
    });
    return ()=>controller.abort();
  },[path]);
  const history=overview?.history.filter(item=>item.kind===kind)??[];
  const active=history.find(item=>item.active);
  const configured=isDownload(kind)||kind==='github'||overview?.destinations.includes(kind);
  async function run(action:()=>Promise<void>) {
    work(true);report('');tell('');
    try { await action(); }
    catch(err) {report(errorMessage(err));setReview(undefined);}
    finally {
      try {setOverview(await request<Overview>(path));}
      catch {report('Deployment history unavailable. Reopen this window to check the status.');}
      work(false);
    }
  }
  function prepare(extra:Partial<Selection>={}) {
    if(kind==='github') return;
    const input={kind,revision,...extra};
    void run(async()=>{
      const data=await request<Review>(path,{method:'POST',body:JSON.stringify(input)});
      setReview({...input,...data});
    });
  }
  function approve({approval,kind,revision,restore,withdraw,fingerprint}:Review & Selection) {
    void run(async()=>{
      const body=JSON.stringify({approval,kind,revision,restore,withdraw});
      if(isDownload(kind)) {
        await downloadSite(path,body,fingerprint,kind);
        tell('Download started. '+instructions[kind]);
      } else {
        await request(path,{method:'POST',body});
        tell('Request submitted. Check the deployment status below.');
      }
      setReview(undefined);
    });
  }
  return <Modal title="Static sites & exports" wide busy={busy} close={close}>
    <div className="static-publishing">
      <label>Destination
        <select disabled={busy || !!review} value={kind} onChange={e=>{select(e.target.value as Kind|'github');tell('');report('');}}>
          {Object.entries(names).map(([id,title])=><option key={id} value={id}>{title}</option>)}
          {github && <option value="github">GitHub · private documents</option>}
        </select>
      </label>
      {error && <p role="alert" className="danger">{error}</p>}
      {busy && kind!=='github' && <small role="status">Checking files and deployment status…</small>}
      {notice && <p role="status">{notice}</p>}
      {kind==='github'?<GitHubReview {...{endpoint,revision,ready,busy,work}} repository={github!}/>:review ? <>
        <strong>{review.withdraw?'Take this site offline':review.restore?'Restore an earlier snapshot':'Review package'}{review.origin && ` · ${review.address??review.origin}`}</strong>
        <small>{review.files.length} {review.files.length===1?'file':'files'} · {formatBytes(review.bytes)} · SHA-256</small>
        <code>{review.fingerprint}</code>
        {review.withdraw ? <p>{kind==='d1'?'Remove the D1 snapshot. The reader will return 404.':'Replace the live site with an offline page.'} Third-party copies and cached pages can remain accessible.</p>
          : <p>Publishing exposes all selected text, settings, paths and attachments, including unlisted files. Check the contents before approving.</p>}
        {review.content && <details open={!!review.restore}><summary>Exact public content</summary>
          <pre>{JSON.stringify(JSON.parse(review.content),null,2)}</pre></details>}
        {review.config && <details><summary>Hosting configuration · {review.config.name}</summary>
          <pre>{review.config.text}</pre></details>}
        <details><summary>Files and checksums</summary><pre>{review.files.map(f=>`${f.name} · ${formatBytes(f.size)}\n${f.checksum}`).join('\n\n')}</pre></details>
        <div className="actions">
          <button className="secondary" disabled={busy} onClick={()=>setReview(undefined)}>Back</button>
          <button disabled={busy} onClick={()=>approve(review)}>{isDownload(kind)?<><Download/>Approve &amp; download ZIP</>:
            review.withdraw?'Confirm withdrawal':review.restore?'Approve & restore':'Approve & publish'}</button>
        </div>
      </> : <>
        <small>Independent of your VaultCMS server site. Unpublishing on the server leaves external sites online.</small>
        {kind==='d1' && <small>Experimental text-only reader · 1 MiB maximum. Publishes reviewed JSON to a separately installed Worker with clean links, RSS and sitemap support.</small>}
        {isDownload(kind) && <small>{instructions[kind]} Downloading does not deploy the site. ZIPs omit RSS and sitemap. VaultCMS cannot revoke downloaded copies.</small>}
        {overview && !configured && <p>Connect a dedicated {names[kind]} site to this vault in the server configuration. See SELF-HOSTING.md.</p>}
        {configured && !ready && <small>Use Preview website on your current selection to prepare a new package.</small>}
        {configured && ready && !active && <button disabled={busy} onClick={()=>prepare()}><Globe/>Review package</button>}
        {active && <><p>{active.status==='cleanup'?'The new site is live. Earlier deployment URLs may still be accessible.':'Cloudflare has not yet confirmed the result.'}</p>
          <button className="secondary" disabled={busy || !configured} onClick={()=>void run(async()=>{
            await request(path+'/refresh',{method:'POST',body:JSON.stringify({kind})});
          })}><RefreshCw/>Refresh status</button></>}
        {history.map(item=><section key={item._id}>
          <strong>{item.status} · {item.withdraw?'Withdrawal':`Revision ${item.revision}`}</strong>
          <a href={item.origin} target="_blank" rel="noreferrer">{item.origin}</a>
          <small>{new Date(item.createdAt).toLocaleString()} · {item.fingerprint.slice(0,12)}</small>
          {configured && !active && item.status==='live' &&
            <button disabled={busy} className="plain danger" onClick={()=>prepare({withdraw:true})}>Review withdrawal</button>}
          {configured && !active && item.status==='replaced' && item.restorable &&
            <button disabled={busy} className="secondary" onClick={()=>prepare({restore:item._id})}>Review rollback</button>}
        </section>)}
      </>}
    </div>
  </Modal>;
}
