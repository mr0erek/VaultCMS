import { useEffect, useRef, useState, type RefObject } from 'react';
import { ApiError, errorMessage, request, type NoteFile } from './api';
import { mergeFiles } from './canvasModel';

type State = {
  revision: number; files: NoteFile[];
  editors?: { id: string; label: string; path: string }[];
  devices?: {path:string;expires:string}[];
  trash?: { id: string; path: string; at: string }[];
};
export function loadCanvas(endpoint: string, signal: AbortSignal) {
  return request<State>(endpoint, { signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]) });
}
type Action = { action: 'share'; code: string; path: string; label: string }
  | { action: 'delete'; path: string }
  | { action: 'revoke' | 'restore' | 'purge'; id: string };
type Conflict = { remote: State; paths: string[]; merged: NoteFile[] };
const equal = (a: NoteFile[], b: NoteFile[]) => a.length === b.length &&
  a.every((file, i) => file.path === b[i].path && file.text === b[i].text);
function newAccess(previous:State,remote:State,path?:string) {
  return remote.editors?.some(e=>(!path||e.path===path)&&!previous.editors?.some(p=>p.id===e.id)) ||
    remote.devices?.some(d=>(!path||d.path===path)&&!previous.devices?.some(p=>p.path===d.path&&p.expires===d.expires));
}

// Keep one request in flight. A save acknowledges exactly the files submitted;
// edits made during that request remain dirty until the next acknowledgement.
export function useCanvasFiles(endpoint: string, dirty: RefObject<boolean>, initial?: State) {
  const server = useRef<State | undefined>(initial);
  const local = useRef<NoteFile[]>(initial?.files ?? []);
  const active = useRef(false);
  const writing = useRef(false);
  // A timed-out PUT may already have committed. Remember the submission so
  // an undo or a new edit during the retry cannot be mistaken for stale data.
  const uncertain = useRef<NoteFile[] | undefined>(undefined);
  const queued = useRef(false);
  const attempts = useRef(0);
  const [retry, setRetry] = useState(false);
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
    dirty.current = writing.current || !!uncertain.current || !equal(next, server.current?.files ?? []);
    setFiles(next);
    setError('');
    setRetry(false);
    attempts.current = 0;
  }
  function receive(remote: State) {
    const previous = server.current;
    const attempted = uncertain.current;
    uncertain.current = undefined;
    if (previous && attempted && remote.revision === previous.revision+1 && equal(remote.files,attempted)
        && !newAccess(previous,remote)) {
      server.current = remote;
      change(local.current);
      return;
    }
    if (!previous || equal(previous.files, remote.files) && !dirty.current) {
      server.current = remote;
      if (!previous) change(remote.files);
      return;
    }
    const paths: string[] = [];
    const mine = local.current;
    const merged = [...new Set([...remote.files, ...mine,...(attempted??[])].map(file => file.path))].flatMap(path => {
      const at = (items: NoteFile[]) => items.filter(file => file.path === path);
      if (attempted && !equal(at(previous.files),at(attempted)) && !equal(at(previous.files),at(remote.files))
          && !equal(at(remote.files),at(mine))) {
        paths.push(path);
        return [];
      }
      // Don't silently send a pending edit to a new editor or linked device.
      if (!equal(at(previous.files), at(mine)) && newAccess(previous,remote,path)) {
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
    if (conflict || closed) return false;
    if (active.current) {
      if (action === 'save') queued.current = true;
      return false;
    }
    const before = server.current;
    const submitted = local.current;
    if (action && (!before || (action !== 'save' && dirty.current))) return false;
    if (action === 'save' && !dirty.current) return true;
    active.current = true;
    writing.current = action === 'save';
    setRetry(false);
    setBusy(true);
    if (action && action !== 'save' && action.action === 'delete') setDeleting(true);
    try {
      if (action && before) {
        const body = action === 'save' ? { action, files: submitted } : action;
        const saved = await request<State>(endpoint, { method: 'PUT', signal: AbortSignal.timeout(25000), body: JSON.stringify({ ...body, revision: before.revision }) });
        if (!mounted.current) return false;
        server.current = saved;
        writing.current = false;
        uncertain.current = undefined;
        change(local.current === submitted ? saved.files : local.current);
        return !dirty.current;
      }
      const remote = await request<State | undefined>(`${endpoint}${before ? `?since=${before.revision}` : ''}`, {signal:AbortSignal.timeout(20000)});
      if (mounted.current && remote) receive(remote);
      if (mounted.current && !dirty.current) setError('');
    } catch (cause) {
      writing.current = false;
      if (!mounted.current) return false;
      if (cause instanceof ApiError && cause.status === 409) {
        // Read once without "since" and merge against the acknowledged state.
        try {
          const remote = await request<State>(endpoint,{signal:AbortSignal.timeout(20000)});
          if (mounted.current) receive(remote);
          if (action !== 'save') setError('The board changed. Review it and try again.');
        } catch (failure) {
          if (failure instanceof ApiError && [401,403,404].includes(failure.status)) setClosed(true);
          setError(errorMessage(failure));
        }
      } else if (cause instanceof ApiError && [401,403,404].includes(cause.status)) {
        setClosed(true);
        setError(cause.message);
      } else {
        const transient = !(cause instanceof ApiError) || cause.status >= 500;
        if (action==='save' && transient) uncertain.current ??= submitted;
        const again = action === 'save' && transient && ++attempts.current <= 2;
        setRetry(again);
        setError((cause instanceof DOMException && cause.name==='TimeoutError' ? 'The connection timed out.' : errorMessage(cause)) +
          (again ? ' Retrying automatically…' : ''));
      }
    } finally {
      writing.current = false;
      active.current = false;
      if (mounted.current) { setBusy(false); setDeleting(false); }
    }
    return false;
  }
  useEffect(() => {
    mounted.current = true;
    if (!initial) void sync();
    return () => { mounted.current = false; };
  }, [endpoint]);
  useEffect(() => {
    if (busy || conflict || closed || !server.current) return;
    if (dirty.current) {
      if (error && !retry) return;
      const flush = () => void sync('save');
      const hide = () => { if (document.hidden && !error) flush(); };
      const timer = setTimeout(flush, retry ? 2000*attempts.current : queued.current ? 0 : 1000);
      queued.current = false;
      document.addEventListener('visibilitychange',hide);
      window.addEventListener('online',flush);
      return () => {
        clearTimeout(timer);
        document.removeEventListener('visibilitychange',hide);
        window.removeEventListener('online',flush);
      };
    }
    const poll = () => { if (!document.hidden && !dirty.current) void sync(); };
    const timer = setInterval(poll, 4000);
    document.addEventListener('visibilitychange', poll);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', poll); };
  }, [files, busy, conflict, closed, error, retry]);
  return { files, saved: server.current, revision: () => server.current?.revision, change, sync, busy, saving:writing.current, deleting, error, closed, conflict, resolve, epoch, setError };
}
