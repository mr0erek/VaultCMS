import { mediaUrl, type Media } from './api';
import { lazy, Suspense } from 'react';
const SamsungNote=lazy(()=>import('./SamsungNote'));

export function findMedia(files: Media[], src: string) {
  let name: string;
  try { name = decodeURIComponent(src.split('#')[0]).normalize().toLowerCase(); }
  catch { return; }
  if (/^(?:[a-z]+:|\/\/)/i.test(name)) return;
  return files.find((file) => file.name.normalize().toLowerCase() === name.split('/').pop());
}

export function MediaPreview({ file, endpoint, alt, fragment, savePage, insertPage }: {
  file: Media; endpoint: string; alt?: string; fragment?:string; savePage?:(file:File)=>void; insertPage?:(page:number)=>void;
}) {
  const url = mediaUrl(endpoint, file);
  const label = alt || file.name;
  if (/\.sdocx$/i.test(file.name)) {
    const page=Number(fragment?.match(/^#page=(\d+)$/i)?.[1] ?? 1);
    return <Suspense fallback={<small>Loading Samsung Notes…</small>}>
      <SamsungNote key={`${url}:${page}`} name={file.name} url={url} initial={page} savePage={savePage} insertPage={insertPage} />
    </Suspense>;
  }
  if (file.mime.startsWith('image/')) return <img className="attachment" src={url} alt={label} loading="lazy" />;
  if (file.mime.startsWith('audio/')) return <audio className="attachment" aria-label={label} src={url} controls preload="metadata" />;
  if (file.mime.startsWith('video/')) return <video className="attachment" aria-label={label} src={url} controls playsInline preload="metadata" />;
  return <span className="pdf">
    <a href={url} target="_blank" rel="noreferrer">Open PDF: {label}</a>
    <iframe className="attachment" title={label} src={url} loading="lazy" />
  </span>;
}
