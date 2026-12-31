import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Layers } from 'lucide-react';
import { errorMessage, request, setSiteOrigin, siteLink, type User } from './api';
import { Dashboard } from './Dashboard';
import { setMediaLimits } from './importRules';
import type { StorageInfo } from './api';
import { CanvasLoading } from './CanvasLoading';

const Workspace = lazy(() => import('./Workspace'));

export function Brand() {
  return <span className="brand"><span className="logo"><Layers size={21} /></span>VaultCMS</span>;
}

export default function Cloud() {
  const [route, setRoute] = useState(location.hash);
  const [user, setUser] = useState<User | null>();
  const [systemDark, setSystemDark] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches);
  const theme = !user?.theme || user.theme === 'system' ? (systemDark ? 'dark' : 'light') : user.theme;
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)');
    const update = () => setSystemDark(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);
  const [error, setError] = useState('');
  const dirty = useRef(false);
  const endSession = useCallback(() => { setUser(null); history.replaceState(null,'','/'); }, []);
  useEffect(()=>{
    window.addEventListener('session-expired',endSession);
    return ()=>window.removeEventListener('session-expired',endSession);
  },[endSession]);
  useEffect(() => {
    function navigate(event: HashChangeEvent) {
      if (dirty.current && !confirm('Leave without saving your latest edits?')) {
        history.replaceState(null, '', event.oldURL);
        return;
      }
      dirty.current = false;
      setRoute(location.hash);
      setError('');
    }
    function beforeUnload(event: BeforeUnloadEvent) {
      if (dirty.current) { event.preventDefault(); event.returnValue = true; }
    }
    window.addEventListener('hashchange', navigate);
    window.addEventListener('beforeunload', beforeUnload);
    return () => {
      window.removeEventListener('hashchange', navigate);
      window.removeEventListener('beforeunload', beforeUnload);
    };
  }, [route]);

  const site = /^#\/site\/([a-f0-9]{24})$/.exec(route);
  useEffect(()=>{ if (site && user) location.replace(siteLink(site[1])); },[route,user]);
  useEffect(() => {
    const controller = new AbortController();
    request<{user:User; publicOrigin:string; csrf:string; storage:StorageInfo}>('/auth/me',{signal:controller.signal}).then(data=>{
      setMediaLimits(data.storage);
      setSiteOrigin(data.publicOrigin,data.csrf);
      setUser(data.user);
    })
      .catch((cause) => { if (!controller.signal.aborted) setError(errorMessage(cause)); });
    return () => controller.abort();
  }, []);

  const editor = /^#\/vault\/([a-f0-9]{24})\/([a-f0-9]{24})(?:\/(studio|canvas(?:\/[^/]+)?|canvas-saved|new|import|media|trash|graph|[a-f0-9-]{36}))?$/.exec(route);
  const loading = editor?.[3]==='canvas' ? <CanvasLoading /> : <p className="center" role="status">Opening VaultCMS…</p>;
  if (user===null) return <main className="center">Session closed. Use your private sign-in address to return.</main>;
  if (site) return loading;
  if (error) return <main className="center"><p role="alert">{error}</p><button onClick={() => location.reload()}>Retry</button></main>;
  if (user === undefined) return loading;
  if (editor) return <Suspense fallback={loading}><Workspace key={route} workspaceId={editor[1]} id={editor[2]}
    target={editor[3]} theme={theme} dirty={dirty} onSessionEnd={endSession} /></Suspense>;
  const [, , workspace, section] = route.split('/');
  return <Dashboard key={workspace} user={user} initialWorkspace={workspace} section={section}
    onTheme={(theme) => setUser((current) => current && { ...current, theme })} onSessionEnd={endSession} />;
}
