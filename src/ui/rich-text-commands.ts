/**
 * Editing commands of the rich text editor: the command API a format bar or the Inspector calls
 * while a text is being edited (RT-f), the keys and the Markdown-like list starts. Every command is
 * a ProseMirror command on the editor state, so it can be tested without a view.
 *
 * Values are resolved against the whole-text defaults (`RichTextDefaults`): a mark saves only an
 * override, so setting a value equal to the default removes the mark.
 *
 * **Command API** (also through `RichTextEditorHandle` of `rich-text-editor.ts`):
 * - `toggleRunFlag(key, defaults)`: bold, italic, underline or strikethrough on the selection (or
 *   the typing marks at the cursor), on unless every character already has it.
 * - `setRunValue(key, value, defaults)`: one run property on the selection; `undefined` clears it
 *   (back to the default, no highlight, no script).
 * - `toggleScript('super' | 'sub', defaults)`.
 * - `toggleCaps(defaults)`: all caps on the selection, on unless every character already has it (no
 *   default: caps is never a whole-text value).
 * - `setParagraphValues(values)`: alignment, line spacing, space before and after of every
 *   paragraph the selection touches (`null` back to the default).
 * - `toggleList(kind)` (bullets, numbers, `letter` and `letter-upper`), `shiftListLevel(±1)`.
 * - `insertSymbol(text)`: types text with the marks at the cursor (the symbol picker).
 * - `readFormat(state, defaults)`: the resolved values at the cursor or over the selection, with
 *   `RICH_TEXT_MIXED` where the selection differs.
 */
import { baseKeymap, chainCommands, splitBlockAs } from 'prosemirror-commands'
import { history, redo, undo } from 'prosemirror-history'
import { InputRule, inputRules } from 'prosemirror-inputrules'
import { keymap } from 'prosemirror-keymap'
import type { Mark, MarkType, Node } from 'prosemirror-model'
import type { Command, EditorState, Plugin, Transaction } from 'prosemirror-state'
import type {
  RichList,
  RichListKind,
  RichRun,
  RichScript,
  RichTextAlign,
  RichTextDefaults,
} from '../model/rich-text'
import { type RichMarkKey, type RichParagraphAttrs, richTextSchema } from './rich-text-prosemirror'

/** A value that differs across the selection. */
export const RICH_TEXT_MIXED = 'mixed' as const
export type Mixed<T> = T | typeof RICH_TEXT_MIXED

export type RichFlagKey = 'bold' | 'italic' | 'underline' | 'strike'
type RunValues = Required<Omit<RichRun, 'text' | 'highlight' | 'script' | 'caps'>> &
  Pick<RichRun, 'highlight' | 'script' | 'caps'>

/** The resolved formatting at the cursor or over the selection (format bar, Inspector). */
export interface RichTextFormat {
  family: Mixed<string>
  sizePt: Mixed<number>
  bold: Mixed<boolean>
  italic: Mixed<boolean>
  underline: Mixed<boolean>
  strike: Mixed<boolean>
  color: Mixed<string>
  /** `null`: no highlight. */
  highlight: Mixed<string | null>
  /** All caps (`false` where no run has it); always set by `readFormat`. */
  caps?: Mixed<boolean>
  /** `null`: on the baseline. */
  script: Mixed<RichScript | null>
  align: Mixed<RichTextAlign>
  /** `null`: not a list item. */
  list: Mixed<{ kind: RichListKind; level: RichList['level'] } | null>
  lineSpacing: Mixed<number>
  spaceBeforePt: Mixed<number>
  spaceAfterPt: Mixed<number>
}

const markType = (key: RichMarkKey): MarkType => richTextSchema.marks[key]

/** A run property's value under `marks`, the default where no mark overrides it. */
function resolvedRun(marks: readonly Mark[], defaults: RichTextDefaults): RunValues {
  const out: RunValues = {
    family: defaults.family,
    sizePt: defaults.sizePt,
    bold: defaults.bold,
    italic: defaults.italic,
    underline: defaults.underline,
    strike: defaults.strike,
    color: defaults.color,
  }
  for (const mark of marks)
    (out as unknown as Record<string, unknown>)[mark.type.name] = mark.attrs.value
  return out
}

/** The marks typing at the cursor takes. */
const cursorMarks = (state: EditorState): readonly Mark[] =>
  state.storedMarks ?? state.selection.$from.marks()

/**
 * The marks of each selected stretch of text or reference chip (the cursor's marks when none is
 * selected).
 */
function selectedMarkSets(state: EditorState): (readonly Mark[])[] {
  const { from, to, empty } = state.selection
  if (empty) return [cursorMarks(state)]
  const sets: (readonly Mark[])[] = []
  state.doc.nodesBetween(from, to, (node) => {
    if (node.isInline) sets.push(node.marks)
  })
  return sets.length ? sets : [cursorMarks(state)]
}

/** The paragraphs the selection touches. */
function selectedParagraphs(state: EditorState): { node: Node; pos: number }[] {
  const { from, to } = state.selection
  const out: { node: Node; pos: number }[] = []
  state.doc.nodesBetween(from, to, (node, pos) => {
    if (node.type === richTextSchema.nodes.paragraph) {
      out.push({ node, pos })
      return false
    }
    return true
  })
  return out
}

function agree<T>(values: T[], same: (a: T, b: T) => boolean = (a, b) => a === b): Mixed<T> {
  const first = values[0] as T
  return values.every((value) => same(value, first)) ? first : RICH_TEXT_MIXED
}

/** The resolved values at the cursor or over the selection. */
export function readFormat(state: EditorState, defaults: RichTextDefaults): RichTextFormat {
  const runs = selectedMarkSets(state).map((marks) => resolvedRun(marks, defaults))
  const paragraphs = selectedParagraphs(state).map((p) => p.node.attrs as RichParagraphAttrs)
  const pick = <K extends keyof RunValues>(key: K) => agree(runs.map((run) => run[key]))
  return {
    family: pick('family'),
    sizePt: pick('sizePt'),
    bold: pick('bold'),
    italic: pick('italic'),
    underline: pick('underline'),
    strike: pick('strike'),
    color: pick('color'),
    highlight: agree(runs.map((run) => run.highlight ?? null)),
    caps: agree(runs.map((run) => run.caps === true)),
    script: agree(runs.map((run) => run.script ?? null)),
    align: agree(paragraphs.map((p) => p.align ?? defaults.align)),
    list: agree(
      paragraphs.map((p) => (p.listKind ? { kind: p.listKind, level: p.listLevel } : null)),
      (a, b) => a === b || (a !== null && b !== null && a.kind === b.kind && a.level === b.level),
    ),
    lineSpacing: agree(paragraphs.map((p) => p.lineSpacing ?? defaults.lineSpacing)),
    spaceBeforePt: agree(paragraphs.map((p) => p.spaceBeforePt ?? 0)),
    spaceAfterPt: agree(paragraphs.map((p) => p.spaceAfterPt ?? 0)),
  }
}

const DEFAULTED: readonly RichMarkKey[] = [
  'family',
  'sizePt',
  'bold',
  'italic',
  'underline',
  'strike',
  'color',
]

/**
 * Sets run property `key` to `value` on the selection, or on the typing marks at the cursor;
 * `undefined` (or the default's own value) removes the override.
 */
export function setRunValue<K extends RichMarkKey>(
  key: K,
  value: RichRun[K] | undefined,
  defaults: RichTextDefaults,
): Command {
  return (state, dispatch) => {
    const type = markType(key)
    const clears =
      value === undefined ||
      (DEFAULTED.includes(key) && value === (defaults as unknown as Record<string, unknown>)[key])
    if (!dispatch) return true
    const tr = state.tr
    const { empty, ranges } = state.selection
    if (empty) {
      const marks = type.removeFromSet(cursorMarks(state))
      tr.setStoredMarks(clears ? marks : type.create({ value }).addToSet(marks))
    } else
      for (const { $from, $to } of ranges) {
        if (clears) tr.removeMark($from.pos, $to.pos, type)
        else tr.addMark($from.pos, $to.pos, type.create({ value }))
      }
    dispatch(tr.scrollIntoView())
    return true
  }
}

/** Bold, italic, underline or strikethrough: on, unless the whole selection already has it. */
export function toggleRunFlag(key: RichFlagKey, defaults: RichTextDefaults): Command {
  return (state, dispatch) => {
    const on = selectedMarkSets(state).every((marks) => resolvedRun(marks, defaults)[key])
    return setRunValue(key, !on, defaults)(state, dispatch)
  }
}

/** Superscript or subscript: on, unless the whole selection already is. */
export function toggleScript(script: RichScript, defaults: RichTextDefaults): Command {
  return (state, dispatch) => {
    const on = selectedMarkSets(state).every(
      (marks) => resolvedRun(marks, defaults).script === script,
    )
    return setRunValue('script', on ? undefined : script, defaults)(state, dispatch)
  }
}

/** All caps: on, unless the whole selection already has it (off removes the mark). */
export const toggleCaps =
  (defaults: RichTextDefaults): Command =>
  (state, dispatch) => {
    const on = selectedMarkSets(state).every((marks) =>
      marks.some((mark) => mark.type.name === 'caps' && mark.attrs.value === true),
    )
    return setRunValue('caps', on ? undefined : true, defaults)(state, dispatch)
  }

/** Paragraph values on every paragraph the selection touches (`null`: back to the default). */
export type RichParagraphValues = Partial<
  Pick<RichParagraphAttrs, 'align' | 'lineSpacing' | 'spaceBeforePt' | 'spaceAfterPt'>
>

function setParagraphAttrs(
  state: EditorState,
  dispatch: ((tr: Transaction) => void) | undefined,
  next: (attrs: RichParagraphAttrs) => RichParagraphAttrs | null,
): boolean {
  const changes = selectedParagraphs(state)
    .map(({ node, pos }) => ({ pos, attrs: next(node.attrs as RichParagraphAttrs) }))
    .filter((change): change is { pos: number; attrs: RichParagraphAttrs } => change.attrs !== null)
  if (!changes.length) return false
  if (dispatch) {
    const tr = state.tr
    for (const { pos, attrs } of changes) tr.setNodeMarkup(pos, undefined, attrs)
    dispatch(tr.scrollIntoView())
  }
  return true
}

export const setParagraphValues =
  (values: RichParagraphValues): Command =>
  (state, dispatch) =>
    setParagraphAttrs(state, dispatch, (attrs) => ({ ...attrs, ...values }))

const withoutList = (attrs: RichParagraphAttrs): RichParagraphAttrs => ({
  ...attrs,
  listKind: null,
  listLevel: 0,
  listStart: null,
})

/** Makes the touched paragraphs list items of `kind`, or plain paragraphs if all already are. */
export const toggleList =
  (kind: RichListKind): Command =>
  (state, dispatch) => {
    const all = selectedParagraphs(state).every((p) => p.node.attrs.listKind === kind)
    return setParagraphAttrs(state, dispatch, (attrs) =>
      all ? withoutList(attrs) : { ...attrs, listKind: kind, listStart: null },
    )
  }

/** Indents (`+1`) or outdents (`-1`) the touched list items; false when none is a list item. */
export const shiftListLevel =
  (delta: 1 | -1): Command =>
  (state, dispatch) => {
    if (!selectedParagraphs(state).some((p) => p.node.attrs.listKind)) return false
    return setParagraphAttrs(state, dispatch, (attrs) => {
      if (!attrs.listKind) return null
      const level = Math.min(2, Math.max(0, attrs.listLevel + delta)) as RichList['level']
      return level === attrs.listLevel ? null : { ...attrs, listLevel: level }
    })
  }

/** Types `text` at the selection with the cursor's marks (the symbol picker, a tab). */
export const insertSymbol =
  (text: string): Command =>
  (state, dispatch) => {
    if (dispatch) dispatch(state.tr.insertText(text).scrollIntoView())
    return true
  }

/**
 * Enter: a new paragraph with the same alignment, spacing and list (a numbered item's own first
 * number stays on the first); Enter in an empty list item ends the list instead. Typing marks carry
 * over, as in a word processor.
 */
export const splitParagraph: Command = (state, dispatch) => {
  const { $from, empty } = state.selection
  const parent = $from.parent
  if (empty && parent.attrs.listKind && parent.content.size === 0)
    return setParagraphAttrs(state, dispatch, withoutList)
  const marks = state.storedMarks ?? (state.selection.$to.parentOffset ? $from.marks() : null)
  return splitBlockAs((node) => ({
    type: node.type,
    attrs: { ...node.attrs, listStart: null },
  }))(
    state,
    dispatch &&
      ((tr) => {
        if (marks) tr.ensureMarks(marks)
        dispatch(tr)
      }),
  )
}

/** Backspace at the start of a list item outdents it, then ends the list. */
const backspaceInList: Command = (state, dispatch) => {
  const { $cursor } = state.selection as { $cursor?: { parentOffset: number; parent: Node } }
  if (!$cursor || $cursor.parentOffset > 0 || !$cursor.parent.attrs.listKind) return false
  if ($cursor.parent.attrs.listLevel > 0) return shiftListLevel(-1)(state, dispatch)
  return setParagraphAttrs(state, dispatch, withoutList)
}

/** `- `, `* ` or `• ` starts a bullet list; `1. ` or `1) ` a numbered one, from that number. */
export const listInputRules = (): Plugin =>
  inputRules({
    rules: [
      new InputRule(/^\s*[-*•]\s$/, (state, _match, start, end) =>
        listStart(state, start, end, 'bullet', null),
      ),
      new InputRule(/^(\d{1,4})[.)]\s$/, (state, match, start, end) => {
        const n = Number(match[1])
        return listStart(state, start, end, 'number', n === 1 ? null : n)
      }),
    ],
  })

function listStart(
  state: EditorState,
  start: number,
  end: number,
  kind: RichListKind,
  first: number | null,
): Transaction | null {
  const $start = state.doc.resolve(start)
  const paragraph = $start.parent
  if (paragraph.attrs.listKind || $start.parentOffset !== 0) return null
  const tr = state.tr.delete(start, end)
  tr.setNodeMarkup($start.before(), undefined, {
    ...paragraph.attrs,
    listKind: kind,
    listLevel: 0,
    listStart: first,
  })
  return tr
}

/** What the editor host does on ⌘/Ctrl Enter and Escape. */
export interface RichTextKeyHost {
  commit(): void
  cancel(): void
}

/**
 * The editor's keys: ⌘/Ctrl B, I, U; ⇧⌘/Ctrl X strikethrough; ⇧⌘/Ctrl. and, super- and subscript;
 * ⇧⌘/Ctrl 7 and 8 numbered and bullet lists; Tab and ⇧Tab indent and outdent a list item (outside a
 * list Tab types a tab); Enter a new paragraph; ⇧Enter also a new paragraph (runs hold no line
 * break, see `rich-text-field.tsx`); ⌘/Ctrl Enter commits; Escape cancels; ⌘/Ctrl Z and ⇧⌘/Ctrl Z
 * (or Ctrl Y) step the session's own history.
 */
export function richTextKeymaps(defaults: () => RichTextDefaults, host: RichTextKeyHost): Plugin[] {
  const run =
    (make: (defaults: RichTextDefaults) => Command): Command =>
    (state, dispatch, view) =>
      make(defaults())(state, dispatch, view)
  const finish =
    (action: () => void): Command =>
    () => {
      action()
      return true
    }
  return [
    history(),
    listInputRules(),
    keymap({
      'Mod-b': run((d) => toggleRunFlag('bold', d)),
      'Mod-i': run((d) => toggleRunFlag('italic', d)),
      'Mod-u': run((d) => toggleRunFlag('underline', d)),
      'Shift-Mod-x': run((d) => toggleRunFlag('strike', d)),
      'Shift-Mod-.': run((d) => toggleScript('super', d)),
      'Shift-Mod-,': run((d) => toggleScript('sub', d)),
      'Shift-Mod-7': toggleList('number'),
      'Shift-Mod-8': toggleList('bullet'),
      Tab: chainCommands(shiftListLevel(1), insertSymbol('\t')),
      'Shift-Tab': chainCommands(shiftListLevel(-1), () => true),
      Enter: splitParagraph,
      'Shift-Enter': splitParagraph,
      'Mod-Enter': finish(host.commit),
      Escape: finish(host.cancel),
      'Mod-z': undo,
      'Shift-Mod-z': redo,
      'Mod-y': redo,
      Backspace: backspaceInList,
    }),
    keymap(baseKeymap),
  ]
}
