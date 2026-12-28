import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowRight, X } from 'lucide-react';

export function Modal({ title, wide, busy, close, children }: {
  title: string; wide?: boolean; busy: boolean; close: () => void; children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    dialog.querySelector('input')?.focus();
    return () => dialog.close();
  }, []);
  return <dialog className={wide ? 'wide' : ''} aria-label={title} ref={ref}
    onCancel={(e) => { e.preventDefault(); if (!busy) close(); }}>
    <div className="row"><h2>{title}</h2><button className="icon" aria-label="Close" disabled={busy} onClick={close}><X /></button></div>
    {children}
  </dialog>;
}

export type Command = { label: string; run: () => void; shortcut?: string };
export function Picker({ items, label }: { items: Command[]; label: string }) {
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const matches = items.filter((item) => item.label.toLowerCase().includes(query.trim().toLowerCase()));
  const active = useRef<HTMLButtonElement>(null);
  useEffect(() => { active.current?.scrollIntoView({ block: 'nearest' }); }, [index, query]);
  return <>
    <input aria-label={label} placeholder={label} value={query} onChange={(e) => { setIndex(0); setQuery(e.target.value); }}
      onKeyDown={(e) => {
        if (!matches.length) return;
        if (e.key === 'Enter') {
          e.preventDefault();
          matches[index]?.run();
        }
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          setIndex((index + (e.key === 'ArrowUp' ? -1 : 1) + matches.length) % matches.length);
        }
      }} />
    <div className="choices">
      {matches.map((item, i) => <button key={`${i}:${item.label}`} className="plain" ref={index === i ? active : null}
        aria-pressed={index === i} onClick={item.run}>{item.label}{item.shortcut ? <kbd>{item.shortcut}</kbd> : <ArrowRight />}</button>)}
      {!matches.length && <p>No results</p>}
    </div>
  </>;
}
