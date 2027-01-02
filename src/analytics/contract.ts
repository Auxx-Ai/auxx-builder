/**
 * Shared product analytics event catalog and strict Zod schemas. Leaf module: no React, no app
 * imports. Imported by both `src/analytics/` and `server/api/analytics.ts`.
 *
 * Strict privacy contract: only enums, opaque IDs, durations, and bucketed counts — never project
 * names, file names, coordinates, emails, or user-authored text. Every event schema uses `.strict()`
 * so unknown fields are rejected at ingest.
 */
import { z } from 'zod'

export const ANALYTICS_MAX_BATCH_EVENTS = 50
export const ANALYTICS_MAX_PAYLOAD_BYTES = 32_768
export const ANALYTICS_MAX_COALESCED_KEYS = 64

export const ANALYTICS_APPS = ['builder', 'pdf', 'estimate', 'home'] as const
export type AnalyticsApp = (typeof ANALYTICS_APPS)[number]

export const ANALYTICS_TARGETS = ['web', 'desktop', 'shopify'] as const
export type AnalyticsTarget = (typeof ANALYTICS_TARGETS)[number]

export const COUNT_BUCKETS = ['0', '1-10', '11-50', '51-200', '201-1k', '1k-5k', '5k+'] as const
export type CountBucket = (typeof COUNT_BUCKETS)[number]

export const FILE_SIZE_BUCKETS = ['<1MB', '1-10MB', '10-50MB', '50-200MB', '200MB+'] as const
export type FileSizeBucket = (typeof FILE_SIZE_BUCKETS)[number]

export const EXPORT_FORMATS = [
  'pdf',
  'rvt',
  'ifc',
  'dxf',
  'png',
  'auxx',
  'csv',
  'xlsx',
  'zip',
  'glb',
  'usdz',
  'stl',
] as const
export type ExportFormat = (typeof EXPORT_FORMATS)[number]

const shortToken = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-zA-Z0-9._:/-]+$/)
const smallCountMap = z
  .record(shortToken, z.number().int().min(0).max(1_000_000))
  .refine((m) => Object.keys(m).length <= ANALYTICS_MAX_COALESCED_KEYS, 'Too many keys')

const latencyMap = z
  .record(shortToken, z.number().min(0).max(600_000))
  .refine((m) => Object.keys(m).length <= ANALYTICS_MAX_COALESCED_KEYS, 'Too many keys')

const eventBase = {
  /** Client epoch milliseconds when the event occurred. */
  ts: z.number().int().min(1_700_000_000_000).max(4_000_000_000_000),
  /** Anonymous/pseudonymous per-session id (random UUID or daily token). */
  sessionId: shortToken,
  app: z.enum(ANALYTICS_APPS),
  target: z.enum(ANALYTICS_TARGETS),
  buildVersion: shortToken.optional(),
  buildCommit: shortToken.optional(),
}

export const analyticsEventSchema = z.discriminatedUnion('name', [
  z
    .object({
      ...eventBase,
      name: z.literal('session.start'),
      platform: shortToken.optional(),
      dpr: z.number().min(0.5).max(8).optional(),
      viewportBucket: z.enum(['sm', 'md', 'lg', 'xl']).optional(),
    })
    .strict(),
  z
    .object({
      ...eventBase,
      name: z.literal('session.app_switch'),
      fromApp: z.enum(ANALYTICS_APPS),
      toApp: z.enum(ANALYTICS_APPS),
    })
    .strict(),
  z
    .object({
      ...eventBase,
      name: z.literal('session.summary'),
      activeSeconds: z.number().min(0).max(86_400),
      toolCounts: smallCountMap,
      commandCounts: smallCountMap,
    })
    .strict(),
  z
    .object({
      ...eventBase,
      name: z.literal('onboarding.step'),
      step: shortToken,
      action: z.enum(['viewed', 'completed', 'skipped']),
    })
    .strict(),
  z
    .object({
      ...eventBase,
      name: z.literal('document.created'),
      kind: z.enum(['design', 'pdf', 'estimate']),
      source: z.enum(['blank', 'template', 'import']),
      /** Absent where the place is not known yet: a document is made here, then moved. */
      storage: z.enum(['local', 'cloud']).optional(),
    })
    .strict(),
  z
    .object({
      ...eventBase,
      name: z.literal('document.opened'),
      kind: z.enum(['design', 'pdf', 'estimate']),
      storage: z.enum(['local', 'cloud']).optional(),
      elementsBucket: z.enum(COUNT_BUCKETS).optional(),
      levelsBucket: z.enum(COUNT_BUCKETS).optional(),
      viewsBucket: z.enum(COUNT_BUCKETS).optional(),
    })
    .strict(),
  z
    .object({
      ...eventBase,
      name: z.literal('import.completed'),
      format: z.enum(['rvt', 'rfa', 'dwg', 'pdf', 'auxx', 'ifc']),
      rvtYear: z.number().int().min(2010).max(2040).optional(),
      fileSizeBucket: z.enum(FILE_SIZE_BUCKETS),
      durationMs: z.number().min(0).max(3_600_000),
      importedBucket: z.enum(COUNT_BUCKETS),
      skippedBucket: z.enum(COUNT_BUCKETS),
      topUnreadCategories: z.array(shortToken).max(10).optional(),
    })
    .strict(),
  z
    .object({
      ...eventBase,
      name: z.literal('import.failed'),
      format: z.enum(['rvt', 'rfa', 'dwg', 'pdf', 'auxx', 'ifc']),
      rvtYear: z.number().int().min(2010).max(2040).optional(),
      fileSizeBucket: z.enum(FILE_SIZE_BUCKETS),
      durationMs: z.number().min(0).max(3_600_000),
      errorCode: shortToken,
    })
    .strict(),
  z
    .object({
      ...eventBase,
      name: z.literal('export.completed'),
      format: z.enum(EXPORT_FORMATS),
      sheetCountBucket: z.enum(COUNT_BUCKETS).optional(),
      durationMs: z.number().min(0).max(3_600_000).optional(),
    })
    .strict(),
  z
    .object({
      ...eventBase,
      name: z.literal('export.failed'),
      format: z.enum(EXPORT_FORMATS),
      durationMs: z.number().min(0).max(3_600_000),
      errorCode: shortToken,
    })
    .strict(),
  z
    .object({
      ...eventBase,
      name: z.literal('agent.turn'),
      surface: z.enum(['in-app', 'remote-mcp', 'desktop-mcp']),
      toolCount: z.number().int().min(0).max(500),
      durationMs: z.number().min(0).max(3_600_000),
      outcome: z.enum(['ok', 'error', 'canceled']),
    })
    .strict(),
  z
    .object({
      ...eventBase,
      name: z.literal('cloud.sync_conflict'),
      docKind: z.enum(['design', 'pdf', 'estimate']),
    })
    .strict(),
  z
    .object({
      ...eventBase,
      name: z.literal('billing.event'),
      kind: z.enum(['trial_started', 'converted', 'canceled', 'seat_changed']),
    })
    .strict(),
  z
    .object({
      ...eventBase,
      name: z.literal('perf.session_summary'),
      lagCount: z.number().int().min(0).max(100_000),
      worstTaskMs: z.number().min(0).max(600_000),
      interactionP95: latencyMap,
      heapPeakMB: z.number().min(0).max(65_536).optional(),
    })
    .strict(),
  z
    .object({
      ...eventBase,
      name: z.literal('error.uncaught'),
      boundary: z.enum(['window', 'unhandledrejection', 'react', 'worker', 'webgl_lost']),
      errorName: shortToken,
      topFrames: z.array(z.string().max(120)).max(5),
    })
    .strict(),
])

export type AnalyticsEvent = z.infer<typeof analyticsEventSchema>
export type AnalyticsEventName = AnalyticsEvent['name']

export const analyticsBatchSchema = z
  .object({
    events: z.array(analyticsEventSchema).min(1).max(ANALYTICS_MAX_BATCH_EVENTS),
  })
  .strict()

export type AnalyticsBatch = z.infer<typeof analyticsBatchSchema>

/** Buckets an exact count so document scale is reported without fingerprinting. */
export function bucketCount(count: number): CountBucket {
  if (!(count > 0)) return '0'
  if (count <= 10) return '1-10'
  if (count <= 50) return '11-50'
  if (count <= 200) return '51-200'
  if (count <= 1000) return '201-1k'
  if (count <= 5000) return '1k-5k'
  return '5k+'
}

/** Buckets a file size in bytes into a coarse MB range. */
export function bucketFileSizeMB(bytes: number): FileSizeBucket {
  const mb = bytes / (1024 * 1024)
  if (!(mb >= 1)) return '<1MB'
  if (mb < 10) return '1-10MB'
  if (mb < 50) return '10-50MB'
  if (mb < 200) return '50-200MB'
  return '200MB+'
}

/**
 * Strips local filesystem paths, query strings, and user home directories from stack frames,
 * keeping at most `maxFrames` compact `file:line:col` tokens.
 */
export function sanitizeStackFrames(stack: string | undefined, maxFrames = 5): string[] {
  if (!stack) return []
  const frames: string[] = []
  for (const rawLine of stack.split('\n')) {
    const line = rawLine.trim()
    if (!line) continue
    // Match trailing filename:line(:col) after the last slash or backslash, dropping query/hash.
    const match = /([^/\\?#:() ]+\.[cm]?[jt]sx?)(?:\?[^:)]*)?:(\d+)(?::(\d+))?/i.exec(line)
    if (!match) continue
    const token = match[3] ? `${match[1]}:${match[2]}:${match[3]}` : `${match[1]}:${match[2]}`
    frames.push(token.slice(0, 120))
    if (frames.length >= maxFrames) break
  }
  return frames
}
