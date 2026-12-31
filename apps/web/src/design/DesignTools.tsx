import { useEffect, useMemo, useState } from 'react';
import { X, File, FileText, PenLine, Table2, Search, LayoutTemplate, Network, ArrowDown, ArrowRight } from 'lucide-react';
import { components } from '../CanvasChrome';
import { type Board, type Card, type Link } from '../canvasModel';
import { analysis, append, checked, component, describe, graph, layout, proposal, protocol, reference } from './model';
import { NODE_ENVIRONMENTS, NODE_STATUSES, SYSTEM_EDGE_TYPES, SYSTEM_NODE_TYPES, type SystemNodeData, type SystemEdgeData } from './upstream/types';
import { TEMPLATES } from './upstream/templates';
import { BRIEFS } from './upstream/briefs';
import { evaluateChecks } from './upstream/brief-checks';
import { buildPrompt, toDesign } from './upstream/ai-format';
import { diagram, exportBoard } from './export';

export function ComponentFields({ card, edit }: { card: Card; edit: (patch: Partial<Card>) => void }) {
  const data = component(card);
  if (!data) return null;
  function change(patch: Partial<SystemNodeData>) {
    const next = { ...data!, ...patch };
    edit({ architecture: next, ...(card.text === describe(data!) && { text: describe(next) }) });
  }
  return <fieldset><legend>Component</legend>
    <label>Type<select value={data.nodeType} onChange={e => change({ nodeType: e.target.value as SystemNodeData['nodeType'] })}>
      {SYSTEM_NODE_TYPES.map(t => t !== 'group' && <option key={t}>{t}</option>)}</select></label>
    <label>Name<input value={data.label} maxLength={120} onChange={e => change({ label: e.target.value })} /></label>
    <label>Technology stack<input list="tech-options" value={data.techStack.join(',')} onChange={e => change({ techStack: e.target.value.split(',') })} /></label>
    <datalist id="tech-options">{[...new Set(TEMPLATES.flatMap(t=>t.nodes.flatMap(n=>n.data.techStack)))].map(s=><option key={s}>{s}</option>)}</datalist>
    <label>Description<input value={data.description ?? ''} maxLength={1000} onChange={e=>change({description:e.target.value})} /></label>
    <details><summary>Capacity &amp; metadata</summary>
    {(['owner','capacity','story'] as const).map(key => <label key={key}>{key==='story'?'Presentation notes':key}
      <input value={data[key] ?? ''} placeholder={key==='capacity'?'500 req/s per instance':''} maxLength={1000}
        onChange={e => change({ [key]: e.target.value })} /></label>)}
    <label>Instances<input type="number" min={1} max={1000000} value={data.instances ?? ''}
      onChange={e => change({ instances: e.target.value ? Math.max(1,Math.min(1000000,Math.round(+e.target.value))) : undefined })} /></label>
    {(['environment','status'] as const).map(key => <label key={key}>{key}<select value={data[key] ?? ''}
      onChange={e => change({ [key]: e.target.value || undefined })}><option value="">Unspecified</option>
      {(key==='status'?NODE_STATUSES:NODE_ENVIRONMENTS).map(v=><option key={v}>{v}</option>)}</select></label>)}
    </details>
    {card.text !== describe(data) && <button className="secondary" onClick={()=>edit({ text: describe(data) })}>Replace custom text with summary</button>}
  </fieldset>;
}
export function ProtocolFields({ edge, edit }: { edge: Link; edit: (patch: Partial<Link>) => void }) {
  const data = protocol(edge);
  return <>
    <label>Protocol<select value={data?.edgeType ?? ''} onChange={e => {
      const edgeType = e.target.value as SystemEdgeData['edgeType'];
      edit({ protocol: edgeType ? { ...data, edgeType } : undefined,
        label: !edge.label || edge.label === data?.edgeType ? edgeType : edge.label });
    }}><option value="">None</option>{SYSTEM_EDGE_TYPES.map(t => <option key={t}>{t}</option>)}</select></label>
    {data && (['latency','throughput','dataFormat','description'] as const).map(key => <label key={key}>{key}
      <input value={data[key] ?? ''} maxLength={500} placeholder={key==='latency'?'25 ms':key==='throughput'?'120 req/s':''}
        onChange={e => edit({ protocol: { ...data, [key]: e.target.value } })} /></label>)}
  </>;
}

export type Tab = 'Library' | 'Templates' | 'Checks' | 'Practice' | 'Import' | 'Export' | 'Shortcuts';
export type Insert = { file: string } | { architecture: SystemNodeData };
export const dragType = 'application/x-vaultcms-card';
type Props = { board: Board; paths: string[]; tab: Tab; setTab: (tab?: Tab) => void; apply: (next: Board) => void;
  focus: (id: string) => void; insert: (entry: Insert) => void };

export default function DesignTools({ board, paths, tab, setTab, apply, focus, insert }: Props) {
  const [search, filter] = useState('');
  const [practice, choose] = useState(0);
  const [mode, setMode] = useState('Architecture JSON');
  const [input, setInput] = useState('');
  const [request, setRequest] = useState('');
  const [prompt, setPrompt] = useState('');
  const [review, setReview] = useState<{ base: string } & ReturnType<typeof proposal>>();
  const [error, warn] = useState('');
  const [resolution,setResolution]=useState(2);
  const [transparent,setTransparent]=useState(false);
  const [preview,setPreview]=useState('');
  const [copied,setCopied]=useState('');
  useEffect(()=>{
    if (tab!=='Export' || !board.nodes.length) return;
    const url=URL.createObjectURL(diagram(board,resolution,transparent).svg);
    setPreview(url);
    return ()=>URL.revokeObjectURL(url);
  },[board,tab,resolution,transparent]);
  const { nodes, edges } = useMemo(()=>graph(board), [board]);
  const brief = BRIEFS[practice];
  const matches = (s: string) => s.toLowerCase().includes(search.trim().toLowerCase());
  const file = (path: string) => ({ file: path });
  const assets = [
    ['Vault notes',paths.filter(p=>/\.(md|markdown)$/i.test(p)).map(file)],
    ['Handwriting',paths.filter(p=>/\.sdocx$/i.test(p)).map(file)],
    ['Media',paths.filter(p=>!/\.(md|markdown|sdocx|base)$/i.test(p)).map(file)],
    ['Bases',paths.filter(p=>/\.base$/i.test(p)).map(file)],
    ['Components', SYSTEM_NODE_TYPES.filter(t=>t!=='group').map(nodeType =>
      ({ architecture: { nodeType, techStack: [], label: nodeType.replaceAll('-',' ') } }))],
  ] as [string,Insert[]][];
  const groups = assets.map(([title,items])=>({title,items:items.filter(entry=>matches('file' in entry?entry.file:entry.architecture.label))}));
  const templates=TEMPLATES.filter(t=>matches(t.name));
  const showError = (err: unknown) => warn(err instanceof Error ? err.message.slice(0,450) : 'Could not open diagram.');
  function run(fn: () => Board) {
    try { warn(''); apply(checked(fn())); } catch (err) { showError(err); }
  }
  const report = useMemo(()=>tab==='Checks'?analysis({nodes,edges}):undefined,[tab,nodes,edges]);
  return <aside className="design-tools card-controls" aria-label="Canvas tools">
    <div className="row panel-heading"><strong>{tab==='Library'?'Canvas library':tab}</strong><button className="icon" aria-label="Close tools" onClick={()=>setTab()}><X /></button></div>
    <div className="design-tabs">{(['Library','Templates','Checks','Practice','Import','Export','Shortcuts'] as Tab[]).map(t=>
      <button className="plain" key={t} aria-pressed={t===tab} onClick={()=>{warn(''); filter('');setTab(t);}}>{t==='Library'?'Cards':t}</button>)}</div>
    {error && <small role="alert" className="error">{error}</small>}
    {tab==='Shortcuts' && <>
      <strong>Keyboard shortcuts</strong>
      {Object.entries({'Ctrl / ⌘ K':'Commands','/':'Library','V':'Select and move cards','H':'Pan board','F':'Fit selection or board','P':'Present','← / →':'Change slide',
        'Shift R':'Reverse connection','Ctrl / ⌘ G':'Group','Ctrl / ⌘ D':'Duplicate','Ctrl / ⌘ A':'Select all','Ctrl / ⌘ C / V':'Copy / paste',
        'Ctrl / ⌘ Z':'Undo','Ctrl / ⌘ Shift Z':'Redo','Delete':'Remove selection','Esc':'Close','?':'Keyboard shortcuts'})
        .map(([key,value])=><div className="row" key={key}><kbd>{key}</kbd><small>{value}</small></div>)}
    </>}
    {(tab==='Library'||tab==='Templates') && <>
      <div className="library-search"><Search /><input autoFocus={innerWidth>760} placeholder={tab==='Library'?'Search files and components…':'Search templates…'} aria-label="Search library" value={search} onChange={e=>filter(e.target.value)} /></div>
      {tab==='Library' && <>
      <small>Click or drag to add. Obsidian exchange includes file paths and card metadata.</small>
      {groups.map(({title,items})=>!!items.length && <details open key={title+!!search}><summary>{title} <small>{items.length}</small></summary><div className={`asset-list${title==='Components'?' components':''}`}>
        {items.map(entry=>{
          const label = 'file' in entry ? entry.file : entry.architecture.label;
          const Icon='architecture' in entry?components[entry.architecture.nodeType]:title==='Vault notes'?FileText:title==='Handwriting'?PenLine:title==='Bases'?Table2:File;
          return <button key={label} className="secondary" title={label} draggable onDragStart={e=>e.dataTransfer.setData(dragType,JSON.stringify(entry))}
            onClick={()=>insert(entry)}><Icon /><span>{label}</span></button>;
        })}
      </div></details>)}
      </>}
      {!templates.length && (tab==='Templates' || groups.every(g=>!g.items.length)) && <small>No matches. Try a shorter search.</small>}
      {!!templates.length && <section className="template-list">{tab==='Library' && <strong><LayoutTemplate />Templates</strong>}{templates.map(t=>
        <button className="secondary" key={t.id} aria-label={t.name} onClick={()=>run(()=>append(board,t))}>
          <Network /><span>{t.name}<small>{t.description}</small></span>
        </button>)}</section>}
      {!!nodes.length && <><strong>Auto-layout</strong><small>Moves unlocked cards. Group frames stay in place.</small>
      <div className="row">{(['TB','LR'] as const).map(dir=><button key={dir} className="secondary" onClick={()=>run(()=>layout(board,dir))}>{dir==='TB'?<><ArrowDown />Vertical</>:<><ArrowRight />Horizontal</>}</button>)}</div></>}
    </>}
    {report && <>
      <strong>{report.issues.length} design issues</strong>
      {report.issues.map(issue=><button key={issue.id} className="secondary" onClick={()=>focus(issue.nodeId)}>{issue.nodeLabel} {issue.message}</button>)}
      <strong>Capacity &amp; latency</strong><small>Based on entered rates and synchronous paths. Missing times give lower bounds.</small>
      {report.limited && <small>Too many cyclic paths to estimate latency.</small>}
      {nodes.filter(n=>n.type==='system').map(n=><div key={n.id}><button className="plain" onClick={()=>focus(n.id)}>{n.data.label}</button>
        <small> {report.metrics.get(n.id) ?? 'No measurements'}</small></div>)}
    </>}
    {tab==='Practice' && <>
      <select aria-label="Design exercise" value={practice} onChange={e=>choose(+e.target.value)}>{BRIEFS.map((b,i)=><option key={b.id} value={i}>{b.title}</option>)}</select>
      <strong>{brief.summary}</strong>
      {[...brief.requirements,...brief.scale].map(r=><small key={r}>{r}</small>)}
      {evaluateChecks(brief.checks,nodes,edges).map(c=><div key={c.id}>{c.pass?'✓':'○'} {c.label}</div>)}
      <details><summary>Hints</summary>{brief.hints.map(h=><p key={h}>{h}</p>)}</details>
      <button onClick={()=>run(()=>append(board,reference(brief.reference)))}>Add reference solution</button>
    </>}
    {tab==='Import' && <>
      <label>Import format<select value={mode} onChange={e=>{setMode(e.target.value);setReview(undefined);setInput('');warn('');}}>
        <option>Architecture JSON</option><option>Compose</option><option>AI edits</option></select></label>
      {mode==='AI edits' && <>
        <small>Generate a prompt locally, review it for sensitive component details, then use your own assistant. No automatic transmission.</small>
        <input aria-label="Design request" value={request} onChange={e=>setRequest(e.target.value)} placeholder="Add a cache…" />
        <button onClick={()=>setPrompt(buildPrompt(toDesign(nodes,edges),request))}>Prepare prompt</button>
        {prompt && <textarea aria-label="Prompt" readOnly rows={5} value={prompt} onFocus={e=>e.target.select()} />}
      </>}
      <input type="file" aria-label="Load design" accept=".yml,.yaml,.json,.txt" onChange={async e=>{
        const f=e.target.files?.[0]; if (!f) return;
        setReview(undefined);
        if (f.size>262144) return warn('Choose a file under 256 KiB.');
        setInput(await f.text());
      }} />
      <textarea aria-label="Design input" placeholder={mode==='Compose'?'Paste Compose YAML':'Paste architecture JSON'} rows={7} maxLength={262144}
        value={input} onChange={e=>{setInput(e.target.value);setReview(undefined);}} />
      <button disabled={!input.trim()} onClick={()=>{
        try { warn(''); setReview({base:JSON.stringify(board),...proposal(board,input,mode)}); }
        catch(err) { setReview(undefined); showError(err); }
      }}>Review changes</button>
      {review && (review.base!==JSON.stringify(board) ? <small>Board changed. Review again.</small> : <>
        <strong>Result: {review.next.nodes.length} cards · {review.next.edges.length} connections</strong>
        {review.diff && <pre>{JSON.stringify(review.diff,null,2)}</pre>}
        <details open><summary>Review resulting source</summary><pre>{JSON.stringify(review.next,null,2)}</pre></details>
        <button onClick={()=>{run(()=>review.next);setReview(undefined);}}>Apply reviewed changes</button>
      </>)}
    </>}
    {tab==='Export' && <>
      <small>Canvas includes private source metadata. JSON exports the architecture. Diagram exports use card text and paths, excluding linked file contents.</small>
      {!!nodes.length && preview && <img width="100%" alt="Diagram preview" src={preview} />}
      <label>Image scale (up to 4096 px)<select value={resolution} onChange={e=>setResolution(+e.target.value)}>
        {[1,2,3].map(n=><option key={n} value={n}>{n}×</option>)}</select></label>
      <label className="check"><input type="checkbox" style={{width:'auto'}} checked={transparent} onChange={e=>setTransparent(e.target.checked)} />Transparent background</label>
      {['Canvas','JSON','Mermaid','SVG','PNG'].map(f=><div className="row" key={f}>
        <button disabled={!nodes.length} className="secondary" onClick={()=>void exportBoard(board,f,resolution,transparent).catch(showError)}>Download {f}</button>
        <button disabled={!nodes.length || !navigator.clipboard} className="plain" aria-label={`Copy ${f}`}
          onClick={()=>void exportBoard(board,f,resolution,transparent,true).then(()=>setCopied(f)).catch(showError)}>{copied===f?'Copied':'Copy'}</button>
      </div>)}
    </>}
  </aside>;
}
