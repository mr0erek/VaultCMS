import { useEffect, useState } from 'react';
import { Clock, Laptop, Smartphone } from 'lucide-react';
import { errorMessage, request } from './api';
import { Modal } from './Picker';

interface SecurityInfo {
  remaining: number;
  devices: { id: string; label: string; lastSeen: string; current: boolean }[];
  recent: { at: string; event: string }[];
}
const date = (value: string) => new Date(value).toLocaleString();

export function Security({ close }: { close: () => void }) {
  const [data, setData] = useState<SecurityInfo>();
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
  return <Modal title="Account security" busy={busy} close={close}>
    <div className="security">
      {error && <p className="error" role="alert">{error}</p>}
      {message && <p className="notice" role="status">{message}</p>}
      {data ? <>
        <section><h3><Smartphone /> Two-factor authentication</h3>
          <p>Required · {data.remaining} recovery codes left</p><small>Use the server CLI to replace your authenticator or reset your password.</small>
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
