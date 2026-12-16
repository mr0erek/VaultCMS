import { lazy, Suspense, useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, ArrowRight, BookOpen, FileText, Layers, LockKeyhole, PanelsTopLeft, Waypoints } from 'lucide-react';
import { errorMessage, request, type User } from './api';
import { Dashboard } from './Dashboard';

const Workspace = lazy(() => import('./Workspace'));
const Published = lazy(() => import('./Reader').then(({ Published }) => ({ default: Published })));

export function Brand() {
  return <span className="brand"><span className="logo"><Layers size={21} /></span>VaultCMS <small>Cloud</small></span>;
}

function Landing() {
  return <div className="landing">
    <header className="bar"><Brand /><nav><a href="#/login">Sign in</a><a className="btn" href="#/signup">Get started <ArrowRight /></a></nav></header>
    <main className="hero">
      <section>
        <p className="eyebrow"><Waypoints /> Markdown workspace</p>
        <h1>Your notes,<br /><em>connected.</em></h1>
        <p>Write in a private cloud vault, link your ideas, and turn selected notes into a website with Site Studio.</p>
        <a className="btn large" href="#/signup">Create your vault <ArrowRight /></a>
        <div className="detail"><LockKeyhole /> Private until you publish</div>
      </section>
      <div className="demo" aria-label="Sample vault">
        <div className="demo-bar"><i /><i /><i /> Field notes <span> / </span> Coastal walks.md</div>
        <div className="demo-body">
          <aside><BookOpen /><FileText /><PanelsTopLeft /></aside>
          <div><small>TRAVEL JOURNAL</small><h2>Coastal walks</h2>
            <p>A collection of quiet places along the Atlantic coast.</p>
            <blockquote>Start at the lighthouse just before sunrise.</blockquote>
            <p>Next stop: <b>[[The headland]]</b></p>
          </div>
        </div>
      </div>
    </main>
  </div>;
}

function AccountForm({ register, onSignIn }: { register: boolean; onSignIn: (user: User) => void }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setError('');
    setPending(true);
    try {
      const { user } = await request<{ user: User }>(register ? '/auth/register' : '/auth/login', {
        method: 'POST', body: JSON.stringify(Object.fromEntries(fields)),
      });
      onSignIn(user);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setPending(false);
    }
  }
  return <main className="account">
    <a href="#/"><ArrowLeft /> Home</a>
    <section className="panel">
      <Brand />
      <h1>{register ? 'Create your account' : 'Welcome back'}</h1>
      <p>{register ? 'Your personal workspace starts with a private vault.' : 'Sign in to open your workspaces.'}</p>
      <form onSubmit={submit}>
        <label>Email <input type="email" name="email" autoComplete="email" maxLength={254} required /></label>
        <label>Password
          <input type="password" name="password" autoComplete={register ? 'new-password' : 'current-password'}
            minLength={12} maxLength={128} required />
        </label>
        {register && <small>Use 12–128 characters.</small>}
        {error && <p className="error" role="alert">{error}</p>}
        <button disabled={pending}>{register ? 'Create account' : 'Sign in'} <ArrowRight /></button>
      </form>
      <a href={register ? '#/login' : '#/signup'}>{register ? 'Already registered? Sign in' : 'New here? Create an account'}</a>
    </section>
  </main>;
}

export default function Cloud() {
  const [route, setRoute] = useState(location.hash);
  const [user, setUser] = useState<User | null>();
  const [error, setError] = useState('');
  const dirty = useRef(false);
  const endSession = useCallback(() => { setUser(null); location.hash = '/login'; }, []);
  useEffect(() => {
    function navigate() {
      if (dirty.current && !confirm('Leave without saving your latest edits?')) {
        history.replaceState(null, '', route);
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

  useEffect(() => {
    const controller = new AbortController();
    request<{ user: User | null }>('/auth/me', { signal: controller.signal }).then(({ user }) => setUser(user))
      .catch((cause) => { if (!controller.signal.aborted) setError(errorMessage(cause)); });
    return () => controller.abort();
  }, []);

  const site = /^#\/site\/([a-f0-9]{24})$/.exec(route);
  const editor = /^#\/vault\/([a-f0-9]{24})\/([a-f0-9]{24})$/.exec(route);
  const loading = <p className="center" role="status">Opening VaultCMS…</p>;
  if (site) return <Suspense fallback={loading}><Published key={site[1]} id={site[1]} /></Suspense>;
  if (error) return <main className="center"><p role="alert">{error}</p><button onClick={() => location.reload()}>Retry</button></main>;
  if (user === undefined) return loading;
  if (!user) {
    if (!route || route === '#/') return <Landing />;
    return <AccountForm key={route} register={route === '#/signup'} onSignIn={(next) => {
      setUser(next);
      if (!editor) location.hash = '/dashboard';
    }} />;
  }
  if (editor) return <Suspense fallback={loading}><Workspace key={route} workspaceId={editor[1]} id={editor[2]}
    dirty={dirty} onSessionEnd={endSession} /></Suspense>;
  return <Dashboard user={user} initialWorkspace={route.split('/')[2]} onSessionEnd={endSession} />;
}
