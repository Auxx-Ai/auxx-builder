/**
 * The Signature tool: places a saved signature's mark as a `stamp` markup with the `signature`
 * source, by a click (its default height: 12 mm for a signature, 8 mm for initials, the width by
 * its aspect; never a remembered size) or a drag (aspect kept), with the picture placement of the
 * Stamp tool (`../stamp/placement`). Space turns it a quarter turn first. Stays armed until Escape.
 *
 * - **A run** (`SignatureToolRun`) holds what is placed: the stamp source, already with its asset
 *   id when the mark is a picture (`signatureToolRun` stores the PNG before the tool starts, as
 *   Stamp from file does), the saved entry it came from and the ink color to start with.
 * - **The bar:** the Signature dropdown (`./requests`: its choices go to the app), the Name and
 *   Date switches (G7), Color (vector art only; it starts as the signature's color) and Opacity.
 * - **What a placement commits**, as one undo step: the stamp and, with Name or Date on, one text
 *   box under it (`./caption`), grouped with it (`PdfToolStep.commitOptions.group`). The styles
 *   are not remembered, so a signature never changes the default style of ordinary stamps or text
 *   boxes; the tool starts from the first stamp default, not the remembered one, for the same
 *   reason.
 * - **Remembered per browser** (`SignatureToolEnv.preferences`, the app's
 *   `pdfSignaturePreferences()`): the Name and Date switches when they are flipped, and the last
 *   used entry when the tool starts with a saved one (so `SI` arms it again, G2). The date format
 *   is read when a mark is placed, so a change in the dialog applies to the armed tool.
 *
 * - **Signature fields**: a click on a signature form field's widget
 *   (`PdfToolContext.signatureFieldAt`) places the mark fitted into the field's box (aspect and
 *   turn kept, centred), and the ghost shows it there; it stays a stamp markup. A drag places as
 *   anywhere.
 *
 * WIRING for `SIG-f`:
 * - Start from a saved signature: `const made = await signatureToolRun(signature, role, session)`;
 *   on `ok`, `startTool(PDF_SIGNATURE_TOOL_ID, { tool: withSignatureRequests(
 *   pdfSignatureTool(made.run), onRequest) })`. `SI` uses `preferences.lastUsed` (falling back to
 *   the first saved signature when that one is gone, to the dialog when none is saved).
 * - The dialog's Done, opened from the tool or by `SI` without a signature: the same call with the
 *   open signature and the role `signature`.
 * - Create similar on a placed signature: `createSimilarSource` returns `signature` (the source
 *   and its aspect); start with `signatureSimilarRun(source.signature, source.style,
 *   pdfSignatureStore().get())` before `createSimilarRun`, which has no tool for stamps.
 * - The dropdown's requests: see `./requests`.
 */
import { withTraits } from '../../../shell/tools/hosted-tool-traits'
import {
  SIGNATURE_FALLBACK_COLOR,
  signatureDefaultSizeMm,
  vectorArtAspect,
} from '../../markups/geometry/signature'
import {
  defaultMarkupStyle,
  type PdfMarkupBox,
  type PdfMarkupStyle,
  oneOpacity,
} from '../../model/markup'
import {
  isSignaturePictureArt,
  type PdfSignatureMarkRole,
  type PdfSignatureStampSource,
  SIGNATURE_SUBJECTS,
  stampVectorArt,
} from '../../model/stamp'
import {
  defaultSignaturePreferences,
  formatSignatureDate,
  markAspect,
  type PdfSignature,
  type PdfSignatureBook,
  type PdfSignatureLastUsed,
  type PdfSignaturePreferences,
  type PdfSignaturePreferencesStore,
  pdfSignaturePreferences,
  signatureMark,
} from '../../signatures'
import { fitBoxInRect } from '../../forms/field-values'
import { base64ToBytes } from '../../signatures/make/image'
import {
  applyStyleField,
  markupFromDraft,
  PDF_DRAWING_TRAITS,
  PDF_SPACE_FIELD,
  type PdfMarkupDraft,
  type PdfToolContext,
  type PdfToolEvent,
  type PdfToolPreview,
  type PdfToolStatusRow,
  pagePointer,
  styleStatusFields,
} from '../common'
import type { PdfMarkupAssetPort } from '../image/image-file'
import {
  beginPicturePlacement,
  boxTurnedOver,
  type PicturePlacementState,
  previewBox,
  reducePicturePlacement,
  sizeOnPage,
  turnPlacement,
} from '../stamp/placement'
import { stampDraft } from '../stamp/stamp-tool'
import { signatureCaptionDraft } from './caption'
import { parseSignatureRequest, type PdfSignatureTool, type PdfSignatureToolStep } from './requests'

export const PDF_SIGNATURE_TOOL_ID = 'pdf-signature'
export const PDF_SIGNATURE_CHORD = 'SI'
/** The bar field of the Signature dropdown (its values: `signatureRequestValue`). */
export const SIGNATURE_ENTRY_FIELD = 'signature.entry'
/** The bar's Name and Date switches. */
export const SIGNATURE_NAME_FIELD = 'signature.showName'
export const SIGNATURE_DATE_FIELD = 'signature.showDate'

export const NO_INITIALS_MESSAGE = 'This signature has no initials.'
export const UNREADABLE_SIGNATURE_MESSAGE = 'The picture of this signature cannot be read.'

/** What one run of the tool places. */
export interface SignatureToolRun {
  /** The stamp source; a picture mark's file is already in the asset store. */
  source: PdfSignatureStampSource
  /** The mark's width ÷ height, which every placement keeps. */
  aspect: number
  /**
   * The saved signature and mark this is (the dropdown's current entry, remembered as last used);
   * null for art that is no saved entry's (Create similar on a placed signature).
   */
  entry: PdfSignatureLastUsed | null
  /** The ink color to start with, `#rrggbb` (the saved signature's; unused by a picture). */
  color: string
  /** The opacity to start with, 0 to 1 (Create similar); absent: 1. */
  opacity?: number
}

/** The preferences the tool reads and writes (`pdfSignaturePreferences()`, or memory in tests). */
export type SignatureToolPreferences = Pick<PdfSignaturePreferencesStore, 'get' | 'update'>

/** What the tool takes from outside its state: the per-browser preferences and the clock. */
export interface SignatureToolEnv {
  preferences: SignatureToolPreferences
  /** The moment of a placement (its day is the Date line). */
  now(): Date
}

/** The app's environment: the browser's signature preferences and the system clock. */
export const appSignatureToolEnv = (): SignatureToolEnv => ({
  preferences: pdfSignaturePreferences(),
  now: () => new Date(),
})

/** Preferences kept in memory (tests). */
export function memorySignatureToolPreferences(
  seed: Partial<PdfSignaturePreferences> = {},
): SignatureToolPreferences {
  let current: PdfSignaturePreferences = { ...defaultSignaturePreferences(null), ...seed }
  return {
    get: () => current,
    update: (change) => {
      current = { ...current, ...change }
    },
  }
}

export interface SignatureToolState extends PicturePlacementState {
  source: PdfSignatureStampSource
  /** The stamp's style: `strokeColor` is the ink color of vector art. */
  style: PdfMarkupStyle
  /** The Name and Date switches as the bar shows them. */
  showName: boolean
  showDate: boolean
  /** The box a click places in the signature field under the cursor (F12), or null. */
  fieldBox?: { pageId: string; box: PdfMarkupBox } | null
}

// ── Runs ─────────────────────────────────────────────────────────────────────────────────────

/**
 * The run that places `role` of a saved `signature`. A picture mark's PNG is stored through `port`
 * (the session: `putAsset`, by SHA-256) first. Refused (a message) for initials the signature does
 * not have and for a picture that cannot be read.
 */
export async function signatureToolRun(
  signature: PdfSignature,
  role: PdfSignatureMarkRole,
  port: PdfMarkupAssetPort,
): Promise<{ status: 'ok'; run: SignatureToolRun } | { status: 'refused'; message: string }> {
  const mark = signatureMark(signature, role)
  if (!mark) return { status: 'refused', message: NO_INITIALS_MESSAGE }
  let art: PdfSignatureStampSource['art']
  if (mark.kind === 'image') {
    const bytes = base64ToBytes(mark.png)
    if (!bytes?.length) return { status: 'refused', message: UNREADABLE_SIGNATURE_MESSAGE }
    const { id } = await port.putAsset(bytes, 'image/png')
    art = { assetId: id, mediaType: 'image/png' }
  } else art = structuredClone(mark.art)
  return {
    status: 'ok',
    run: {
      source: { kind: 'signature', name: signature.name, mark: role, art },
      aspect: markAspect(mark),
      entry: { signatureId: signature.id, mark: role },
      color: signature.color,
    },
  }
}

/**
 * The saved entry a placed signature's source was copied from, or null: the mark of the same role
 * whose vector art is the same. A picture cannot be told from its asset id, and a saved signature
 * edited since no longer matches.
 */
export function signatureEntryOfSource(
  book: PdfSignatureBook,
  source: PdfSignatureStampSource,
): PdfSignatureLastUsed | null {
  if (isSignaturePictureArt(source.art)) return null
  const art = JSON.stringify(source.art)
  for (const signature of book.signatures) {
    const mark = signatureMark(signature, source.mark)
    if (mark && mark.kind !== 'image' && JSON.stringify(mark.art) === art)
      return { signatureId: signature.id, mark: source.mark }
  }
  return null
}

/**
 * The run Create similar starts on a placed signature (`createSimilarSource(...).signature`): its
 * art, color and opacity. With `book`, the dropdown shows the saved entry the art matches as
 * current; else none.
 */
export function signatureSimilarRun(
  similar: { source: PdfSignatureStampSource; aspect: number },
  style: Pick<PdfMarkupStyle, 'strokeColor' | 'opacity'>,
  book?: PdfSignatureBook,
): SignatureToolRun {
  return {
    source: structuredClone(similar.source),
    aspect: similar.aspect,
    entry: book ? signatureEntryOfSource(book, similar.source) : null,
    color: style.strokeColor ?? SIGNATURE_FALLBACK_COLOR,
    opacity: style.opacity,
  }
}

// ── The tool ─────────────────────────────────────────────────────────────────────────────────

/** The aspect of a run's mark: vector art's own, else the run's. */
const runAspect = (run: SignatureToolRun): number => {
  const art = stampVectorArt(run.source)
  return art ? vectorArtAspect(art) : run.aspect
}

export function beginSignatureTool(
  run: SignatureToolRun,
  env: SignatureToolEnv,
): SignatureToolState {
  const preferences = env.preferences.get()
  const last = preferences.lastUsed
  if (run.entry && (last?.signatureId !== run.entry.signatureId || last.mark !== run.entry.mark))
    env.preferences.update({ lastUsed: { ...run.entry } })
  return {
    ...beginPicturePlacement(signatureDefaultSizeMm(run.source.mark, runAspect(run))),
    source: structuredClone(run.source),
    // The first stamp default, not the remembered one: a signature has its own color.
    style: {
      ...defaultMarkupStyle('stamp'),
      strokeColor: run.color,
      ...oneOpacity(run.opacity ?? 1),
    },
    showName: preferences.showName,
    showDate: preferences.showDate,
  }
}

/** What a placement in `box` commits: the stamp, then the name and date text box when on. */
export function signatureDrafts(
  state: Pick<SignatureToolState, 'source' | 'style' | 'showName' | 'showDate'>,
  pageId: string,
  box: PdfMarkupBox,
  env: SignatureToolEnv,
): PdfMarkupDraft[] {
  const caption = signatureCaptionDraft(pageId, {
    box,
    mark: state.source.mark,
    name: state.source.name,
    showName: state.showName,
    showDate: state.showDate,
    date: state.showDate ? formatSignatureDate(env.now(), env.preferences.get().dateFormat) : '',
    // A picture keeps its own colors: its text is black.
    color: stampVectorArt(state.source)
      ? (state.style.strokeColor ?? SIGNATURE_FALLBACK_COLOR)
      : SIGNATURE_FALLBACK_COLOR,
    opacity: state.style.opacity,
  })
  return [stampDraft(state, pageId, box), ...(caption ? [caption] : [])]
}

/** The mark fitted into the signature field's box at a page point (F12), or null. */
function signatureFieldBox(
  state: Pick<SignatureToolState, 'natural' | 'rotationDeg'>,
  context: PdfToolContext,
  pageId: string,
  point: { x: number; y: number },
): { pageId: string; box: PdfMarkupBox } | null {
  const rect = context.signatureFieldAt?.(pageId, point)
  if (!rect) return null
  const { widthMm, heightMm } = sizeOnPage(state.natural, state.rotationDeg)
  return { pageId, box: boxTurnedOver(fitBoxInRect(widthMm / heightMm, rect), state.rotationDeg) }
}

/** `state` with the ghost's fitted box over a signature field. */
function withFieldBox(state: SignatureToolState, context: PdfToolContext): SignatureToolState {
  const { hover, anchor } = state
  return {
    ...state,
    fieldBox:
      hover && !anchor ? signatureFieldBox(state, context, hover.page.pageId, hover.point) : null,
  }
}

function reduceSignature(
  state: SignatureToolState,
  event: PdfToolEvent,
  context: PdfToolContext,
  env: SignatureToolEnv,
): PdfSignatureToolStep<SignatureToolState> {
  if (event.type === 'typed') {
    const { field, value } = event.input
    if (field === PDF_SPACE_FIELD) return { state: withFieldBox(turnPlacement(state), context) }
    if (field === SIGNATURE_ENTRY_FIELD) {
      const request = parseSignatureRequest(value)
      return request ? { state, request } : { state }
    }
    if (field === SIGNATURE_NAME_FIELD || field === SIGNATURE_DATE_FIELD) {
      if (typeof value !== 'boolean') return { state }
      const key = field === SIGNATURE_NAME_FIELD ? 'showName' : 'showDate'
      env.preferences.update({ [key]: value })
      return { state: { ...state, [key]: value } }
    }
    const style = applyStyleField(state.style, field, value)
    return { state: style ? { ...state, style } : state }
  }
  // A click on a signature field places the mark fitted into it (F12).
  const clicked =
    event.type === 'click' && !state.anchor && context.signatureFieldAt
      ? pagePointer(event.pointer, context, null)
      : null
  const fitted = clicked
    ? signatureFieldBox(state, context, clicked.page.pageId, clicked.point)
    : null
  const step: ReturnType<typeof reducePicturePlacement> = fitted
    ? {
        state: { ...state, anchor: null, error: '' },
        commit: [stampDraft(state, fitted.pageId, fitted.box)],
      }
    : reducePicturePlacement(
        state,
        event,
        context,
        (pageId, box) => stampDraft(state, pageId, box),
        { repeat: true },
      )
  // The ghost over a signature field shows the fitted box.
  const next = withFieldBox({ ...state, ...step.state }, context)
  const placed = step.commit?.[0]
  if (placed?.kind !== 'stamp') return { ...step, state: next }
  const drafts = signatureDrafts(state, placed.pageId, placed.geometry.box, env)
  return {
    ...step,
    state: next,
    commit: drafts,
    commitOptions: {
      rememberStyles: false,
      ...(drafts.length > 1 ? { group: { name: SIGNATURE_SUBJECTS[state.source.mark] } } : {}),
    },
  }
}

function signaturePreview(state: SignatureToolState, env: SignatureToolEnv): PdfToolPreview | null {
  const shown = (!state.anchor && state.fieldBox) || previewBox(state)
  if (!shown) return null
  return {
    pageId: shown.pageId,
    drafts: signatureDrafts(state, shown.pageId, shown.box, env).map((draft, index) =>
      markupFromDraft(draft, { id: `pdf-tool-draft-${index}`, author: '', now: '' }),
    ),
    markers: [],
    guides: [],
    measurements: [],
  }
}

function signatureStatusRow(state: SignatureToolState, run: SignatureToolRun): PdfToolStatusRow {
  const initials = state.source.mark === 'initials'
  const what = initials ? 'initials' : 'signature'
  return {
    label: 'Signature tool',
    className: 'pdf-tool-status pdf-signature-tool-status',
    slot: 'after',
    title: SIGNATURE_SUBJECTS[state.source.mark],
    keys: PDF_SIGNATURE_CHORD,
    prompt: state.anchor
      ? `Release to place the ${what}.`
      : `Click to place the ${what}, or drag its size. Space turns it 90°.`,
    error: state.error || null,
    row: {
      fields: [
        {
          kind: 'signature',
          field: SIGNATURE_ENTRY_FIELD,
          label: 'Signature',
          current: run.entry ? { ...run.entry } : null,
          fallback: state.source.name,
        },
        // Initials take no printed name.
        ...(initials
          ? []
          : [
              {
                kind: 'toggle' as const,
                field: SIGNATURE_NAME_FIELD,
                label: 'Name',
                tooltip: 'Place the name under the signature',
                on: state.showName,
              },
            ]),
        {
          kind: 'toggle',
          field: SIGNATURE_DATE_FIELD,
          label: 'Date',
          tooltip: `Place today’s date under the ${what}`,
          on: state.showDate,
        },
        // Color for vector art, which we draw in the stroke color; a picture keeps its colors.
        ...styleStatusFields(state.style, {
          lines: false,
          stroke: !!stampVectorArt(state.source),
        }),
      ],
    },
    cancel: { label: 'Cancel signature', command: { run: 'host-cancel' } },
  }
}

/** A Signature tool run placing `run`; `env` defaults to the app's preferences and clock. */
export function pdfSignatureTool(
  run: SignatureToolRun,
  env: SignatureToolEnv = appSignatureToolEnv(),
): PdfSignatureTool<SignatureToolState> {
  return withTraits(
    {
      id: PDF_SIGNATURE_TOOL_ID,
      kind: 'stamp',
      label: 'Signature',
      begin: () => beginSignatureTool(run, env),
      reduce: (state, event, context) => reduceSignature(state, event, context, env),
      preview: (state) => signaturePreview(state, env),
      busy: (state) => !!state.anchor,
      space: () => true,
      statusRow: (state) => signatureStatusRow(state, run),
    } satisfies Omit<PdfSignatureTool<SignatureToolState>, 'traits'>,
    PDF_DRAWING_TRAITS,
  )
}
