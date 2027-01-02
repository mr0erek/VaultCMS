import { z } from 'zod';
import { authorReader } from './authorReader.js';
import { design } from './publication.js';

export const title = z.string().trim().min(1).max(80);
export const siteSlug = z.string().min(3).max(48).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const rulePath = z.string().min(1).max(240).normalize().refine(value=>value==='/' ||
  (!/[\\\x00-\x1f]/.test(value) && value.split('/').every(part=>part && !/^[._]/.test(part) && part!=='__MACOSX')));
export const siteTheme=z.enum(['midnight', 'paper', 'forest', 'system', 'dusk', 'daylight', 'noir-dark', 'noir-light', 'synthwave', 'contrast']);
export const settings = z.strictObject({
  authorReader:authorReader.optional(),
  slug: siteSlug.optional(),
  title, theme: siteTheme,
  included: z.array(z.uuid()).max(300), design: design.optional(),
  unlisted: z.array(z.uuid()).max(300).optional(),
  unlistedResources: z.array(z.string().max(240)).max(50).optional(),
  unlistedMedia: z.array(z.uuid()).max(1000).optional(),
  // Rules are authoring preferences. Only the explicitly reviewed lists
  // below can provide content to a snapshot, including after new imports.
  visibilityRules:z.array(z.strictObject({path:rulePath,state:z.enum(['published','private','unlisted'])}))
    .max(600).refine(list=>new Set(list.map(item=>item.path)).size===list.length).optional(),
  resourcePaths: z.array(z.string().max(240)).max(50).optional(),
  mediaIds: z.array(z.uuid()).max(1000).default([]),
});
export const library = z.strictObject({
  version: z.number().int().nonnegative(),
  entries: z.array(z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('search'), name: title, query: z.string().trim().min(1).max(240) }),
    z.strictObject({ kind: z.literal('collection'), name: title, ids: z.array(z.uuid()).max(300) }),
  ])).max(40).refine(list => new Set(list.map(item => item.name.toLowerCase())).size === list.length),
});
