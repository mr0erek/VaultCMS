import { useState } from 'react';
import { Star } from 'lucide-react';
import { errorMessage, request } from './api';

export function Favorite({ endpoint, id, path, active, changed, failed }: {
  endpoint: string; id: string; path: string; active: boolean;
  changed: (active: boolean) => void; failed: (message: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  async function toggle() {
    setBusy(true);
    try {
      await request(`${endpoint}/favorite`, { method: 'PATCH', body: JSON.stringify({ id, favorite: !active }) });
      changed(!active);
    } catch (error) {
      failed(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }
  return <button className="icon star" aria-label={`Favorite ${path}`} aria-pressed={active}
    title={active ? 'Remove from favorites' : 'Add to favorites'} disabled={busy} onClick={toggle}>
    <Star fill={active ? 'currentColor' : 'none'} />
  </button>;
}
