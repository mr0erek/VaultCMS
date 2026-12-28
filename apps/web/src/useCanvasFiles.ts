import { useEffect, useRef, useState, type RefObject } from 'react';
import { ApiError, errorMessage, request, type NoteFile } from './api';
import { mergeFiles } from './canvasModel';

type State = {
  revision: number; files: NoteFile[];
  editors?: { id: string; label: string; path: string }[];
  trash?: { id: string; path: string; at: string }[];
};
type Action = { action: 'share'; code: string; path: string; label: string }
  | { action: 'delete'; path: string }
  | { action: 'revoke' | 'restore' | 'purge'; id: string };
type Conflict = { remote: State; paths: string[]; merged: NoteFile[] };
const equal = (a: NoteFile[], b: NoteFile[]) => a.length === b.length &&
  a.every((file, i) => file.path === b[i].path && file.text === b[i].text);

// Keep one request in flight. A save acknowledges exactly the files submitted;
// edits made during that request remain dirty until the next acknowledgement.
export function useCanvasFiles(endpoint: string, dirty: RefObject<boolean>) {
  const server = useRef<State | undefined>(undefined);
  const local = useRef<NoteFile[]>([]);
  const active = useRef(false);
  const mounted = useRef(false);
  const [files, setFiles] = useState(local.current);
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState<Conflict>();
  const [epoch, setEpoch] = useState(0);
  const [closed, setClosed] = useState(false);
  function change(next: NoteFile[]) {
    local.current = next;
    dirty.current = !equal(next, server.current?.files ?? []);
    setFiles(next);
    setError('');
  }
  function receive(remote: State) {
    const previous = server.current;
    if (!previous || equal(previous.files, remote.files) && !dirty.current) {
      server.current = remote;
      if (!previous) change(remote.files);
      return;
    }
    const paths: string[] = [];
    const mine = local.current;
    const merged = [...new Set([...remote.files, ...mine].map(file => file.path))].flatMap(path => {
      const at = (items: NoteFile[]) => items.filter(file => file.path === path);
      // Don't silently send a pending edit to a newly granted editor.
      if (!equal(at(previous.files), at(mine)) && remote.editors?.some(editor => editor.path === path &&
          !previous.editors?.some(prior => prior.id === editor.id))) {
        paths.push(path);
        return [];
      }
      try { return mergeFiles(at(previous.files), at(mine), at(remote.files)); }
      catch { paths.push(path); return []; }
    });
    if (paths.length) {
      setConflict({ paths, remote, merged });
      dirty.current = true;
      return;
    }
    server.current = remote;
    change(merged);
    setEpoch(value => value + 1);
  }
  function resolve(choices: Record<string, 'local' | 'remote'>) {
    if (!conflict) return;
    const { remote, merged, paths } = conflict;
    server.current = remote;
    const chosen = [...merged, ...paths.flatMap(path => (choices[path] === 'local' ? local.current : remote.files)
      .filter(file => file.path === path))];
    // Preserve the saved order so accepting the remote copy doesn't trigger a write.
    const order = new Map(remote.files.map((item, index) => [item.path, index]));
    change(chosen.sort((a,b) => (order.get(a.path) ?? Infinity) - (order.get(b.path) ?? Infinity)));
    setEpoch(value => value + 1);
    setConflict(undefined);
  }
  async function sync(action?: Action | 'save') {
    if (active.current || conflict || closed) return false;
    const before = server.current;
    const submitted = local.current;
    if (action && (!before || (action !== 'save' && dirty.current))) return false;
    if (action === 'save' && !dirty.current) return true;
    active.current = true;
    setBusy(true);
    if (action && action !== 'save' && action.action === 'delete') setDeleting(true);
    try {
      if (action && before) {
        const body = action === 'save' ? { action, files: submitted } : action;
        const saved = await request<State>(endpoint, { method: 'PUT', body: JSON.stringify({ ...body, revision: before.revision }) });
        if (!mounted.current) return false;
        server.current = saved;
        change(local.current === submitted ? saved.files : local.current);
        return !dirty.current;
      }
      const remote = await request<State | undefined>(`${endpoint}${before ? `?since=${before.revision}` : ''}`);
      if (mounted.current && remote) receive(remote);
    } catch (cause) {
      if (!mounted.current) return false;
      if (cause instanceof ApiError && cause.status === 409) {
        // Read once without "since" and merge against the acknowledged state.
        try {
          const remote = await request<State>(endpoint);
          if (mounted.current) receive(remote);
          if (action !== 'save') setError('The board changed. Review it and try again.');
        } catch (failure) { setError(errorMessage(failure)); }
      } else if (cause instanceof ApiError && [401,403,404].includes(cause.status)) {
        setClosed(true);
        setError(cause.message);
      } else setError(errorMessage(cause));
    } finally {
      active.current = false;
      if (mounted.current) { setBusy(false); setDeleting(false); }
    }
    return false;
  }
  useEffect(() => {
    mounted.current = true;
    void sync();
    return () => { mounted.current = false; };
  }, [endpoint]);
  useEffect(() => {
    if (busy || conflict || closed || !server.current) return;
    if (dirty.current) {
      if (error) return;
      const timer = setTimeout(() => void sync('save'), 1000);
      return () => clearTimeout(timer);
    }
    const poll = () => { if (!document.hidden && !dirty.current) void sync(); };
    const timer = setInterval(poll, 4000);
    document.addEventListener('visibilitychange', poll);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', poll); };
  }, [files, busy, conflict, closed, error]);
  return { files, saved: server.current, change, sync, busy, deleting, error, closed, conflict, resolve, epoch, setError };
}
