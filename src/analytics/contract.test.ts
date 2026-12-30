import { describe, expect, it } from 'vitest'
import {
  ANALYTICS_MAX_BATCH_EVENTS,
  ANALYTICS_MAX_COALESCED_KEYS,
  analyticsBatchSchema,
  analyticsEventSchema,
  bucketCount,
  bucketFileSizeMB,
  sanitizeStackFrames,
} from './contract'

const BASE = {
  ts: 1_750_000_000_000,
  sessionId: 'sess-1234',
  app: 'builder' as const,
  target: 'web' as const,
}

describe('analyticsEventSchema', () => {
  it('accepts valid events across event families', () => {
    const valid = [
      { ...BASE, name: 'session.start', platform: 'mac', dpr: 2, viewportBucket: 'lg' },
      { ...BASE, name: 'session.app_switch', fromApp: 'home', toApp: 'builder' },
      {
        ...BASE,
        name: 'session.summary',
        activeSeconds: 120,
        toolCounts: { wall: 4, door: 2 },
        commandCounts: { 'edit.undo': 3 },
      },
      { ...BASE, name: 'onboarding.step', step: 'welcome', action: 'completed' },
      { ...BASE, name: 'document.created', kind: 'design', source: 'blank', storage: 'cloud' },
      {
        ...BASE,
        name: 'document.opened',
        kind: 'pdf',
        storage: 'local',
        elementsBucket: '51-200',
      },
      {
        ...BASE,
        name: 'import.completed',
        format: 'rvt',
        rvtYear: 2024,
        fileSizeBucket: '10-50MB',
        durationMs: 4200,
        importedBucket: '201-1k',
        skippedBucket: '1-10',
        topUnreadCategories: ['OST_DuctCurves'],
      },
      {
        ...BASE,
        name: 'import.failed',
        format: 'dwg',
        fileSizeBucket: '1-10MB',
        durationMs: 800,
        errorCode: 'parse_error',
      },
      {
        ...BASE,
        name: 'export.completed',
        format: 'pdf',
        sheetCountBucket: '1-10',
        durationMs: 1500,
      },
      { ...BASE, name: 'export.failed', format: 'rvt', durationMs: 900, errorCode: 'timeout' },
      {
        ...BASE,
        name: 'agent.turn',
        surface: 'in-app',
        toolCount: 5,
        durationMs: 3100,
        outcome: 'ok',
      },
      { ...BASE, name: 'cloud.sync_conflict', docKind: 'estimate' },
      { ...BASE, name: 'billing.event', kind: 'trial_started' },
      {
        ...BASE,
        name: 'perf.session_summary',
        lagCount: 2,
        worstTaskMs: 612.5,
        interactionP95: { 'command.wall': 42.3 },
        heapPeakMB: 210.4,
      },
      {
        ...BASE,
        name: 'error.uncaught',
        boundary: 'window',
        errorName: 'TypeError',
        topFrames: ['wall-tool.ts:42:10'],
      },
    ]

    for (const event of valid) {
      expect(analyticsEventSchema.safeParse(event).success).toBe(true)
    }
  })

  it('rejects unknown or PII fields on every event schema via strict mode', () => {
    const withPii = [
      { ...BASE, name: 'session.start', email: 'user@example.com' },
      {
        ...BASE,
        name: 'document.opened',
        kind: 'design',
        storage: 'local',
        projectName: 'My House',
      },
      {
        ...BASE,
        name: 'import.completed',
        format: 'rvt',
        fileSizeBucket: '<1MB',
        durationMs: 100,
        importedBucket: '1-10',
        skippedBucket: '0',
        fileName: '/Users/alice/secret.rvt',
      },
      {
        ...BASE,
        name: 'error.uncaught',
        boundary: 'window',
        errorName: 'Error',
        topFrames: [],
        message: 'Cannot read /Users/alice/project.auxx',
      },
    ]

    for (const event of withPii) {
      expect(analyticsEventSchema.safeParse(event).success).toBe(false)
    }
  })

  it('rejects malformed tokens containing spaces or freeform text', () => {
    expect(
      analyticsEventSchema.safeParse({
        ...BASE,
        name: 'error.uncaught',
        boundary: 'window',
        errorName: 'Error in /Users/alice/my file.ts',
        topFrames: [],
      }).success,
    ).toBe(false)

    expect(
      analyticsEventSchema.safeParse({
        ...BASE,
        name: 'session.summary',
        activeSeconds: 10,
        toolCounts: { 'my custom room name': 1 },
        commandCounts: {},
      }).success,
    ).toBe(false)
  })

  it('enforces coalesced map key caps and batch size caps', () => {
    const tooManyKeys: Record<string, number> = {}
    for (let i = 0; i <= ANALYTICS_MAX_COALESCED_KEYS; i++) {
      tooManyKeys[`cmd_${i}`] = 1
    }
    expect(
      analyticsEventSchema.safeParse({
        ...BASE,
        name: 'session.summary',
        activeSeconds: 5,
        toolCounts: {},
        commandCounts: tooManyKeys,
      }).success,
    ).toBe(false)

    const validEvent = { ...BASE, name: 'billing.event', kind: 'converted' as const }
    expect(analyticsBatchSchema.safeParse({ events: [] }).success).toBe(false)
    expect(
      analyticsBatchSchema.safeParse({
        events: Array.from({ length: ANALYTICS_MAX_BATCH_EVENTS + 1 }, () => validEvent),
      }).success,
    ).toBe(false)
    expect(analyticsBatchSchema.safeParse({ events: [validEvent], extra: 'nope' }).success).toBe(
      false,
    )
  })
})

describe('bucketCount', () => {
  it('buckets counts into coarse privacy-preserving ranges', () => {
    expect(bucketCount(-5)).toBe('0')
    expect(bucketCount(Number.NaN)).toBe('0')
    expect(bucketCount(0)).toBe('0')
    expect(bucketCount(1)).toBe('1-10')
    expect(bucketCount(10)).toBe('1-10')
    expect(bucketCount(11)).toBe('11-50')
    expect(bucketCount(50)).toBe('11-50')
    expect(bucketCount(51)).toBe('51-200')
    expect(bucketCount(200)).toBe('51-200')
    expect(bucketCount(201)).toBe('201-1k')
    expect(bucketCount(1000)).toBe('201-1k')
    expect(bucketCount(1001)).toBe('1k-5k')
    expect(bucketCount(5000)).toBe('1k-5k')
    expect(bucketCount(5001)).toBe('5k+')
  })
})

describe('bucketFileSizeMB', () => {
  const MB = 1024 * 1024

  it('buckets byte sizes into coarse MB ranges', () => {
    expect(bucketFileSizeMB(0)).toBe('<1MB')
    expect(bucketFileSizeMB(MB - 1)).toBe('<1MB')
    expect(bucketFileSizeMB(MB)).toBe('1-10MB')
    expect(bucketFileSizeMB(9.9 * MB)).toBe('1-10MB')
    expect(bucketFileSizeMB(10 * MB)).toBe('10-50MB')
    expect(bucketFileSizeMB(50 * MB)).toBe('50-200MB')
    expect(bucketFileSizeMB(200 * MB)).toBe('200MB+')
  })
})

describe('sanitizeStackFrames', () => {
  it('strips local paths, Windows paths, origins, and query strings while capping frame count', () => {
    const stack = [
      'TypeError: Cannot read secret project name "Acme Tower"',
      '    at drawWall (file:///Users/alice/Documents/auxx/src/editor/wall.ts:128:14)',
      '    at Object.run (C:\\Users\\bob\\repo\\src\\commands\\move.tsx?token=secret123:44:9)',
      '    at https://builder.auxx.ai/assets/index-abc123.js?v=1#hash:12:345',
      '    at eval (webpack:///./src/scene/mesh.mjs:77)',
      '    at frame5 (/home/dev/a.cjs:5:6)',
      '    at frame6 (/home/dev/b.js:7:8)',
    ].join('\n')

    const frames = sanitizeStackFrames(stack)
    expect(frames).toEqual([
      'wall.ts:128:14',
      'move.tsx:44:9',
      'index-abc123.js:12:345',
      'mesh.mjs:77',
      'a.cjs:5:6',
    ])
    for (const frame of frames) {
      expect(frame).not.toContain('alice')
      expect(frame).not.toContain('bob')
      expect(frame).not.toContain('secret')
      expect(frame).not.toContain('Acme')
    }
  })

  it('returns an empty array for missing or unparseable stacks', () => {
    expect(sanitizeStackFrames(undefined)).toEqual([])
    expect(sanitizeStackFrames('')).toEqual([])
    expect(sanitizeStackFrames('Error: plain message without frames')).toEqual([])
  })
})
