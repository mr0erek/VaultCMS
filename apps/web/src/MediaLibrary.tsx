import { useEffect, useRef, useState } from 'react';
import { Download, FileAudio, FileImage, FileText, FileVideo, Paperclip, Search, Trash2, Upload } from 'lucide-react';
import { errorMessage, formatBytes, mediaUrl, request, uploadFile, type Media, type Vault } from './api';
import { MediaPreview } from './MediaPreview';
import { batchLimit, mediaExtensions } from './files';

const kinds={local:'Local storage',s3:'S3',r2:'Cloudflare R2',disabled:'Storage disabled'};
interface Usage {
  used:number;
  locations:Record<string,string>;
  connections:{name:string;kind:'local'|'s3'|'r2';selected:boolean;writable:boolean;used:number;quotaBytes?:number}[];
}

interface Props {
  initialId?:string;
  endpoint: string;
  vault: Vault;
  dropped: File[];
  busy: boolean;
  working: (value: boolean) => void;
  changed: (revision: number, files: Media[]) => void;
  insert?: (file: Media, page?:number) => void;
}

export function MediaLibrary({ endpoint, vault, dropped, busy, working, changed, insert,initialId }: Props) {
  const { media, storage } = vault;
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(initialId??'');
  const [dragging, setDragging] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const used = media.reduce((total, item) => total + item.size, 0);
  const visible = media.filter((file) => file.name.toLowerCase().includes(query.toLowerCase().trim()));
  const active = visible.find((file) => file.id === selected) ?? visible[0];
  const disabled = storage.backend === 'disabled';
  const [usage,showUsage]=useState<Usage>();
  const [connection,choose]=useState('');
  const [unavailable,failed]=useState(false);
  const targets=usage?.connections.filter(item=>item.writable)??[];
  const target=targets.find(item=>connection?item.name===connection:item.selected);
  useEffect(()=>{
    if(!storage.named || busy) return;
    const controller=new AbortController();
    request<Usage>(endpoint+'/media',{signal:controller.signal}).then(data=>{
      if(!controller.signal.aborted){showUsage(data);failed(false);}
    }).catch(()=>{if(!controller.signal.aborted) failed(true);});
    return ()=>controller.abort();
  },[endpoint,storage.named,busy,vault.revision]);

  async function upload(files: File[]) {
    if (!files.length || busy || disabled) return;
    const limit=batchLimit(vault,files);
    if (limit) {setStatus('');setError(limit);return;}
    working(true);
    setError('');
    let revision = vault.revision;
    let items = media;
    let count = 0;
    try {
      let destination=connection||target?.name;
      if(storage.named){
        setStatus('Checking storage usage…');
        const current=await request<Usage>(endpoint+'/media');
        showUsage(current);
        const selected=current.connections.find(item=>item.writable && (destination?item.name===destination:item.selected));
        if(!selected){
          setError('This upload destination is unavailable. Choose another connection.');
          return;
        }
        destination=selected.name;
        const remaining=Math.max(0,Math.min(storage.accountMediaBytes-current.used,
          selected.quotaBytes===undefined?Infinity:selected.quotaBytes-selected.used));
        if(files.reduce((sum,file)=>sum+file.size,0)>remaining){
          setError(`This batch exceeds the remaining quota of ${formatBytes(remaining)}. Choose fewer files or another destination.`);
          return;
        }
      }
      for (const file of files) {
        setStatus(`Uploading ${count + 1} of ${files.length} · ${file.name}`);
        const result = await uploadFile(endpoint, revision, file,undefined,destination);
        revision = result.revision;
        items = [...items, result.file];
        changed(revision, items);
        setSelected(result.file.id);
        setQuery('');
        count++;
      }
    } catch (cause) {
      setError(`${files[count].name}: ${errorMessage(cause)}`);
    } finally {
      setStatus(count?`Uploaded ${count} of ${files.length} files.`:'');
      working(false);
    }
  }

  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void upload(dropped);
  }, [dropped]);

  async function remove(file: Media) {
    if (!confirm(`Delete ${file.name} permanently? Markdown references and rollbacks may stop working. External sites keep their copies until updated or withdrawn.`)) return;
    working(true);
    setStatus('');
    setError('');
    try {
      const result = await request<{ revision: number }>(`${endpoint}/media/${file.id}?revision=${vault.revision}`, { method: 'DELETE' });
      changed(result.revision, media.filter((item) => item.id !== file.id));
      setStatus('File deleted.');
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      working(false);
    }
  }

  return <section className="media-library" onDragOver={(event) => {
    event.preventDefault();
    if (!busy && !disabled) setDragging(true);
  }} onDragLeave={(event) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
  }} onDrop={(event) => {
    event.preventDefault();
    setDragging(false);
    void upload([...event.dataTransfer.files]);
  }}>
    <div className="row">
      <small>{storage.named?'Vault':kinds[storage.backend]} · {media.length} / {storage.countLimit} files</small>
      <small>Total quota: {usage && `${formatBytes(usage.used)} of `}{formatBytes(storage.accountMediaBytes)}</small>
      <small>{formatBytes(used)} of {formatBytes(storage.vaultLimit)}</small>
    </div>
    <progress aria-label="Media storage used" value={used} max={storage.vaultLimit} />
    {storage.named && !disabled && <label>Upload destination
      <select disabled={busy||!targets.length} value={connection||target?.name||''} onChange={e=>choose(e.target.value)}>
        {!targets.length && <option value="">Server default · {kinds[storage.backend]}</option>}
        {targets.map(item=><option key={item.name} value={item.name}>
          {item.name} · {kinds[item.kind]}{item.selected?' (default)':''}
        </option>)}
      </select>
      <small>Applies to new uploads in this window. Imports use the server default.</small>
    </label>}
    {usage && <details>
      <summary>Storage across all workspaces</summary>
      {usage.connections.map(item=><div className="row" key={item.name}>
        <small>{item.name}{!item.writable?' · uploads off':''}</small>
        <small>{formatBytes(item.used)}{item.quotaBytes?` of ${formatBytes(item.quotaBytes)}`:''}</small>
      </div>)}
    </details>}
    {unavailable && <small role="alert">Could not refresh storage usage. Reopen the library to retry.</small>}
    {disabled ? <p>Configure storage on the API server to enable uploads.</p> :
      <label className={`drop-area ${dragging ? 'dragging' : ''}`}>
        <Upload /> Drop files or choose from device
        <small>Samsung Notes (.sdocx), PNG, JPEG, GIF, WebP, PDF, MP3, WAV, M4A, MP4, WebM · {formatBytes(storage.fileLimit)} each</small>
        <input className="file-picker" aria-label="Upload media" type="file" multiple disabled={busy}
          accept={mediaExtensions}
          onChange={(event) => { void upload([...(event.target.files ?? [])]); event.target.value = ''; }} />
      </label>}
    {status && <small role="status">{status}</small>}
    {error && <p className="error" role="alert">{error}</p>}
    {media.length > 0 && <div className="media-browser">
      <div>
        <label className="search"><Search /><input aria-label="Filter media" value={query} placeholder="Filter files…" onChange={(event) => setQuery(event.target.value)} /></label>
        <nav aria-label="Media files">{visible.map((file) => {
          const Icon = file.mime.startsWith('image/') ? FileImage : file.mime.startsWith('audio/') ? FileAudio :
            file.mime.startsWith('video/') ? FileVideo : FileText;
          return <button key={file.id} aria-pressed={active?.id === file.id} onClick={() => setSelected(file.id)}>
            <Icon />{file.name}
          </button>;
        })}</nav>
      </div>
      {active ? <div className="media-detail">
        <div className="row"><strong>{active.name}</strong><small>{formatBytes(active.size)}</small></div>
        {usage?.locations[active.id] && <small>Stored on {usage.locations[active.id]}</small>}
        <MediaPreview key={active.id} file={active} endpoint={endpoint} savePage={file=>void upload([file])}
          insertPage={insert && !busy ? page=>insert(active,page) : undefined} />
        <div className="actions">
          {insert && <button disabled={busy} onClick={() => insert(active)}><Paperclip /> Insert into note</button>}
          <a href={mediaUrl(endpoint, active) + '?download=1'} download={active.name}><Download /> Download</a>
          <button className="icon danger" aria-label="Delete file" disabled={busy} onClick={() => remove(active)}><Trash2 /></button>
        </div>
      </div> : <p>No matching files.</p>}
    </div>}
    <small>Files stay private until you select them in Site Studio and publish.</small>
  </section>;
}
