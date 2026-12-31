import {useEffect,useState} from 'react';
import {request,errorMessage,siteLink,type ReaderSource,type StudioSettings,type Vault} from './api';

export default function StudioFeeds({settings,vault,endpoint,update,address}:{
  settings:StudioSettings; vault:Vault; endpoint:string; update:(next:StudioSettings)=>void; address:()=>void;
}) {
  const [available,setAvailable]=useState<{sources:ReaderSource[];excluded:number}>();
  const [error,fail]=useState('');
  const [refresh,reload]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    fail('');setAvailable(undefined);
    request<NonNullable<typeof available>>(endpoint+'/feed-choices',{signal:controller.signal})
      .then(setAvailable).catch(e=>{if(!controller.signal.aborted)fail(errorMessage(e));});
    return ()=>controller.abort();
  },[endpoint,refresh]);
  const slug=vault.publicSlug||settings.slug;
  const reader=settings.authorReader;
  const selected=reader?.sources??[];
  function change(sources:ReaderSource[]) {
    if(reader) update({...settings,authorReader:{...reader,sources}});
  }
  const choices=new Map(available?.sources.map(s=>[s.url,s]));
  const urls=new Set([...selected.map(s=>s.url),...choices.keys()]);
  return <>
    <strong>Subscribe to this site</strong>
    <small>Offer a separate RSS feed of your listed notes. Subscribers may retain copies after removal.</small>
    <label className="check"><input type="checkbox" disabled={!slug} checked={!!settings.design?.rss}
      onChange={e=>update({...settings,design:{...settings.design,rss:e.target.checked}})}/>Publish RSS feed</label>
    {slug?<small>{siteLink(vault.id,slug)}/rss.xml</small>:<button className="secondary" onClick={address}>Choose a site address</button>}
    <strong>Author’s RSS Reader</strong>
    <label className="check"><input type="checkbox" checked={!!reader}
      onChange={e=>update({...settings,authorReader:e.target.checked?{title:'Author’s RSS Reader',sources:[]}:undefined})}/>
      Show my selected feeds publicly</label>
    <small>Only select public URLs. Visitors can download them as OPML. Check each source and its excerpts before publishing. Inbox refreshes never update the website automatically.</small>
    {reader && <>
      <label>Collection name<input maxLength={80} value={reader.title} onChange={e=>update({...settings,authorReader:{...reader,title:e.target.value}})}/></label>
      <button className="secondary" onClick={()=>reload(n=>n+1)}>Reload sources</button>
      {error?<p role="alert">{error}</p>:!available?<small>Loading sources…</small>:<>
        {!!available.excluded && <small>{available.excluded} {available.excluded===1?'source':'sources'} excluded by the public URL checks.</small>}
        {!available.sources.length && <small>Add eligible public subscriptions in Dashboard → RSS Reader.</small>}
        <small>{selected.length} selected · Up to five recent links per source. Removing a subscription from your inbox does not remove a saved public selection.</small>
        {[...urls].map(url=>{
          const saved=selected.find(s=>s.url===url),current=choices.get(url),source=saved??current!;
          const changed=saved&&current&&JSON.stringify(saved)!==JSON.stringify(current);
          return <div className="studio-address" key={url}>
            <label className="check"><input type="checkbox" checked={!!saved}
              onChange={e=>change(e.target.checked?[...selected,source]:selected.filter(s=>s.url!==url))}/>{source.title}</label>
            <small>{url}</small>
            {!current && <small>Saved snapshot · no longer in the inbox</small>}
            <details><summary>Review {source.entries.length} articles</summary>
              {source.entries.map((a,i)=><p key={i}><a href={a.url} target="_blank" rel="noreferrer">{a.title}</a><br/>{a.summary}</p>)}
            </details>
            {changed && <button className="secondary" onClick={()=>change(selected.map(s=>s.url===url?current:s))}>Use latest articles in draft</button>}
          </div>;
        })}
      </>}
    </>}
  </>;
}
