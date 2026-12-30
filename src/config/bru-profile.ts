/**
 * BRU-0. Only the profiling build installs this probe. Step snapshots own numbers and IDs,
 * never scene resources or design records. Durations are inclusive CPU/elapsed samples and may
 * overlap. In particular worker jobs run in parallel.
 */
export const BRU =
  (import.meta as { env?: Record<string, unknown> }).env?.VITE_AUXX_PROFILING === '1'

// SE-19 runner modes are never active in production or ordinary journeys.
export const columnExperiment = () =>
  BRU ? (globalThis as { __auxxSE19?: string }).__auxxSE19 : undefined

declare global {
  interface Window {
    __auxxSE24?: 'skip'
  }
  var __auxxSE24: 'skip' | undefined
}

interface Revision {
  revisionId: string
}
interface ChangeSet {
  full: boolean
  records: Partial<
    Record<
      string,
      { added: readonly string[]; changed: readonly string[]; removed: readonly string[] }
    >
  >
  fields: readonly string[]
}
interface Commit extends Revision {
  at: number
  changed?: Record<string, number>
  full?: boolean
  fields?: readonly string[]
}
export interface BruView extends Revision {
  view: string
  detail: string
  preview: boolean
  selectedIds: readonly string[]
}
interface Frame extends BruView {
  at: number
  calls: number
  triangles: number
  geometries: number
  textures: number
  mode: string
  tier: string
}

// Retain only the identity of the input pane and the source it actually displayed.
interface DrawTarget {
  source: BruView
  feedback: boolean
}
const drawKinds = ['priorPreview', 'prior', 'currentPreview', 'current', 'other'] as const
type DrawKind = (typeof drawKinds)[number]

function samePane(a: BruView, b: BruView) {
  return a.view === b.view && a.detail === b.detail
}

function sameSelection(a: BruView, b: BruView) {
  return (
    a.selectedIds.length === b.selectedIds.length &&
    a.selectedIds.every((id, i) => id === b.selectedIds[i])
  )
}

// One armed Inspector input through the last observation before the next input.
// Individual work totals span every pane (the frame and pick are canvas-specific).
interface Edit {
  at: number
  from?: string
  to?: string
  counts: Record<string, number>
  ms: Record<string, number>
  milestones: Record<string, number>
}

/** One layer and pass of an attributed draw (ELA-0 a, `src/scene/draw-attribution.ts`). */
export interface DrawProbeLayer {
  layer: string
  pass: 'color' | 'depth'
  /** Distinct objects drawn. */
  objects: number
  calls: number
  triangles: number
  ms: number
}
/** What the renderer measured of one probe frame's submission (`drawWithout`). */
export interface DrawProbeSubmission {
  submitMs: number
  /** Summed over every render pass of the frame. */
  calls: number
  triangles: number
  attribution: { layers: DrawProbeLayer[]; insideMs: number } | null
}
/** `api.drawProbe`: camera-only full draws of one canvas at rest. Read by the perf runner. */
export interface DrawProbeResult {
  view: string
  detail: string
  /** Plain draws: `ms` is the whole frame, `submitMs` the renderer submission. */
  frames: { ms: number; submitMs: number; calls: number; triangles: number }[]
  attributed: {
    ms: number
    submitMs: number
    layers: DrawProbeLayer[]
    /** The sum of the layers' `ms`. */
    insideMs: number
    /** `submitMs - insideMs`: traversal, sorting, matrix work. */
    outsideMs: number
  } | null
  /** Frames that did not draw the full scene (shaders pending, a cached or composite draw). */
  skipped: number
}
/** A canvas `drawProbe` can redraw, with the probe frame it waits for. */
interface ProbeCanvas {
  invalidate: () => void
  armed?: 'plain' | 'attributed'
  drawn?: { view: string; detail: string; ms: number; submission: DrawProbeSubmission }
}
/** Probe frames that may be skipped before `drawProbe` returns what it has. */
const PROBE_SKIPS = 30

type DrawPhase =
  | 'domRender'
  | 'fiberRender'
  | 'domEffects'
  | 'sceneEffects'
  | 'sceneDerivation'
  | 'findings'
  | 'geometryPublication'
  | 'geometryListener'
  | 'shaderWait'
  | 'rendererSubmission'
  | 'recorder'

interface Sample {
  phase: DrawPhase
  start: number
  end: number
}

/** Union overlapping spans per phase and across phases. A commit may fall within a span. */
function breakdown(start: number, end: number, samples: Sample[], seen: Set<DrawPhase>) {
  const totals: Record<string, number> = { wall: end - start }
  const covered = new Map<string, number>()
  for (const phase of seen) totals[phase] = 0
  for (const sample of samples.slice().sort((a, b) => a.start - b.start)) {
    if (sample.end <= start || sample.start >= end) continue
    const until = Math.min(sample.end, end)
    for (const key of [sample.phase, 'covered']) {
      const from = Math.max(sample.start, covered.get(key) ?? start)
      if (until <= from) continue
      totals[key] = (totals[key] ?? 0) + until - from
      covered.set(key, until)
    }
  }
  totals.residual = totals.wall - (totals.covered ?? 0)
  return totals
}

export function createBruProfile() {
  // Only the current revision is needed. The first committed draw on each canvas closes
  // its own window. A later preview or repaint cannot move that endpoint.
  let firstDraw = new WeakMap<object, Frame>()
  let samples: Sample[] = []
  let truncatedAt = Infinity
  const seen = new Set<DrawPhase>([
    'sceneDerivation',
    'findings',
    'geometryPublication',
    'geometryListener',
    'shaderWait',
    'rendererSubmission',
  ])
  function resetDraw() {
    firstDraw = new WeakMap()
    samples = []
    truncatedAt = Infinity
  }
  function span(phase: DrawPhase, start: number, end = performance.now()) {
    seen.add(phase)
    if (!current) return
    if (edit && phase === 'geometryPublication') {
      add('geometry.publications')
      edit.milestones.lastGeometryPublish = end - edit.at
    }
    if (samples.length < 8192) samples.push({ phase, start, end })
    else truncatedAt = Math.min(truncatedAt, start)
  }
  // Family evaluation work outlives a scenario step. Retain only counts between snapshots.
  let pendingFamilies = 0
  let step = 0
  let edit: Edit | undefined
  let targets = new WeakMap<object, DrawTarget>()
  let counts: Record<string, number> = {}
  let ms: Record<string, number> = {}
  let commits: Commit[] = []
  let saved: Revision[] = []
  let current: Revision | null = null
  const changes = new WeakMap<Revision, Pick<Commit, 'changed' | 'full' | 'fields'>>()
  const published = new WeakMap<Revision, Commit>()
  const latest = new WeakMap<object, Frame & { firstAt: number }>()
  const views = new Map<string, { first: Frame; last: Frame; draws: number }>()
  // FER-6. Keep the root timeline separate from inclusive work counters. A write
  // preceding a render is a correlation, not proof that the subscriber caused it.
  const nodes = new Map<
    string,
    { writes: number; calls: number; changes: number; renders: number }
  >()
  let roots: { at: number; writes: string[] }[] = []
  const pending = new Set<string>()
  function activity(name: string) {
    let row = nodes.get(name)
    if (!row) {
      row = { writes: 0, calls: 0, changes: 0, renders: 0 }
      nodes.set(name, row)
    }
    return row
  }
  function add(key: string, n = 1) {
    counts[key] = (counts[key] ?? 0) + n
    if (edit) edit.counts[key] = (edit.counts[key] ?? 0) + n
  }
  function time(key: string, elapsed: number) {
    ms[key] = (ms[key] ?? 0) + elapsed
    if (edit) edit.ms[key] = (edit.ms[key] ?? 0) + elapsed
    if (
      key === 'geometry.listener' ||
      key === 'batch.sync' ||
      key === 'objects.update' ||
      key === 'plan.dependencies' ||
      key === 'plan.visibility' ||
      key === 'plan.split' ||
      key === 'plan.deriveSlice'
    ) {
      const end = performance.now()
      span(key === 'geometry.listener' ? 'geometryListener' : 'sceneDerivation', end - elapsed, end)
    }
  }
  function elapsed(key: string, start: number) {
    time(key, performance.now() - start)
  }
  function recordDraw(group: string, kind: DrawKind, count: number, duration: number) {
    const key = `se24.${group}.${kind}`
    add(key, count)
    time(key + 'Ms', duration)
  }
  // The same input's pane only, through its first committed frame. A redraw
  // on another canvas never opens or closes this interval.
  function attributeDraw(canvas: object, frame: Frame, frameMs: number) {
    const target = targets.get(canvas)
    if (!target || !edit) return
    if (!samePane(target.source, frame)) {
      targets.delete(canvas)
      return
    }
    if (!edit.to || current?.revisionId !== edit.to || firstDraw.has(canvas)) return
    const commit = published.get(current)
    if (!commit || frame.at < commit.at) return
    let kind: DrawKind = 'other'
    if (frame.revisionId === edit.to) kind = frame.preview ? 'currentPreview' : 'current'
    else if (frame.revisionId === edit.from) kind = frame.preview ? 'priorPreview' : 'prior'
    const duration = Math.min(frameMs, frame.at - commit.at)
    recordDraw('draw', kind, 1, duration)
    if (target.feedback) recordDraw('afterFeedback', kind, 1, duration)
    if (kind === 'current') targets.delete(canvas)
  }
  // Canvases register what a draw probe needs; a probe arms one frame at a time.
  const probes = new Map<object, ProbeCanvas>()
  async function drawProbe(
    canvas: HTMLCanvasElement,
    options: { frames?: number } = {},
  ): Promise<DrawProbeResult | null> {
    const probe = probes.get(canvas)
    // Read structurally: the server's type check includes this file without the DOM library.
    const element = canvas as unknown as {
      isConnected: boolean
      getClientRects(): { length: number }
      ownerDocument: {
        hidden: boolean
        defaultView: { requestAnimationFrame: (run: () => void) => unknown } | null
      }
    }
    // The canvas's own window (a tile window has its own frames), not the main one.
    const nextFrame = (run: () => void) => {
      const view = element.ownerDocument.defaultView
      if (view) view.requestAnimationFrame(run)
      else run()
    }
    const visible = () =>
      element.isConnected && element.getClientRects().length > 0 && !element.ownerDocument.hidden
    if (!probe || probe.armed || !visible()) return null
    const plain = Math.max(0, options.frames ?? 5)
    const result: DrawProbeResult = {
      view: '',
      detail: '',
      frames: [],
      attributed: null,
      skipped: 0,
    }
    let drew = false
    try {
      while (!result.attributed && result.skipped <= PROBE_SKIPS) {
        if (probes.get(canvas) !== probe || !visible()) break
        probe.armed = result.frames.length < plain ? 'plain' : 'attributed'
        probe.drawn = undefined
        probe.invalidate()
        // Fiber's frame callback was requested first (by `invalidate`, or by its running loop),
        // so the armed frame has drawn, or was skipped, when this one runs.
        await new Promise<void>((resolve) => nextFrame(resolve))
        // The renderer sets it during the awaited frame (`probeDrawn`).
        const drawn = probe.drawn as ProbeCanvas['drawn']
        if (!drawn) {
          result.skipped++
          continue
        }
        drew = true
        add('ela.probe.frames')
        result.view = drawn.view
        result.detail = drawn.detail
        const { submitMs, calls, triangles, attribution } = drawn.submission
        if (attribution)
          result.attributed = {
            ms: drawn.ms,
            submitMs,
            layers: attribution.layers,
            insideMs: attribution.insideMs,
            outsideMs: submitMs - attribution.insideMs,
          }
        else result.frames.push({ ms: drawn.ms, submitMs, calls, triangles })
      }
    } finally {
      probe.armed = undefined
      probe.drawn = undefined
    }
    return drew ? result : null
  }
  return {
    /** The renderer registers its canvas for `api.drawProbe`; returns the unregistration. */
    registerCanvas(canvas: object, invalidate: () => void) {
      const probe: ProbeCanvas = { invalidate }
      probes.set(canvas, probe)
      return () => {
        if (probes.get(canvas) === probe) probes.delete(canvas)
      }
    },
    /** The probe frame this canvas is asked to draw now, if any. */
    probeArmed: (canvas: object) => probes.get(canvas)?.armed,
    /** A probe frame drew the full scene. */
    probeDrawn(canvas: object, view: BruView, ms: number, submission: DrawProbeSubmission) {
      const probe = probes.get(canvas)
      if (probe?.armed) probe.drawn = { view: view.view, detail: view.detail, ms, submission }
    },
    runtimeWrite(name: string) {
      activity(name).writes++
      pending.add(name)
    },
    rootRender() {
      add('fer.root')
      if (roots.length < 200) roots.push({ at: performance.now(), writes: [...pending] })
      else add('fer.root.omitted')
      pending.clear()
    },
    activity,
    add,
    span,
    time,
    elapsed,
    batch() {
      const start = performance.now()
      const changed = new Set<string>()
      return {
        changed,
        finish(members: number, owners: number) {
          elapsed('batch.sync', start)
          add('batch.syncs')
          add('batch.members', members)
          add('batch.changedSlotOwners', changed.size)
          add('batch.owners', owners)
        },
      }
    },
    pack(writes: number, fullUpload: boolean, capacity: number, lo: number, hi: number) {
      add('batch.packWrites', writes)
      add('batch.uploadSlots', fullUpload ? capacity : hi >= lo ? hi - lo + 1 : 0)
    },
    step: () => step,
    familyApplied(queued: number) {
      if (!edit) return
      add(queued < edit.at ? 'family.preexistingApplied' : 'family.newApplied')
      edit.milestones.lastFamilyApply = performance.now() - edit.at
    },
    findingsDone(doc: Revision, changed: boolean) {
      if (!edit || current !== doc || !edit.to) return
      add('findings.completed')
      add('findings.changed', Number(changed))
      edit.milestones.findingsDone = performance.now() - edit.at
    },
    familyPending(n: number) {
      pendingFamilies = n
      counts['family.pendingEnd'] = n
    },
    peak(key: string, n: number) {
      counts[key] = Math.max(counts[key] ?? 0, n)
    },
    commit(doc: Revision | null) {
      resetDraw()
      // A second publication without another input makes attribution ambiguous.
      if (edit && (!doc || edit.to !== undefined)) edit = undefined
      current = doc
      if (!doc) return
      const commit = { revisionId: doc.revisionId, at: performance.now(), ...changes.get(doc) }
      if (edit) {
        edit.to = doc.revisionId
        edit.milestones.publish = commit.at - edit.at
      }
      published.set(doc, commit)
      if (commits.length < 128) commits.push(commit)
      else add('commits.omitted')
    },
    // Observe only changes that an actual reader requests. Calling documentChanges here would
    // force a lazy identity diff on the edit path and distort the measurement.
    changed(doc: Revision, value: ChangeSet | undefined) {
      if (!value) return
      const changed: Record<string, number> = {}
      for (const [name, entries] of Object.entries(value.records))
        if (entries)
          changed[name] = entries.added.length + entries.changed.length + entries.removed.length
      const sample = { changed, full: value.full, fields: value.fields }
      changes.set(doc, sample)
      const commit = published.get(doc)
      if (commit) Object.assign(commit, sample)
    },
    save(doc: Revision) {
      if (edit?.to && doc === current) edit.milestones.saved = performance.now() - edit.at
      if (saved.length < 128) saved.push({ revisionId: doc.revisionId })
      else add('saves.omitted')
    },
    // Eligibility only. The experiment also checks the guide and the
    // committed column before it may suppress a previous scene.
    pendingPriorDraw(canvas: object, frame: BruView) {
      const source = targets.get(canvas)?.source
      const prior = latest.get(canvas)
      return !!(
        edit?.to &&
        edit.to !== edit.from &&
        current?.revisionId === edit.to &&
        source?.preview &&
        source.revisionId === edit.from &&
        prior?.preview &&
        prior.revisionId === edit.from &&
        frame.revisionId === edit.from &&
        samePane(source, prior) &&
        samePane(source, frame) &&
        sameSelection(source, prior) &&
        sameSelection(source, frame) &&
        !firstDraw.has(canvas)
      )
    },
    feedbackCallback(canvas: object, revisionId: string, view: string) {
      const target = targets.get(canvas)
      if (
        !target ||
        target.feedback ||
        !edit ||
        edit.from !== revisionId ||
        target.source.revisionId !== revisionId ||
        target.source.view !== view
      )
        return
      target.feedback = true
      // Only label draws as preceding feedback once that callback actually ran.
      for (const kind of drawKinds) {
        const key = 'se24.draw.' + kind
        if (edit.counts[key])
          recordDraw('beforeFeedback', kind, edit.counts[key], edit.ms[key + 'Ms'])
      }
    },
    draw(canvas: object, frame: Frame, frameMs = 0) {
      attributeDraw(canvas, frame, frameMs)
      if (!frame.preview && current?.revisionId === frame.revisionId && !firstDraw.has(canvas))
        firstDraw.set(canvas, frame)
      const prior = latest.get(canvas)
      const firstAt =
        prior &&
        prior.revisionId === frame.revisionId &&
        prior.view === frame.view &&
        prior.preview === frame.preview
          ? prior.firstAt
          : frame.at
      latest.set(canvas, { ...frame, firstAt })
      const key = JSON.stringify([frame.view, frame.revisionId, frame.preview, frame.detail])
      const pair = views.get(key)
      if (pair) {
        pair.last = frame
        pair.draws++
      } else if (views.size < 128) views.set(key, { first: frame, last: frame, draws: 1 })
      else add('frames.omitted')
    },
    api: {
      span,
      drawProbe,
      beginEdit(at: number, canvas?: object) {
        targets = new WeakMap()
        const source = canvas && latest.get(canvas)
        if (canvas && source) targets.set(canvas, { source, feedback: false })
        edit = {
          at,
          from: current?.revisionId,
          counts: { 'family.pendingAtInput': pendingFamilies },
          ms: {},
          milestones: {},
        }
      },
      edit() {
        if (!edit?.to) return null
        return {
          ...edit,
          counts: { ...edit.counts, 'family.pendingAtRead': pendingFamilies },
          ms: { ...edit.ms },
          milestones: { ...edit.milestones },
        }
      },
      commitToDraw(canvas: object) {
        const commit = current && published.get(current)
        const draw = firstDraw.get(canvas)
        if (!draw || !commit || draw.at < commit.at || draw.at >= truncatedAt) return null
        return {
          revisionId: draw.revisionId,
          view: draw.view,
          detail: draw.detail,
          at: draw.at,
          ms: breakdown(commit.at, draw.at, samples, seen),
        }
      },
      document: () => current,
      committedAt: () => current && (published.get(current)?.at ?? null),
      changes() {
        const sample = current && changes.get(current)
        return sample && !sample.full ? (sample.changed ?? null) : null
      },
      frame: (canvas: object) => latest.get(canvas) ?? null,
      take() {
        const frames = []
        for (const { first, last, draws } of views.values()) {
          // Keep selection IDs available to on-page checks without dumping a box selection.
          const { selectedIds: _first, ...a } = first
          const { selectedIds: _last, ...b } = last
          frames.push({ ...a, draws })
          if (last !== first) frames.push(b)
        }
        const runtime = { nodes: Object.fromEntries(nodes), roots }
        const result = { counts, ms, commits, frames, saved, runtime }
        nodes.clear()
        pending.clear()
        roots = []
        resetDraw()
        targets = new WeakMap()
        edit = undefined
        step++
        counts = pendingFamilies
          ? { 'family.pendingStart': pendingFamilies, 'family.pendingEnd': pendingFamilies }
          : {}
        ms = {}
        commits = []
        saved = []
        views.clear()
        return result
      },
    },
  }
}

export const bru = BRU ? createBruProfile() : null
