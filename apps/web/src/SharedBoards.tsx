import { useEffect, useState } from 'react';
import { errorMessage, request } from './api';
import { Modal } from './Picker';

export function SharedBoards({ close }: { close: () => void }) {
  const [items, setItems] = useState<{ id: string; path: string }[]>();
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    void request<{ code?: string; items: { id: string; path: string }[] }>('/shared-canvases')
      .then(result => { setItems(result.items); setCode(result.code ?? ''); }).catch(cause => setError(errorMessage(cause)));
  }, []);
  async function generate() {
    try { setCode((await request<{ code: string }>('/shared-canvases/code', { method: 'POST' })).code); }
    catch (cause) { setError(errorMessage(cause)); }
  }
  return <Modal title="Shared canvases" busy={false} close={close}>
    <div className="history">
      {error && <p className="error">{error}</p>}
      {items && (items.length ? items.map(item => <a key={item.id} href={`#/shared-canvas/${item.id}`}>{item.path}</a>)
        : <p>No canvases shared with you yet.</p>)}
      <small>Send your recipient code to a board owner. They can use Share in Canvas to give this account editing access.</small>
      {code ? <label>Your recipient code<input value={code} readOnly onFocus={e => e.target.select()} /></label>
        : <button onClick={generate}>Create recipient code</button>}
    </div>
  </Modal>;
}
