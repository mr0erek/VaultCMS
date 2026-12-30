import { Workflow } from 'lucide-react';

export function CanvasLoading() {
  return <main className="canvas-loading" role="status">
    <div><Workflow /> Opening Canvas &amp; Bases…</div>
    <section aria-hidden="true"><i /><i /><i /></section>
  </main>;
}
