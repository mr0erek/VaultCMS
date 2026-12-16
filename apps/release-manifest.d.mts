import type { ZodType } from 'zod';

export interface ReleaseManifest {
  version: 1;
  fingerprint: string;
  counts: { notes: number; canvases: number; attachments: number; bases: number };
}

export const releaseManifest: ZodType<ReleaseManifest>;
