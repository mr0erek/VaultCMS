import { z } from 'zod';

const count = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);

export const releaseManifest = z.strictObject({
  version: z.literal(1),
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  counts: z.strictObject({
    notes: count,
    canvases: count,
    attachments: count,
    bases: count,
  }),
});
