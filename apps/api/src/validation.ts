import { z } from 'zod';
import { releaseManifest } from '../../release-manifest.mjs';

export const credentials = z.strictObject({
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  password: z.string().min(12).max(128),
});

export const workspaceInput = z.strictObject({
  name: z.string().trim().min(1).max(80),
});

export const appearance = z.strictObject({ theme: z.enum(['system', 'light', 'dark']) });

export const releaseInput = z.strictObject({
  label: z.string().trim().min(1).max(80),
  manifest: releaseManifest,
});
