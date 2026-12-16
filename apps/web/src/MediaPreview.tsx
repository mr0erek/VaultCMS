import { mediaUrl, type Media } from './api';

export function findMedia(files: Media[], src: string) {
  let name: string;
  try { name = decodeURIComponent(src.split('#')[0]).normalize().toLowerCase(); }
  catch { return; }
  if (/^(?:[a-z]+:|\/\/)/i.test(name)) return;
  return files.find((file) => file.name.normalize().toLowerCase() === name.split('/').pop());
}

export function MediaPreview({ file, endpoint, alt }: { file: Media; endpoint: string; alt?: string }) {
  const url = mediaUrl(endpoint, file);
  const label = alt || file.name;
  if (file.mime.startsWith('image/')) return <img className="attachment" src={url} alt={label} loading="lazy" />;
  if (file.mime.startsWith('audio/')) return <audio className="attachment" aria-label={label} src={url} controls preload="metadata" />;
  if (file.mime.startsWith('video/')) return <video className="attachment" aria-label={label} src={url} controls playsInline preload="metadata" />;
  return <span className="pdf">
    <a href={url} target="_blank" rel="noreferrer">Open PDF: {label}</a>
    <iframe className="attachment" title={label} src={url} loading="lazy" />
  </span>;
}
