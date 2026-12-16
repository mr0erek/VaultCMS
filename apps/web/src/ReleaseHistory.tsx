import { useEffect, useState, type FormEvent } from 'react';
import { releaseManifest } from '../../release-manifest.mjs';
import { ApiError, errorMessage, request, type Release, type Workspace } from './api';

const manifestLimit = 8 * 1024;
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

interface History {
  releases: Release[];
  limit: number;
}

export function ReleaseHistory({ workspace, onSessionEnd }: { workspace: Workspace; onSessionEnd: () => void }) {
  const [history, setHistory] = useState<History>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [pending, setPending] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const endpoint = `/workspaces/${workspace.id}/releases`;

  useEffect(() => {
    const controller = new AbortController();
    request<History>(endpoint, { signal: controller.signal }).then(setHistory).catch((cause: unknown) => {
      if (controller.signal.aborted) return;
      if (cause instanceof ApiError && cause.status === 401) onSessionEnd();
      else setError(errorMessage(cause));
    });
    return () => controller.abort();
  }, [attempt, endpoint, onSessionEnd]);

  async function record(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const file = fields.get('manifest');
    setError('');
    setNotice('');
    if (!(file instanceof File) || file.size === 0 || file.size > manifestLimit) {
      setError('Choose a release manifest JSON file (up to 8 KB).');
      return;
    }

    setPending(true);
    try {
      let manifest: unknown;
      try {
        manifest = JSON.parse(await file.text());
      } catch {
        setError('The selected file is not valid JSON.');
        return;
      }
      const validated = releaseManifest.safeParse(manifest);
      if (!validated.success) {
        setError('Choose the manifest created by the VaultCMS release export command.');
        return;
      }
      const { release } = await request<{ release: Release }>(endpoint, {
        method: 'POST',
        body: JSON.stringify({ label: fields.get('label'), manifest: validated.data }),
      });
      form.reset();
      setNotice(`Release recorded: ${release.label}.`);
      setHistory(await request<History>(endpoint));
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) onSessionEnd();
      else setError(errorMessage(cause));
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="panel" aria-labelledby="releases-title">
      <h2 id="releases-title">{workspace.name} · Release history</h2>
      <p className="muted">Import a manifest from a reviewed site export. This records the build in your dashboard; deploy it from Cloudflare as usual.</p>
      <details className="manifest-help">
        <summary>How do I create a release manifest?</summary>
        <p>From the VaultCMS checkout, run this command with the path to your reviewed site export's <code>dist</code> folder:</p>
        <code>node apps/export-release.mjs dist vault-release.json</code>
      </details>
      {error && <p className="error" role="alert">{error}</p>}
      {!history && (error
        ? <button type="button" onClick={() => { setError(''); setAttempt(attempt + 1); }}>Try again</button>
        : <p role="status">Loading releases…</p>)}
      {history && (
        <>
          <form onSubmit={record} className="release-form">
            <label>Release label <input name="label" maxLength={80} required placeholder="e.g. December update" /></label>
            <label>Release manifest <input name="manifest" type="file" accept=".json,application/json" required /></label>
            <button disabled={pending}>{pending ? 'Recording…' : 'Record release'}</button>
          </form>
          {notice && <p className="notice" role="status">{notice}</p>}
          {history.releases.length === 0 ? <p className="muted empty">No releases recorded yet.</p> : (
            <>
              {history.releases.length === history.limit && <p className="hint">Showing the latest {history.limit} releases.</p>}
              <ul className="release-list">
                {history.releases.map((release) => (
                  <li key={release.id}>
                    <div className="release-title">
                      <strong>{release.label}</strong>
                      <time dateTime={release.createdAt}>{dateFormat.format(new Date(release.createdAt))}</time>
                    </div>
                    <p>{release.counts.notes} notes · {release.counts.canvases} canvases · {release.counts.attachments} attachments · {release.counts.bases} bases</p>
                    <code title={release.fingerprint}>SHA-256 {release.fingerprint}</code>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </section>
  );
}
