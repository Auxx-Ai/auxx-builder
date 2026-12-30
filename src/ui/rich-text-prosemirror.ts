/**
 * The rich text editor's ProseMirror schema and the conversion between it and the saved run model
 * (`src/model/rich-text.ts`). Shared (R4): nothing here knows a PDF or a design.
 *
 * The schema mirrors the run model one to one, so the conversion is lossless:
 * - one `paragraph` node per `RichParagraph`, its attributes the paragraph's optional values
 *   (`null` where the paragraph leaves them to the defaults);
 * - one mark per run property, its `value` attribute the run's own value. A mark is an override:
 *   absent means the defaults' value, so "not bold in a bold box" is a `bold` mark with `false`.
 *
 * Commit runs `richTextFromDoc`, which normalizes against the defaults (equal neighbouring runs
 * merged, empty runs dropped, values equal to the defaults removed): model → document → model
 * gives the normalized model back (`rich-text-prosemirror.test.ts`).
 *
 * A run of another kind (the design's parameter reference, `RichReferenceRun`) is a `reference`
 * node: an inline atom holding the reference (the run without its emphasis) and a label, with the
 * run's emphasis as marks like any text. What a reference shows and which references there are is
 * the host's (`RichTextReferenceHost` of `rich-text-editor.ts`).
 *
 * Loaded only with the editor (`rich-text-field.tsx` imports it lazily): `prosemirror-model` must
 * not reach the first chunk.
 */
import { type Mark, type MarkSpec, type Node, type NodeSpec, Schema } from 'prosemirror-model'
import type { ParameterTextReference } from '../model/parameter-text'
import {
  isCountedListKind,
  isLiteralRun,
  normalizeRichText,
  type RichList,
  type RichParagraph,
  type RichRun,
  type RichRunOf,
  type RichText,
  type RichTextDefaults,
} from '../model/rich-text'

/** Run properties that are marks (every `RichRun` key but `text`). */
export const RICH_MARK_KEYS = [
  'family',
  'sizePt',
  'bold',
  'italic',
  'underline',
  'strike',
  'color',
  'highlight',
  'script',
  'caps',
] as const satisfies readonly Exclude<keyof RichRun, 'text'>[]
export type RichMarkKey = (typeof RICH_MARK_KEYS)[number]

/** Paragraph attributes (every `RichParagraph` key but `runs`, the list split in three). */
export interface RichParagraphAttrs {
  align: RichParagraph['align'] | null
  listKind: RichList['kind'] | null
  listLevel: RichList['level']
  listStart: number | null
  lineSpacing: number | null
  spaceBeforePt: number | null
  spaceAfterPt: number | null
  /** Kept as it is: the editor shows the default stops only. */
  tabStopsMm: number[] | null
}

export const EMPTY_PARAGRAPH_ATTRS: Readonly<RichParagraphAttrs> = Object.freeze({
  align: null,
  listKind: null,
  listLevel: 0,
  listStart: null,
  lineSpacing: null,
  spaceBeforePt: null,
  spaceAfterPt: null,
  tabStopsMm: null,
})

/** A mark replaces another of its own type only: one value per property per character. */
const markSpec = (key: RichMarkKey): MarkSpec => ({
  attrs: { value: {} },
  excludes: key,
  inclusive: true,
  // The editor draws the resolved look through decorations (`rich-text-editor.ts`); the mark's
  // own element only names it, for copying inside the editor.
  toDOM: (mark) => [
    'span',
    { 'data-rich-mark': mark.type.name, 'data-value': String(mark.attrs.value) },
  ],
  parseDOM: [],
})

const paragraph: NodeSpec = {
  content: 'inline*',
  marks: '_',
  group: 'block',
  attrs: Object.fromEntries(
    Object.entries(EMPTY_PARAGRAPH_ATTRS).map(([key, value]) => [key, { default: value }]),
  ),
  toDOM: () => ['p', 0],
  parseDOM: [{ tag: 'p' }],
}

/** A reference node's attributes: the reference (no emphasis) and the label it shows. */
export interface RichReferenceAttrs {
  reference: ParameterTextReference
  label: string
}

/** The text a reference shows without a host (copies, tests): its label, else its parameter. */
export const referenceNodeLabel = (attrs: RichReferenceAttrs): string =>
  attrs.label || attrs.reference.label || attrs.reference.parameterId

/** Reads an editor-copied reference (`data-rich-reference`); null when it is not one. */
export function parseRichReference(json: string | null | undefined): ParameterTextReference | null {
  if (!json) return null
  try {
    const value = JSON.parse(json) as Record<string, unknown>
    if (
      value?.kind !== 'reference' ||
      typeof value.source !== 'string' ||
      typeof value.parameterId !== 'string'
    )
      return null
    return value as unknown as ParameterTextReference
  } catch {
    return null
  }
}

/** A parameter reference inside the text: one atomic character with the run's marks. */
const reference: NodeSpec = {
  inline: true,
  group: 'inline',
  atom: true,
  selectable: true,
  draggable: false,
  marks: '_',
  attrs: { reference: { default: null }, label: { default: '' } },
  toDOM: (node) => [
    'span',
    {
      'data-rich-reference': JSON.stringify(node.attrs.reference),
      class: 'auxx-rich-text-reference',
      contenteditable: 'false',
    },
    referenceNodeLabel(node.attrs as RichReferenceAttrs),
  ],
  parseDOM: [
    {
      tag: 'span[data-rich-reference]',
      getAttrs: (dom) => {
        const parsed = parseRichReference((dom as HTMLElement).getAttribute('data-rich-reference'))
        return parsed ? { reference: parsed, label: parsed.label ?? '' } : false
      },
    },
  ],
}

/** The editor's schema: a document of paragraphs of text and references, one mark per run property. */
export const richTextSchema = new Schema({
  nodes: {
    doc: { content: 'paragraph+' },
    paragraph,
    text: { group: 'inline' },
    reference,
  },
  marks: Object.fromEntries(RICH_MARK_KEYS.map((key) => [key, markSpec(key)])) as Record<
    RichMarkKey,
    MarkSpec
  >,
})

/** A run's mark values, read from a node's marks. */
export function runFormatOfMarks(marks: readonly Mark[]): Omit<RichRun, 'text'> {
  const out: Record<string, unknown> = {}
  for (const mark of marks) out[mark.type.name] = mark.attrs.value
  return out as Omit<RichRun, 'text'>
}

/** The marks of a run's own values. */
export function marksOfRun(run: Omit<RichRun, 'text'>): Mark[] {
  const marks: Mark[] = []
  for (const key of RICH_MARK_KEYS) {
    const value = run[key]
    if (value !== undefined) marks.push(richTextSchema.marks[key].create({ value }))
  }
  return marks
}

/** A paragraph's attributes. */
export function paragraphAttrs(paragraph: Omit<RichParagraph, 'runs'>): RichParagraphAttrs {
  return {
    align: paragraph.align ?? null,
    listKind: paragraph.list?.kind ?? null,
    listLevel: paragraph.list?.level ?? 0,
    listStart: paragraph.list?.start ?? null,
    lineSpacing: paragraph.lineSpacing ?? null,
    spaceBeforePt: paragraph.spaceBeforePt ?? null,
    spaceAfterPt: paragraph.spaceAfterPt ?? null,
    tabStopsMm: paragraph.tabStopsMm ? [...paragraph.tabStopsMm] : null,
  }
}

/** A paragraph node's values (without runs), from its attributes. */
export function paragraphOfAttrs(attrs: RichParagraphAttrs): Omit<RichParagraph, 'runs'> {
  const out: Omit<RichParagraph, 'runs'> = {}
  if (attrs.align !== null && attrs.align !== undefined) out.align = attrs.align
  if (attrs.listKind) {
    out.list = { kind: attrs.listKind, level: attrs.listLevel }
    if (isCountedListKind(attrs.listKind) && attrs.listStart !== null)
      out.list.start = attrs.listStart
  }
  if (attrs.lineSpacing !== null) out.lineSpacing = attrs.lineSpacing
  if (attrs.spaceBeforePt !== null) out.spaceBeforePt = attrs.spaceBeforePt
  if (attrs.spaceAfterPt !== null) out.spaceAfterPt = attrs.spaceAfterPt
  if (attrs.tabStopsMm) out.tabStopsMm = [...attrs.tabStopsMm]
  return out
}

const MARK_KEYS: readonly string[] = RICH_MARK_KEYS

/** A reference run without its emphasis: what a reference node holds. */
export function referenceOfRun(run: object): ParameterTextReference {
  return Object.fromEntries(
    Object.entries(run).filter(([key, value]) => !MARK_KEYS.includes(key) && value !== undefined),
  ) as unknown as ParameterTextReference
}

/** A reference node with `marks` (the run's emphasis, the cursor's marks when inserting). */
export function referenceNode(
  reference: ParameterTextReference,
  marks: readonly Mark[] = [],
  label = reference.label ?? '',
): Node {
  return richTextSchema.nodes.reference.create(
    { reference: referenceOfRun(reference), label } satisfies RichReferenceAttrs,
    null,
    marks,
  )
}

/** The node of one run: text with its marks, or a reference (null: an empty literal run). */
function nodeOfRun<F extends string, R extends object>(run: RichRunOf<F, R>): Node | null {
  if (!isLiteralRun(run)) return referenceNode(referenceOfRun(run), marksOfRun(run as RichRun))
  return run.text ? richTextSchema.text(run.text, marksOfRun(run)) : null
}

/** The editor document of saved rich text (at least one paragraph). */
export function docFromRichText<F extends string = string, R extends object = never>(
  content: RichText<F, R>,
): Node {
  const paragraphs: RichParagraph<F, R>[] = content.paragraphs.length
    ? content.paragraphs
    : [{ runs: [] }]
  return richTextSchema.node(
    'doc',
    null,
    paragraphs.map((p) =>
      richTextSchema.node(
        'paragraph',
        paragraphAttrs(p),
        p.runs.map((run) => nodeOfRun(run)).filter((node): node is Node => node !== null),
      ),
    ),
  )
}

/**
 * The rich text of an editor document, unnormalized (one run per text node, a reference node as
 * its reference with its marks' emphasis: `R` is the caller's reference run type).
 */
export function rawRichTextOfDoc<F extends string = string, R extends object = never>(
  doc: Node,
): RichText<F, R> {
  const paragraphs: RichParagraph<F, R>[] = []
  doc.forEach((node) => {
    const runs: RichRunOf<F, R>[] = []
    node.forEach((child) => {
      const format = runFormatOfMarks(child.marks) as Omit<RichRun<F>, 'text'>
      if (child.type === richTextSchema.nodes.reference)
        runs.push({ ...(child.attrs as RichReferenceAttrs).reference, ...format } as unknown as R)
      else runs.push({ text: child.text ?? '', ...format })
    })
    paragraphs.push({ ...(paragraphOfAttrs(node.attrs as RichParagraphAttrs) as object), runs })
  })
  return { paragraphs }
}

/** The saved rich text of an editor document: normalized against `defaults`. */
export const richTextFromDoc = <F extends string>(
  doc: Node,
  defaults: RichTextDefaults<F>,
): RichText<F> => normalizeRichText(rawRichTextOfDoc<F>(doc), defaults)
