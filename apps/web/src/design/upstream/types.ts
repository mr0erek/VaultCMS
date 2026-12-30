// Adapted from ozers/system-design-canvas 3c01b48f79289ce2d046f5bda139e100d014e9c1 (MIT). See LICENSE and scripts/vendor-canvas.mjs.
import { z } from 'zod';
import type { Node, Edge } from '@xyflow/react';

// Node types
export const SYSTEM_NODE_TYPES = [
  'service',
  'database',
  'cache',
  'queue',
  'load-balancer',
  'client',
  'cdn',
  'api-gateway',
  'group',
  'dns',
  'waf',
  'worker',
  'serverless',
  'container-cluster',
  'object-storage',
  'search-index',
  'stream',
  'scheduler',
  'logging',
  'monitoring',
] as const;

export type SystemNodeType = (typeof SYSTEM_NODE_TYPES)[number];

// Edge types
export const SYSTEM_EDGE_TYPES = [
  'rest',
  'grpc',
  'graphql',
  'websocket',
  'pub-sub',
  'mqtt',
  'event-stream',
  'tcp',
  'db-query',
] as const;

export type SystemEdgeType = (typeof SYSTEM_EDGE_TYPES)[number];

// Node status & environment
export const NODE_STATUSES = ['operational', 'degraded', 'down', 'maintenance'] as const;
export type NodeStatus = (typeof NODE_STATUSES)[number];

export const NODE_ENVIRONMENTS = ['production', 'staging', 'development'] as const;
export type NodeEnvironment = (typeof NODE_ENVIRONMENTS)[number];

// Node data
export const SystemNodeDataSchema = z.object({
  label: z.string(),
  nodeType: z.enum(SYSTEM_NODE_TYPES),
  description: z.string().optional(),
  /** Narration shown on the story card in presentation mode. */
  story: z.string().optional(),
  techStack: z.array(z.string()).default([]),
  status: z.enum(NODE_STATUSES).optional(),
  environment: z.enum(NODE_ENVIRONMENTS).optional(),
  owner: z.string().optional(),
  /** Requests per second one instance can take, as typed (e.g. "500 req/s"). Read by lib/capacity.ts. */
  capacity: z.string().optional(),
  instances: z.number().optional(),
  links: z.array(z.object({
    label: z.string(),
    url: z.string(),
  })).optional(),
});

export type SystemNodeData = z.infer<typeof SystemNodeDataSchema>;

// Edge data
export const SystemEdgeDataSchema = z.object({
  edgeType: z.enum(SYSTEM_EDGE_TYPES),
  label: z.string().optional(),
  description: z.string().optional(),
  latency: z.string().optional(),
  dataFormat: z.string().optional(),
  throughput: z.string().optional(),
});

export type SystemEdgeData = z.infer<typeof SystemEdgeDataSchema>;

// React Flow typed aliases
export type SystemNode = Node<SystemNodeData, string>;
export type SystemEdge = Edge<SystemEdgeData>;

// Share-link payload: React Flow nodes/edges whose data must match the schemas above.
// Other React Flow fields (style, parentId, width, ...) pass through unchanged.
const SharedNodeSchema = z.looseObject({
  id: z.string(),
  type: z.string().optional(),
  position: z.object({ x: z.number(), y: z.number() }),
  data: SystemNodeDataSchema,
});

const SharedEdgeSchema = z.looseObject({
  id: z.string(),
  source: z.string(),
  target: z.string(),
  data: SystemEdgeDataSchema.optional(),
});

export const SharedCanvasSchema = z.object({
  n: z.array(SharedNodeSchema),
  e: z.array(SharedEdgeSchema),
});
