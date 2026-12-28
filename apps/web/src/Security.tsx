import { useEffect, useState, type FormEvent } from 'react';
import { Clock, Laptop, ShieldCheck, Smartphone } from 'lucide-react';
import { errorMessage, request } from './api';
import { Modal } from './Picker';

interface SecurityInfo {
  verified: boolean; mail: boolean; mfa: boolean; canEnroll: boolean; remaining?: number;
  devices: { id: string; label: string; lastSeen: string; current: boolean }[];
  recent: { at: string; event: string }[];
}
const post = (value: object) => ({ method: 'POST', body: JSON.stringify(value) });
const date = (value: string) => new Date(value).toLocaleString();

export function FactorInput() {
  return <label>Authenticator or recovery code<input name="code" autoComplete="one-time-code"
    autoCapitalize="none" spellCheck={false} autoFocus required maxLength={32} /></label>;
}

export function EmailAction({ purpose, token }: { purpose: string; token?: string }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const forgot = purpose === 'forgot';
  const verify = purpose === 'verify';
  const action = forgot ? 'Send reset link' : verify ? 'Verify email' : purpose === 'signup' ? 'Create account' : 'Reset password';
  useEffect(() => {
    if (token) history.replaceState(null, '', '#/account-link');
  }, [token]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setError('');
    try {
      if (forgot) await request('/auth/forgot', post(fields));
      else await request('/auth/complete', post({ ...fields, token, purpose }));
      setDone(true);
    } catch (cause) { setError(errorMessage(cause)); }
    finally { setBusy(false); }
  }
  return <main className="account"><section className="panel">
    <h1>{action}</h1>
    {done ? <p role="status">{forgot ? 'If this email belongs to a verified account, a reset link will arrive shortly.'
      : verify ? 'Email verified.' : 'Password saved. You can now sign in.'}</p> :
      <form onSubmit={submit}>
        {forgot ? <label>Email<input type="email" name="email" required autoComplete="email" /></label>
          : verify ? <p>Confirm this address for your VaultCMS account.</p> :
            <label>New password<input type="password" name="password" autoComplete="new-password" required minLength={12} maxLength={128} />
              <small>Use 12–128 characters.</small></label>}
        {error && <p role="alert" className="error">{error}</p>}
        <button disabled={busy}>{action}</button>
      </form>}
    <a href="/#/login" onClick={event => { event.preventDefault(); location.replace('/#/login'); location.reload(); }}>Return to VaultCMS</a>
  </section></main>;
}

export function Security({ close }: { close: () => void }) {
  const [data, setData] = useState<SecurityInfo>();
  const [secret, setSecret] = useState('');
  const [backup, setBackup] = useState<string[]>();
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const endpoint = '/auth/security';
  async function run(task?: () => Promise<void>) {
    setError('');
    setMessage('');
    setBusy(true);
    try {
      await task?.();
      setData(await request<SecurityInfo>(endpoint));
    } catch (cause) { setError(errorMessage(cause)); }
    finally { setBusy(false); }
  }
  useEffect(() => { void run(); }, []);
  const action = data?.mfa ? 'disable' : secret ? 'confirm' : 'start';
  function setup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    void run(async () => {
      const result = await request<{ secret?: string; backup?: string[] }>(`${endpoint}/mfa`, post({ action, ...fields }));
      setSecret(result.secret ?? '');
      setBackup(result.backup);
      if (action === 'disable') setMessage('Two-factor authentication disabled. All other devices were signed out.');
    });
  }
  function dismiss() {
    if (!backup || confirm('Have you saved the recovery codes? They will not be shown again.')) close();
  }
  return <Modal title="Account security" busy={busy} close={dismiss}>
    <div className="security">
      {error && <p className="error" role="alert">{error}</p>}
      {message && <p className="notice" role="status">{message}</p>}
      {backup ? <>
        <h3>Save your recovery codes</h3>
        <p>Keep these offline. Each replaces a single authenticator code. Other devices have been signed out.</p>
        <pre>{backup.join('\n')}</pre>
        <button disabled={busy} onClick={() => setBackup(undefined)}>I saved my codes</button>
      </> : data ? <>
        <section><h3><ShieldCheck /> Email verification</h3>
          {data.verified ? <p>Verified</p> : data.mail ? <button className="secondary" disabled={busy} onClick={() => run(async () => {
            await request(`${endpoint}/verify`, post({}));
            setMessage('Check your inbox for the verification link.');
          })}>Send verification email</button> : <small>Email delivery is not configured on this server.</small>}
        </section>
        <section><h3><Smartphone /> Two-factor authentication</h3>
          {data.mfa && <p>Enabled · {data.remaining} recovery codes left</p>}
          {data.canEnroll || data.mfa ? <form key={action} onSubmit={setup}>
            {secret ? <>
              <p>Add a time-based account in your authenticator using this setup key. Confirm within 10 minutes.</p>
              <code>{secret}</code>
              <label>Six-digit code<input name="code" pattern="[0-9]{6}" inputMode="numeric" autoComplete="one-time-code" required /></label>
            </> : <>
              <label>Current password<input name="password" autoComplete="current-password" type="password" required maxLength={128} /></label>
              {data.mfa && <FactorInput />}
            </>}
            <button className={data.mfa ? 'secondary danger' : ''} disabled={busy}>
              {data.mfa ? 'Disable two-factor authentication' : secret ? 'Confirm authenticator' : 'Set up authenticator'}
            </button>
            {secret && <button type="button" className="plain" disabled={busy} onClick={() => setSecret('')}>Cancel setup</button>}
          </form> : <small>Ask the administrator to configure the MFA key.</small>}
        </section>
        <section><h3><Laptop /> Signed-in devices</h3>
          {data.devices.map(device => <div className="row" key={device.id}>
            <div><strong>{device.label}</strong><small>{date(device.lastSeen)}</small></div>
            {device.current ? <small>This device</small> : <button className="secondary" disabled={busy} onClick={() => run(async () => {
              await request(`${endpoint}/devices/${device.id}`, { method: 'DELETE' });
              setMessage('Device signed out.');
            })}>Revoke access</button>}
          </div>)}
        </section>
        {!!data.recent.length && <section><h3><Clock /> Recent activity</h3>
          {data.recent.map((item, i) => <div key={i}>{item.event}<small>{date(item.at)}</small></div>)}
        </section>}
      </> : busy && <p role="status">Loading security settings…</p>}
    </div>
  </Modal>;
}
