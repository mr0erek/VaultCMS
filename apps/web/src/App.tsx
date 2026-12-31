import { lazy, Suspense, useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, ArrowRight, BookOpen, FileText, Layers, LockKeyhole, PanelsTopLeft, Waypoints } from 'lucide-react';
import { errorMessage, request, setSiteOrigin, siteLink, type User } from './api';
import { Dashboard } from './Dashboard';
import { CanvasLoading } from './CanvasLoading';
import { EmailAction, FactorInput } from './Security';

const Workspace = lazy(() => import('./Workspace'));
const CanvasSpace = lazy(() => import('./Resources'));

export function Brand() {
  return <span className="brand"><span className="logo"><Layers size={21} /></span>VaultCMS <small>Cloud</small></span>;
}

function Landing({ registrationOpen }: { registrationOpen: boolean }) {
  return <div className="landing">
    <header className="bar"><Brand /><nav><a href="#/login">Sign in</a>
      {registrationOpen && <a className="btn" href="#/signup">Get started <ArrowRight /></a>}</nav></header>
    <main className="hero">
      <section>
        <p className="eyebrow"><Waypoints /> Markdown workspace</p>
        <h1>Your notes,<br /><em>connected.</em></h1>
        <p>Write in a private cloud vault, link your ideas, and turn selected notes into a website with Site Studio.</p>
        {registrationOpen ? <a className="btn large" href="#/signup">Create your vault <ArrowRight /></a>
          : <a className="btn large" href="#/login">Open your workspace <ArrowRight /></a>}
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

function AccountForm({ register, registrationOpen, mail, onSignIn }: {
  register: boolean; registrationOpen: boolean; mail: boolean; onSignIn: (user: User) => void;
}) {
  const [factor, setFactor] = useState(false);
  const [sent, setSent] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setError('');
    setPending(true);
    try {
      const { user, factorRequired, sent } = await request<{ user?: User; factorRequired?: boolean; sent?: boolean }>(register ? '/auth/register' : '/auth/login', {
        method: 'POST', body: JSON.stringify(Object.fromEntries(fields)),
      });
      if (factorRequired) setFactor(true);
      if (sent) setSent(true);
      if (user) onSignIn(user);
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
      {sent ? <p role="status">Check your email for a signup link. If you already have an account, sign in.</p> : <form onSubmit={submit}>
        <label>Email <input type="email" name="email" autoComplete="email" maxLength={254} required /></label>
        {!(register && mail) && <label>Password
          <input type="password" name="password" autoComplete={register ? 'new-password' : 'current-password'}
            minLength={12} maxLength={128} required />
        </label>}
        {factor && <FactorInput />}
        {register && !mail && <small>Use 12–128 characters.</small>}
        {error && <p className="error" role="alert">{error}</p>}
        <button disabled={pending}>{register ? mail ? 'Send signup link' : 'Create account' : 'Sign in'} <ArrowRight /></button>
      </form>}
      {!register && mail && <a href="#/forgot">Forgot password?</a>}
      {registrationOpen ? <a href={register ? '#/login' : '#/signup'}>{register ? 'Already registered? Sign in' : 'New here? Create an account'}</a>
        : <small>New registrations are closed.</small>}
    </section>
  </main>;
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
  const [registrationOpen, setRegistrationOpen] = useState(false);
  const [mail, setMail] = useState(false);
  const [error, setError] = useState('');
  const dirty = useRef(false);
  const endSession = useCallback(() => { setUser(null); location.hash = '/login'; }, []);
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
  useEffect(() => {
    if (site) location.replace(siteLink(site[1]));
  }, [route]);
  useEffect(() => {
    const controller = new AbortController();
    if (/^#\/site\/[a-f0-9]{24}$/.test(location.hash)) return;
    request<{ user: User | null; registrationOpen: boolean; mail?: boolean; publicOrigin?: string }>('/auth/me', { signal: controller.signal }).then((data) => {
      setSiteOrigin(data.publicOrigin);
      setMail(!!data.mail);
      setRegistrationOpen(data.registrationOpen);
      setUser(data.user);
    })
      .catch((cause) => { if (!controller.signal.aborted) setError(errorMessage(cause)); });
    return () => controller.abort();
  }, []);

  const editor = /^#\/vault\/([a-f0-9]{24})\/([a-f0-9]{24})(?:\/(studio|canvas(?:\/[^/]+)?|canvas-saved|new|import|media|trash|graph|[a-f0-9-]{36}))?$/.exec(route);
  const shared = /^#\/shared-canvas\/([a-f0-9-]{36})$/.exec(route);
  const loading = shared || editor?.[3]==='canvas' ? <CanvasLoading /> : <p className="center" role="status">Opening VaultCMS…</p>;
  if (site) return loading;
  if (error) return <main className="center"><p role="alert">{error}</p><button onClick={() => location.reload()}>Retry</button></main>;
  if (user === undefined) return loading;
  const link = /^#\/(verify|signup|reset)\/([A-Za-z0-9_-]{43})$/.exec(route);
  if (link) return <EmailAction key={route} purpose={link[1]} token={link[2]} />;
  if (route === '#/forgot' && mail) return <EmailAction purpose="forgot" />;
  if (!user) {
    if (!route || route === '#/') return <Landing registrationOpen={registrationOpen} />;
    return <AccountForm key={route} mail={mail} registrationOpen={registrationOpen} register={registrationOpen && route === '#/signup'} onSignIn={(next) => {
      setUser(next);
      if (!editor && !shared) location.hash = '/dashboard';
    }} />;
  }
  if (shared) return <Suspense fallback={loading}><CanvasSpace key={route} dirty={dirty} endpoint={`/shared-canvases/${shared[1]}`} /></Suspense>;
  if (editor) return <Suspense fallback={loading}><Workspace key={route} workspaceId={editor[1]} id={editor[2]}
    target={editor[3]} theme={theme} dirty={dirty} onSessionEnd={endSession} /></Suspense>;
  const [, , workspace, section] = route.split('/');
  return <Dashboard key={workspace} user={user} initialWorkspace={workspace} section={section}
    onTheme={(theme) => setUser((current) => current && { ...current, theme })} onSessionEnd={endSession} />;
}
