/**
 * The Signature tool: its runs, placement, the name and date text box, the one-undo-step commit
 * with its group, the bar and the dropdown's requests.
 */
import { describe, expect, it } from 'vitest'
import { DEFAULT_SNAP_SETTINGS, type SnapSettings } from '../../../editor/snap/settings'
import type { Point2 } from '../../../geometry/vec2'
import { plainText } from '../../../model/rich-text'
import { MM_PER_POINT } from '../../../units/paper'
import { markupHistory } from '../../commands/test-fixtures'
import type { PdfDocument } from '../../model/document'
import {
  DEFAULT_MARKUP_LAYER_ID,
  DEFAULT_MARKUP_STATUS_ID,
  type PdfMarkup,
} from '../../model/markup'
import { pdfMarkupErrors } from '../../model/markup-validation'
import type { PdfVectorArt } from '../../model/stamp'
import type { PdfSignature, PdfSignaturePreferences } from '../../signatures'
import { pageToStack, stackPages } from '../../view/page-layout'
import {
  commitMarkupDrafts,
  fixedMarkupAuthor,
  markupFromDraft,
  memoryMarkupStyleDefaults,
  PDF_SPACE_FIELD,
  type PdfDraftCommitOptions,
  type PdfMarkupDraft,
  type PdfToolContext,
  type PdfToolEvent,
} from '../common'
import {
  memorySignatureToolPreferences,
  NO_INITIALS_MESSAGE,
  PDF_SIGNATURE_CHORD,
  type PdfSignatureRequest,
  type PdfSignatureToolStep,
  pdfSignatureTool,
  SIGNATURE_CAPTION,
  SIGNATURE_DATE_FIELD,
  SIGNATURE_ENTRY_FIELD,
  SIGNATURE_NAME_FIELD,
  type SignatureToolEnv,
  signatureCaptionSizePt,
  signatureEntryOfSource,
  signatureRequestValue,
  signatureSimilarRun,
  signatureToolRun,
  withSignatureRequests,
} from './index'

const FREE: SnapSettings = { ...DEFAULT_SNAP_SETTINGS, master: false }

function setup(document: PdfDocument = markupHistory().document) {
  let n = 0
  const context: PdfToolContext = {
    document,
    stack: stackPages(document.pages, 0),
    hiddenLayerIds: new Set(),
    styles: memoryMarkupStyleDefaults(),
    newId: () => `v${++n}`,
  }
  const at = (p: Point2, pageId = 'page-1', mmPerPixel = 0.1) => ({
    stack: pageToStack(context.stack.byId.get(pageId)!, p),
    mmPerPixel,
    snap: FREE,
  })
  return { context, at }
}

/** Runs events through a tool; returns the last state, every step and the commits. */
function run<S>(
  tool: {
    begin(c: PdfToolContext): S
    reduce(s: S, e: PdfToolEvent, c: PdfToolContext): PdfSignatureToolStep<S>
  },
  events: PdfToolEvent[],
  context: PdfToolContext,
) {
  let state = tool.begin(context)
  const steps: PdfSignatureToolStep<S>[] = []
  for (const event of events) {
    const step = tool.reduce(state, event, context)
    steps.push(step)
    state = step.state
  }
  return { state, steps, commits: steps.flatMap((s) => s.commit ?? []) }
}

/** A drawn mark four times as wide as tall, and typed initials twice as wide as tall. */
const STROKE: Extract<PdfVectorArt, { paint: 'stroke' }> = {
  paint: 'stroke',
  width: 40,
  height: 10,
  strokeWidth: 1,
  paths: [[1, 1, 39, 9]],
}
const FILL: Extract<PdfVectorArt, { paint: 'fill' }> = {
  paint: 'fill',
  width: 16,
  height: 8,
  shapes: [[[0, 0, 16, 0, 16, 8, 0, 8]]],
}
const ANN: PdfSignature = {
  id: 'sig-ann',
  name: 'Ann Lee',
  color: '#0000ff',
  signature: { kind: 'drawn', art: STROKE, strokeWidth: 'medium' },
  initials: { kind: 'typed', art: FILL, fontId: 'font-1', text: 'AL' },
}
/** A signature whose mark is a picture of 300 × 100 pixels (the PNG signature's eight bytes). */
const BEN: PdfSignature = {
  id: 'sig-ben',
  name: 'Ben Ito',
  color: '#000000',
  signature: { kind: 'image', png: 'iVBORw0KGgo=', pixelWidth: 300, pixelHeight: 100 },
  initials: null,
}

/** An asset port in memory. */
function memoryPort() {
  const stored = new Map<string, { bytes: Uint8Array; mime: string }>()
  let n = 0
  return {
    stored,
    async putAsset(bytes: Uint8Array, mime: string) {
      const id = String(++n).padStart(64, '0')
      stored.set(id, { bytes, mime })
      return { id }
    },
  }
}

/** The tool's environment in memory, its clock on October 12, 2026 (local time). */
function toolEnv(seed: Partial<PdfSignaturePreferences> = {}): SignatureToolEnv {
  return {
    preferences: memorySignatureToolPreferences({ dateFormat: 'iso', ...seed }),
    now: () => new Date(2026, 9, 12, 15, 30),
  }
}

async function runOf(signature: PdfSignature, role: 'signature' | 'initials' = 'signature') {
  const made = await signatureToolRun(signature, role, memoryPort())
  if (made.status !== 'ok') throw new Error(made.message)
  return made.run
}

const markupErrors = (markup: PdfMarkup) =>
  pdfMarkupErrors(markup, {
    pageIds: new Set(['page-1']),
    statusIds: new Set([DEFAULT_MARKUP_STATUS_ID]),
    layerIds: new Set([DEFAULT_MARKUP_LAYER_ID]),
    measurementTypeKinds: new Map(),
  })
const markupOf = (draft: PdfMarkupDraft, id = 'm1'): PdfMarkup =>
  markupFromDraft(draft, { id, author: 'A', now: '2026-10-12T10:00:00.000Z' })

const stampOf = (draft: PdfMarkupDraft) => {
  if (draft.kind !== 'stamp') throw new Error('not a stamp')
  return draft
}
const textBoxOf = (draft: PdfMarkupDraft) => {
  if (draft.kind !== 'text-box') throw new Error('not a text box')
  return draft
}
const typed = (field: string, value: string | number | boolean): PdfToolEvent => ({
  type: 'typed',
  input: { field, value, commit: true },
})

describe('Signature tool runs', () => {
  it('makes a run from a saved signature: vector art copied, a picture stored first', async () => {
    const port = memoryPort()
    const drawn = await signatureToolRun(ANN, 'signature', port)
    expect(drawn).toEqual({
      status: 'ok',
      run: {
        source: { kind: 'signature', name: 'Ann Lee', mark: 'signature', art: STROKE },
        aspect: 4,
        entry: { signatureId: 'sig-ann', mark: 'signature' },
        color: '#0000ff',
      },
    })
    expect(port.stored.size).toBe(0)
    const initials = await signatureToolRun(ANN, 'initials', port)
    expect(initials.status === 'ok' && initials.run).toMatchObject({
      source: { mark: 'initials', art: FILL },
      aspect: 2,
      entry: { signatureId: 'sig-ann', mark: 'initials' },
    })

    const picture = await signatureToolRun(BEN, 'signature', port)
    const [[assetId, asset]] = [...port.stored]
    expect(asset.mime).toBe('image/png')
    expect([...asset.bytes]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    expect(picture.status === 'ok' && picture.run).toMatchObject({
      source: { kind: 'signature', name: 'Ben Ito', art: { assetId, mediaType: 'image/png' } },
      aspect: 3,
    })
    expect(await signatureToolRun(BEN, 'initials', port)).toEqual({
      status: 'refused',
      message: NO_INITIALS_MESSAGE,
    })
  })

  it('arms from a placed signature, with the saved entry its art matches', () => {
    const source = { kind: 'signature', name: 'Ann Lee', mark: 'initials', art: FILL } as const
    const similar = { source, aspect: 2 }
    const book = { version: 1 as const, signatures: [BEN, ANN] }
    expect(signatureSimilarRun(similar, { strokeColor: '#008000', opacity: 0.5 }, book)).toEqual({
      source,
      aspect: 2,
      entry: { signatureId: 'sig-ann', mark: 'initials' },
      color: '#008000',
      opacity: 0.5,
    })
    expect(signatureSimilarRun(similar, { strokeColor: null, opacity: 1 })).toMatchObject({
      entry: null,
      color: '#000000',
    })
    // The same art as a signature mark is another entry; a picture is never matched.
    expect(signatureEntryOfSource(book, { ...source, mark: 'signature' })).toBeNull()
    expect(
      signatureEntryOfSource(book, {
        kind: 'signature',
        name: 'Ben Ito',
        mark: 'signature',
        art: { assetId: 'a'.repeat(64), mediaType: 'image/png' },
      }),
    ).toBeNull()
  })
})

describe('Signature tool placement', () => {
  it('places a signature 12 mm high and initials 8 mm high by a click, and stays armed', async () => {
    const { context, at } = setup()
    const signed = run(
      pdfSignatureTool(await runOf(ANN), toolEnv()),
      [
        { type: 'move', pointer: at({ x: 60, y: 60 }) },
        { type: 'click', pointer: at({ x: 60, y: 60 }) },
        { type: 'click', pointer: at({ x: 100, y: 150 }) },
      ],
      context,
    )
    expect(signed.steps.every((step) => !step.done)).toBe(true)
    expect(signed.commits).toHaveLength(2)
    const first = stampOf(signed.commits[0])
    expect(first.subject).toBe('Signature')
    expect(first.geometry.source).toEqual({
      kind: 'signature',
      name: 'Ann Lee',
      mark: 'signature',
      art: STROKE,
    })
    expect(first.geometry.box).toEqual({
      center: { x: 60, y: 60 },
      widthMm: 48,
      heightMm: 12,
      rotationDeg: 0,
    })
    expect(markupErrors(markupOf(first))).toEqual([])
    // One draft: nothing to group; the style is never remembered.
    expect(signed.steps[1].commitOptions).toEqual({ rememberStyles: false })

    const initialed = run(
      pdfSignatureTool(await runOf(ANN, 'initials'), toolEnv()),
      [{ type: 'click', pointer: at({ x: 60, y: 60 }) }],
      context,
    )
    const initials = stampOf(initialed.commits[0])
    expect(initials.subject).toBe('Initials')
    expect(initials.geometry.box).toMatchObject({ widthMm: 16, heightMm: 8 })
  })

  it('fits a click on a signature field into its box, and shows it there (pdf-forms.md F12)', async () => {
    const { context, at } = setup()
    const field = { minX: 20, minY: 40, maxX: 120, maxY: 60 }
    const inField: PdfToolContext = {
      ...context,
      signatureFieldAt: (pageId, point) =>
        pageId === 'page-1' &&
        point.x >= field.minX &&
        point.x <= field.maxX &&
        point.y >= field.minY &&
        point.y <= field.maxY
          ? field
          : null,
    }
    const signed = run(
      pdfSignatureTool(await runOf(ANN), toolEnv()),
      [
        { type: 'move', pointer: at({ x: 30, y: 45 }) },
        { type: 'click', pointer: at({ x: 30, y: 45 }) },
        { type: 'click', pointer: at({ x: 150, y: 150 }) },
      ],
      inField,
    )
    // The mark is 4:1: 80 × 20 mm in the 100 × 20 mm field, centred.
    const fitted = { center: { x: 70, y: 50 }, widthMm: 80, heightMm: 20, rotationDeg: 0 }
    expect(signed.steps[0].state.fieldBox).toEqual({ pageId: 'page-1', box: fitted })
    expect(stampOf(signed.commits[0]).geometry.box).toEqual(fitted)
    expect(stampOf(signed.commits[0]).kind).toBe('stamp')
    // Outside the field: the usual click size.
    expect(stampOf(signed.commits[1]).geometry.box).toMatchObject({ widthMm: 48, heightMm: 12 })
  })

  it('Space turns the mark 90° and keeps the turn in a signature field', async () => {
    const { context, at } = setup()
    const field = { minX: 20, minY: 40, maxX: 120, maxY: 60 }
    const inField: PdfToolContext = { ...context, signatureFieldAt: () => field }
    const tool = pdfSignatureTool(await runOf(ANN), toolEnv())
    expect(tool.space?.(tool.begin(context))).toBe(true)
    const { steps, commits } = run(
      tool,
      [
        { type: 'move', pointer: at({ x: 30, y: 45 }) },
        typed(PDF_SPACE_FIELD, true),
        { type: 'click', pointer: at({ x: 30, y: 45 }) },
      ],
      inField,
    )
    // The mark stands 1:4 on the page: 5 × 20 mm in the field, as soon as Space is pressed.
    const fitted = { center: { x: 70, y: 50 }, widthMm: 20, heightMm: 5, rotationDeg: 90 }
    expect(steps[1].state.fieldBox).toEqual({ pageId: 'page-1', box: fitted })
    expect(stampOf(commits[0]).geometry.box).toEqual(fitted)
  })

  it('keeps the aspect of a drag, and of a picture by its pixels', async () => {
    const { context, at } = setup()
    const dragged = run(
      pdfSignatureTool(await runOf(ANN), toolEnv()),
      [
        { type: 'drag-start', pointer: at({ x: 10, y: 10 }) },
        { type: 'drag', pointer: at({ x: 90, y: 90 }) },
        { type: 'drag-end', pointer: at({ x: 90, y: 90 }) },
      ],
      context,
    )
    expect(dragged.steps[0].state.anchor).not.toBeNull()
    expect(stampOf(dragged.commits[0]).geometry.box).toEqual({
      center: { x: 50, y: 20 },
      widthMm: 80,
      heightMm: 20,
      rotationDeg: 0,
    })
    const picture = run(
      pdfSignatureTool(await runOf(BEN), toolEnv()),
      [{ type: 'click', pointer: at({ x: 60, y: 60 }) }],
      context,
    )
    expect(stampOf(picture.commits[0]).geometry.box).toMatchObject({ widthMm: 36, heightMm: 12 })
  })

  it('ends on Escape, which first drops a drag', async () => {
    const { context, at } = setup()
    const tool = pdfSignatureTool(await runOf(ANN), toolEnv())
    const { steps, commits } = run(
      tool,
      [
        { type: 'drag-start', pointer: at({ x: 10, y: 10 }) },
        { type: 'escape' },
        { type: 'escape' },
      ],
      context,
    )
    expect(tool.busy(steps[0].state)).toBe(true)
    expect(steps[1].done).toBeUndefined()
    expect(tool.busy(steps[1].state)).toBe(false)
    expect(steps[2].done).toBe(true)
    expect(commits).toEqual([])
    expect(run(tool, [{ type: 'finish' }], context).steps[0]).toMatchObject({ done: true })
  })
})

describe('Signature tool name and date', () => {
  it('places one text box under the mark with the name and the date, as a group', async () => {
    const { context, at } = setup()
    const tool = pdfSignatureTool(await runOf(ANN), toolEnv({ showName: true, showDate: true }))
    const { commits, steps } = run(
      tool,
      [{ type: 'click', pointer: at({ x: 60, y: 60 }) }],
      context,
    )
    expect(commits).toHaveLength(2)
    expect(steps[0].commitOptions).toEqual({ rememberStyles: false, group: { name: 'Signature' } })
    const stamp = stampOf(commits[0])
    const caption = textBoxOf(commits[1])
    expect(plainText(caption.geometry.content)).toBe('Ann Lee\n2026-10-12')
    // Borderless, unfilled, the text in the ink color at a quarter of the mark's height.
    expect(caption.style).toMatchObject({ lineWidthMm: 0, fillColor: null, opacity: 1 })
    expect(caption.style.font).toMatchObject({ color: '#0000ff', sizePt: 8.5, align: 'left' })
    expect(caption.geometry.paddingMm).toBe(0)
    expect(caption.geometry.fit).toBe('grow')
    // Left edges together, the text box a small gap below the mark.
    const mark = stamp.geometry.box
    const box = caption.geometry.box
    expect(box.center.x - box.widthMm / 2).toBeCloseTo(mark.center.x - mark.widthMm / 2)
    expect(box.center.y + box.heightMm / 2).toBeCloseTo(
      mark.center.y - mark.heightMm / 2 - SIGNATURE_CAPTION.gapRatio * mark.heightMm,
    )
    expect(box.widthMm).toBeGreaterThanOrEqual(mark.widthMm)
    // Two lines of 8.5 pt at the default line spacing.
    expect(box.heightMm).toBeGreaterThan(2 * 8.5 * MM_PER_POINT)
    expect(box.heightMm).toBeLessThan(3 * 8.5 * MM_PER_POINT)
    expect(markupErrors(markupOf(caption))).toEqual([])
  })

  it('turns the text box with the mark, so it stays under it', async () => {
    const { context, at } = setup()
    const tool = pdfSignatureTool(await runOf(ANN), toolEnv({ showName: true, showDate: true }))
    const { commits } = run(
      tool,
      [typed(PDF_SPACE_FIELD, true), { type: 'click', pointer: at({ x: 60, y: 60 }) }],
      context,
    )
    const mark = stampOf(commits[0]).geometry.box
    expect(mark).toEqual({ center: { x: 60, y: 60 }, widthMm: 48, heightMm: 12, rotationDeg: 90 })
    // A quarter turn counterclockwise takes the mark's underside to the right, its left edge down.
    const box = textBoxOf(commits[1]).geometry.box
    expect(box.rotationDeg).toBe(90)
    expect(box.center.x - box.heightMm / 2).toBeCloseTo(
      60 + 6 + SIGNATURE_CAPTION.gapRatio * mark.heightMm,
    )
    expect(box.center.y - box.widthMm / 2).toBeCloseTo(60 - 24)
  })

  it('writes the date of the day in the preferences’ format, read at placement', async () => {
    const { context, at } = setup()
    const env = toolEnv({ showDate: true, dateFormat: 'medium' })
    const tool = pdfSignatureTool(await runOf(ANN), env)
    let state = tool.begin(context)
    const click: PdfToolEvent = { type: 'click', pointer: at({ x: 60, y: 60 }) }
    const first = tool.reduce(state, click, context)
    expect(plainText(textBoxOf(first.commit![1]).geometry.content)).toBe('Oct 12, 2026')
    // The dialog changes the format while the tool is armed.
    env.preferences.update({ dateFormat: 'eu' })
    state = first.state
    const second = tool.reduce(state, click, context)
    expect(plainText(textBoxOf(second.commit![1]).geometry.content)).toBe('12.10.2026')
  })

  it('skips the name for initials', async () => {
    const { context, at } = setup()
    const click: PdfToolEvent = { type: 'click', pointer: at({ x: 60, y: 60 }) }
    const nameOnly = run(
      pdfSignatureTool(await runOf(ANN, 'initials'), toolEnv({ showName: true })),
      [click],
      context,
    )
    expect(nameOnly.commits.map((draft) => draft.kind)).toEqual(['stamp'])
    expect(nameOnly.steps[0].commitOptions).toEqual({ rememberStyles: false })
    const both = run(
      pdfSignatureTool(await runOf(ANN, 'initials'), toolEnv({ showName: true, showDate: true })),
      [click],
      context,
    )
    expect(both.steps[0].commitOptions?.group).toEqual({ name: 'Initials' })
    const caption = textBoxOf(both.commits[1])
    expect(plainText(caption.geometry.content)).toBe('2026-10-12')
    // 8 mm initials: the smallest font size.
    expect(caption.style.font?.sizePt).toBe(SIGNATURE_CAPTION.minSizePt)
  })

  it('scales the text with a mark dragged larger, and writes black under a picture', async () => {
    const { context, at } = setup()
    const drag: PdfToolEvent[] = [
      { type: 'drag-start', pointer: at({ x: 10, y: 100 }) },
      { type: 'drag', pointer: at({ x: 106, y: 200 }) },
      { type: 'drag-end', pointer: at({ x: 106, y: 200 }) },
    ]
    const large = run(
      pdfSignatureTool(await runOf(ANN), toolEnv({ showName: true })),
      drag,
      context,
    )
    expect(stampOf(large.commits[0]).geometry.box.heightMm).toBeCloseTo(24)
    expect(textBoxOf(large.commits[1]).style.font?.sizePt).toBe(17)
    expect(signatureCaptionSizePt(24)).toBe(17)
    expect(signatureCaptionSizePt(12)).toBe(8.5)

    const picture = run(
      pdfSignatureTool(await runOf(BEN), toolEnv({ showName: true })),
      [typed('style.opacityPct', 50), { type: 'click', pointer: at({ x: 60, y: 60 }) }],
      context,
    )
    const caption = textBoxOf(picture.commits[1])
    expect(plainText(caption.geometry.content)).toBe('Ben Ito')
    expect(caption.style.font?.color).toBe('#000000')
    expect(caption.style.opacity).toBe(0.5)
  })

  it('shows the mark and its text box in the preview', async () => {
    const { context, at } = setup()
    const tool = pdfSignatureTool(await runOf(ANN), toolEnv({ showDate: true }))
    const begun = tool.begin(context)
    expect(tool.preview(begun, context)).toBeNull()
    const hover = tool.reduce(begun, { type: 'move', pointer: at({ x: 60, y: 60 }) }, context)
    const ghost = tool.preview(hover.state, context)
    expect(ghost?.pageId).toBe('page-1')
    expect(ghost?.drafts.map((markup) => markup.kind)).toEqual(['stamp', 'text-box'])
    expect(new Set(ghost?.drafts.map((markup) => markup.id)).size).toBe(2)
    const dragging = run(
      tool,
      [
        { type: 'drag-start', pointer: at({ x: 10, y: 10 }) },
        { type: 'drag', pointer: at({ x: 90, y: 90 }) },
      ],
      context,
    )
    const [mark, text] = tool.preview(dragging.state, context)?.drafts ?? []
    expect(mark.kind === 'stamp' && mark.geometry.box.heightMm).toBe(20)
    expect(text.kind).toBe('text-box')
  })
})

describe('Signature tool commit', () => {
  /** Commits a step's drafts as the host does. */
  const commit = (
    history: ReturnType<typeof markupHistory>,
    context: PdfToolContext,
    drafts: PdfMarkupDraft[],
    options?: PdfDraftCommitOptions,
  ) => {
    let n = 0
    return commitMarkupDrafts(
      {
        history: () => history,
        author: fixedMarkupAuthor('Ann'),
        styles: context.styles,
        newId: () => `m${++n}`,
      },
      drafts,
      options,
    )
  }

  it('adds the stamp and its text box as one group in one undo step', async () => {
    const history = markupHistory()
    const { context, at } = setup(history.document)
    const tool = pdfSignatureTool(await runOf(ANN), toolEnv({ showName: true, showDate: true }))
    const { steps } = run(tool, [{ type: 'click', pointer: at({ x: 60, y: 60 }) }], context)
    const result = await commit(history, context, steps[0].commit!, steps[0].commitOptions)
    expect(result).toMatchObject({ status: 'committed', ids: ['m1', 'm2'], groupId: 'm3' })
    const { markups, groups } = history.document.records
    expect(markups.map((markup) => [markup.kind, markup.subject, markup.author])).toEqual([
      ['stamp', 'Signature', 'Ann'],
      ['text-box', 'Text Box', 'Ann'],
    ])
    expect(groups).toMatchObject([{ id: 'm3', pageId: 'page-1', name: 'Signature' }])
    expect(markups.every((markup) => markup.groupId === 'm3')).toBe(true)
    // One undo takes the stamp, the text box and the group away; one redo brings them back.
    history.undo()
    expect(history.document.records.markups).toEqual([])
    expect(history.document.records.groups).toEqual([])
    expect(history.canUndo).toBe(false)
    history.redo()
    expect(history.document.records.markups).toHaveLength(2)
    expect(history.document.records.groups).toHaveLength(1)
  })

  it('starts in the signature’s color and leaves the stamp default style alone', async () => {
    const history = markupHistory()
    const { context, at } = setup(history.document)
    const remembered = { ...context.styles.read('stamp'), strokeColor: '#008000', opacity: 0.4 }
    context.styles.write('stamp', remembered)
    const textDefault = context.styles.read('text-box')
    const tool = pdfSignatureTool(await runOf(ANN), toolEnv({ showDate: true }))
    const { steps } = run(tool, [{ type: 'click', pointer: at({ x: 60, y: 60 }) }], context)
    const stamp = stampOf(steps[0].commit![0])
    expect(stamp.style).toMatchObject({ strokeColor: '#0000ff', opacity: 1 })
    const result = await commit(history, context, steps[0].commit!, steps[0].commitOptions)
    expect(result.status).toBe('committed')
    expect(context.styles.read('stamp')).toEqual(remembered)
    expect(context.styles.read('text-box')).toEqual(textDefault)
  })

  it('still remembers the style of every other tool’s commit, and groups only on request', async () => {
    const history = markupHistory()
    const { context, at } = setup(history.document)
    const tool = pdfSignatureTool(await runOf(ANN), toolEnv({ showDate: true }))
    const { steps } = run(
      tool,
      [typed('style.strokeColor', '#ff00ff'), { type: 'click', pointer: at({ x: 60, y: 60 }) }],
      context,
    )
    // The same drafts committed plainly, as a tool without `commitOptions`.
    const result = await commit(history, context, steps[1].commit!)
    expect(result).toMatchObject({ status: 'committed', ids: ['m1', 'm2'] })
    expect(result.status === 'committed' && result.groupId).toBeUndefined()
    expect(history.document.records.groups).toEqual([])
    expect(context.styles.read('stamp').strokeColor).toBe('#ff00ff')
  })
})

describe('Signature tool bar', () => {
  it('shows the dropdown, Name, Date, Color and Opacity; no Name for initials, no Color for a picture', async () => {
    const { context } = setup()
    const tool = pdfSignatureTool(await runOf(ANN), toolEnv({ showDate: true }))
    const row = tool.statusRow!(tool.begin(context), context, null)
    expect(row).toMatchObject({
      title: 'Signature',
      keys: PDF_SIGNATURE_CHORD,
      prompt: 'Click to place the signature, or drag its size. Space turns it 90°.',
      error: null,
    })
    expect(PDF_SIGNATURE_CHORD).toBe('SI')
    expect(tool).toMatchObject({ id: 'pdf-signature', kind: 'stamp', label: 'Signature' })
    expect(row.row?.fields).toMatchObject([
      {
        kind: 'signature',
        field: SIGNATURE_ENTRY_FIELD,
        label: 'Signature',
        current: { signatureId: 'sig-ann', mark: 'signature' },
        fallback: 'Ann Lee',
      },
      { kind: 'toggle', field: SIGNATURE_NAME_FIELD, label: 'Name', on: false },
      { kind: 'toggle', field: SIGNATURE_DATE_FIELD, label: 'Date', on: true },
      {
        kind: 'line-style',
        widthPt: null,
        pattern: null,
        color: { value: '#0000ff', mixed: false },
        colorLabel: 'Color',
      },
      { kind: 'slider', field: 'style.opacityPct', value: 100 },
    ])

    const initials = pdfSignatureTool(await runOf(ANN, 'initials'), toolEnv())
    const initialsRow = initials.statusRow!(initials.begin(context), context, null)
    expect(initialsRow.title).toBe('Initials')
    expect(initialsRow.prompt).toBe(
      'Click to place the initials, or drag its size. Space turns it 90°.',
    )
    expect(initialsRow.row?.fields.map((field) => field.kind)).toEqual([
      'signature',
      'toggle',
      'line-style',
      'slider',
    ])
    expect(initialsRow.row?.fields[1]).toMatchObject({ field: SIGNATURE_DATE_FIELD })

    const picture = pdfSignatureTool(await runOf(BEN), toolEnv())
    const pictureRow = picture.statusRow!(picture.begin(context), context, null)
    expect(pictureRow.row?.fields.map((field) => field.kind)).toEqual([
      'signature',
      'toggle',
      'toggle',
      'slider',
    ])
  })

  it('reads the release prompt while dragging, and typed color and opacity', async () => {
    const { context, at } = setup()
    const tool = pdfSignatureTool(await runOf(ANN), toolEnv())
    const { state, steps, commits } = run(
      tool,
      [
        typed('style.strokeColor', '#008000'),
        typed('style.opacityPct', 40),
        typed('style.strokeColor', 'not a color'),
        typed('style.opacityPct', 0),
        { type: 'click', pointer: at({ x: 60, y: 60 }) },
        { type: 'drag-start', pointer: at({ x: 10, y: 10 }) },
      ],
      context,
    )
    expect(stampOf(commits[0]).style).toMatchObject({ strokeColor: '#008000', opacity: 0.4 })
    expect(steps[4].state.style).toMatchObject({ strokeColor: '#008000', opacity: 0.4 })
    expect(tool.statusRow!(state, context, null).prompt).toBe('Release to place the signature.')
  })

  it('remembers the Name and Date switches and the last used entry per browser', async () => {
    const { context } = setup()
    const env = toolEnv()
    const tool = pdfSignatureTool(await runOf(ANN, 'initials'), env)
    expect(env.preferences.get().lastUsed).toBeNull()
    const begun = tool.begin(context)
    expect(env.preferences.get().lastUsed).toEqual({ signatureId: 'sig-ann', mark: 'initials' })
    expect(begun).toMatchObject({ showName: false, showDate: false })
    const { state } = run(
      tool,
      [typed(SIGNATURE_NAME_FIELD, true), typed(SIGNATURE_DATE_FIELD, true)],
      context,
    )
    expect(state).toMatchObject({ showName: true, showDate: true })
    expect(env.preferences.get()).toMatchObject({ showName: true, showDate: true })
    // The next run starts with them; a value that is no switch changes nothing.
    const next = pdfSignatureTool(await runOf(ANN), env)
    expect(next.begin(context)).toMatchObject({ showName: true, showDate: true })
    expect(run(next, [typed(SIGNATURE_DATE_FIELD, 'yes')], context).state.showDate).toBe(true)
    // Art that is no saved entry's leaves the last used entry as it is.
    const similar = signatureSimilarRun(
      { source: { kind: 'signature', name: 'X', mark: 'signature', art: STROKE }, aspect: 4 },
      { strokeColor: '#ff0000', opacity: 0.5 },
    )
    const placed = pdfSignatureTool(similar, env)
    expect(placed.begin(context).style).toMatchObject({ strokeColor: '#ff0000', opacity: 0.5 })
    expect(env.preferences.get().lastUsed).toEqual({ signatureId: 'sig-ann', mark: 'signature' })
    expect(placed.statusRow!(placed.begin(context), context, null).row?.fields[0]).toMatchObject({
      current: null,
      fallback: 'X',
    })
  })

  it('hands the dropdown’s choices to the app as requests', async () => {
    const { context } = setup()
    const requests: PdfSignatureRequest[] = []
    const tool = withSignatureRequests(pdfSignatureTool(await runOf(ANN), toolEnv()), (request) =>
      requests.push(request),
    )
    const choices: PdfSignatureRequest[] = [
      { kind: 'use', signatureId: 'sig-ben', mark: 'signature' },
      { kind: 'new' },
      { kind: 'edit', signatureId: 'sig-ann' },
      { kind: 'edit' },
    ]
    const { steps, commits } = run(
      tool,
      [
        ...choices.map((choice) => typed(SIGNATURE_ENTRY_FIELD, signatureRequestValue(choice))),
        typed(SIGNATURE_ENTRY_FIELD, 'nonsense'),
        typed(SIGNATURE_ENTRY_FIELD, signatureRequestValue({ kind: 'use' } as never)),
      ],
      context,
    )
    expect(requests).toEqual(choices)
    expect(steps.every((step) => !step.done)).toBe(true)
    expect(commits).toEqual([])
  })
})
