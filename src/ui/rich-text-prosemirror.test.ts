import { EditorState, type Transaction, TextSelection } from 'prosemirror-state'
import { describe, expect, it } from 'vitest'
import type { TextFamily } from '../geometry/text-fonts'
import {
  normalizeRichText,
  type RichParagraph,
  type RichReferenceRun,
  type RichRun,
  type RichText,
  type RichTextDefaults,
} from '../model/rich-text'
import {
  insertSymbol,
  RICH_TEXT_MIXED,
  readFormat,
  richTextKeymaps,
  setParagraphValues,
  setRunValue,
  shiftListLevel,
  splitParagraph,
  toggleCaps,
  toggleList,
  toggleRunFlag,
  toggleScript,
} from './rich-text-commands'
import {
  docFromRichText,
  parseRichReference,
  rawRichTextOfDoc,
  referenceNode,
  referenceOfRun,
  richTextFromDoc,
} from './rich-text-prosemirror'

const DEFAULTS: RichTextDefaults<TextFamily> = {
  family: 'inter',
  sizePt: 12,
  bold: false,
  italic: false,
  underline: false,
  strike: false,
  color: '#ff0000',
  align: 'left',
  lineSpacing: 1.25,
}

/** A small seeded generator (mulberry32), so a failure reproduces. */
function random(seed: number) {
  let a = seed >>> 0
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const pick = <T>(values: readonly T[]): T => values[Math.floor(next() * values.length)] as T
  const maybe = <T>(value: () => T): T | undefined => (next() < 0.3 ? value() : undefined)
  return { next, pick, maybe }
}

function randomRichText(seed: number): RichText<TextFamily> {
  const r = random(seed)
  const words = ['a', 'Wall', ' ', '\t', 'ø ±5 mm', 'x²', 'Größe', '  two ', '1.']
  const paragraphs: RichParagraph<TextFamily>[] = []
  const count = 1 + Math.floor(r.next() * 5)
  for (let p = 0; p < count; p++) {
    const runs: RichRun<TextFamily>[] = []
    const runCount = Math.floor(r.next() * 5)
    for (let i = 0; i < runCount; i++) {
      const run: RichRun<TextFamily> = { text: r.pick(words) }
      const set = <K extends keyof RichRun<TextFamily>>(
        key: K,
        value: RichRun<TextFamily>[K] | undefined,
      ) => {
        if (value !== undefined) run[key] = value
      }
      set(
        'family',
        r.maybe(() => r.pick(['inter', 'serif', 'mono'] as const)),
      )
      set(
        'sizePt',
        r.maybe(() => r.pick([8, 12, 14.5, 0.5, 900])),
      )
      set(
        'bold',
        r.maybe(() => r.next() < 0.5),
      )
      set(
        'italic',
        r.maybe(() => r.next() < 0.5),
      )
      set(
        'underline',
        r.maybe(() => r.next() < 0.5),
      )
      set(
        'strike',
        r.maybe(() => r.next() < 0.5),
      )
      set(
        'color',
        r.maybe(() => r.pick(['#FF0000', '#00aa00', '#123456'])),
      )
      set(
        'highlight',
        r.maybe(() => r.pick(['#ffff00', '#00FFFF'])),
      )
      set(
        'script',
        r.maybe(() => r.pick(['super', 'sub'] as const)),
      )
      set(
        'caps',
        r.maybe(() => true as const),
      )
      runs.push(run)
    }
    const paragraph: RichParagraph<TextFamily> = { runs }
    const align = r.maybe(() => r.pick(['left', 'center', 'right', 'justify'] as const))
    if (align) paragraph.align = align
    const list = r.maybe(() => ({
      kind: r.pick(['bullet', 'number', 'letter', 'letter-upper'] as const),
      level: r.pick([0, 1, 2] as const),
    }))
    if (list)
      paragraph.list = list.kind !== 'bullet' && r.next() < 0.3 ? { ...list, start: 4 } : list
    const lineSpacing = r.maybe(() => r.pick([1, 1.15, 1.25, 2]))
    if (lineSpacing !== undefined) paragraph.lineSpacing = lineSpacing
    const before = r.maybe(() => r.pick([0, 3, 6]))
    if (before !== undefined) paragraph.spaceBeforePt = before
    const after = r.maybe(() => r.pick([0, 4]))
    if (after !== undefined) paragraph.spaceAfterPt = after
    const stops = r.maybe(() => r.pick([[12.5], [10, 35.25], [0, 20, 20]]))
    if (stops !== undefined) paragraph.tabStopsMm = stops
    paragraphs.push(paragraph)
  }
  return { paragraphs }
}

describe('ProseMirror conversion', () => {
  it('gives the normalized run model back for random content (model → document → model)', () => {
    for (let seed = 1; seed <= 500; seed++) {
      const normalized = normalizeRichText(randomRichText(seed), DEFAULTS)
      const doc = docFromRichText(normalized)
      expect(richTextFromDoc(doc, DEFAULTS), `seed ${seed}`).toEqual(normalized)
      // The document is stable too: converting it again yields the same document.
      expect(docFromRichText(richTextFromDoc(doc, DEFAULTS)).eq(doc), `seed ${seed}`).toBe(true)
    }
  })

  it('keeps empty paragraphs and an empty text', () => {
    const content: RichText<TextFamily> = {
      paragraphs: [{ runs: [] }, { runs: [{ text: 'a' }] }, { runs: [] }],
    }
    expect(richTextFromDoc(docFromRichText(content), DEFAULTS)).toEqual(content)
    expect(richTextFromDoc(docFromRichText({ paragraphs: [] }), DEFAULTS)).toEqual({
      paragraphs: [{ runs: [] }],
    })
  })
})

const stateOf = (content: RichText<TextFamily>, from?: number, to?: number) => {
  const doc = docFromRichText(content)
  return EditorState.create({
    doc,
    selection:
      from === undefined ? TextSelection.atEnd(doc) : TextSelection.create(doc, from, to ?? from),
  })
}
const run = (
  state: EditorState,
  command: (s: EditorState, d: (tr: Transaction) => void) => boolean,
) => {
  let next = state
  command(state, (tr) => {
    next = state.apply(tr)
  })
  return next
}
const saved = (state: EditorState) => richTextFromDoc(state.doc, DEFAULTS)
const plain = (text: string): RichText<TextFamily> => ({ paragraphs: [{ runs: [{ text }] }] })

describe('rich text commands', () => {
  it('toggles bold on a selection and reads it back, Mixed across a partial selection', () => {
    // "Hello world": positions 1..12; select "Hello".
    let state = stateOf(plain('Hello world'), 1, 6)
    expect(readFormat(state, DEFAULTS).bold).toBe(false)
    state = run(state, toggleRunFlag('bold', DEFAULTS))
    expect(saved(state)).toEqual({
      paragraphs: [{ runs: [{ text: 'Hello', bold: true }, { text: ' world' }] }],
    })
    expect(readFormat(state, DEFAULTS).bold).toBe(true)
    const wide = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 1, 12)))
    expect(readFormat(wide, DEFAULTS).bold).toBe(RICH_TEXT_MIXED)
    // Toggling a mixed selection turns it all on; again turns it all off (no override saved).
    const allBold = run(wide, toggleRunFlag('bold', DEFAULTS))
    expect(saved(allBold)).toEqual({
      paragraphs: [{ runs: [{ text: 'Hello world', bold: true }] }],
    })
    expect(saved(run(allBold, toggleRunFlag('bold', DEFAULTS)))).toEqual(plain('Hello world'))
  })

  it('toggles all caps on a selection, off again with no value saved (design-rich-text.md)', () => {
    let state = stateOf(plain('Hello world'), 1, 6)
    expect(readFormat(state, DEFAULTS).caps).toBe(false)
    state = run(state, toggleCaps(DEFAULTS))
    expect(saved(state)).toEqual({
      paragraphs: [{ runs: [{ text: 'Hello', caps: true }, { text: ' world' }] }],
    })
    expect(readFormat(state, DEFAULTS).caps).toBe(true)
    const wide = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 1, 12)))
    expect(readFormat(wide, DEFAULTS).caps).toBe(RICH_TEXT_MIXED)
    const all = run(wide, toggleCaps(DEFAULTS))
    expect(saved(all)).toEqual({ paragraphs: [{ runs: [{ text: 'Hello world', caps: true }] }] })
    expect(saved(run(all, toggleCaps(DEFAULTS)))).toEqual(plain('Hello world'))
  })

  it('makes lettered lists with their first number kept', () => {
    const state = run(stateOf(plain('Item'), 1), toggleList('letter-upper'))
    expect(saved(state)).toEqual({
      paragraphs: [{ list: { kind: 'letter-upper', level: 0 }, runs: [{ text: 'Item' }] }],
    })
    const started = docFromRichText({
      paragraphs: [{ list: { kind: 'letter', level: 1, start: 3 }, runs: [{ text: 'c' }] }],
    })
    expect(richTextFromDoc(started, DEFAULTS).paragraphs[0].list).toEqual({
      kind: 'letter',
      level: 1,
      start: 3,
    })
  })

  it('saves "not bold" in a bold box as an override', () => {
    const bold = { ...DEFAULTS, bold: true }
    const state = run(stateOf(plain('ab'), 1, 2), toggleRunFlag('bold', bold))
    expect(richTextFromDoc(state.doc, bold)).toEqual({
      paragraphs: [{ runs: [{ text: 'a', bold: false }, { text: 'b' }] }],
    })
  })

  it('sets values at the cursor as typing marks', () => {
    let state = stateOf(plain('ab'))
    state = run(state, setRunValue('color', '#00aa00', DEFAULTS))
    state = run(state, setRunValue('sizePt', 18, DEFAULTS))
    expect(readFormat(state, DEFAULTS)).toMatchObject({ color: '#00aa00', sizePt: 18 })
    state = run(state, insertSymbol('°'))
    expect(saved(state)).toEqual({
      paragraphs: [{ runs: [{ text: 'ab' }, { text: '°', sizePt: 18, color: '#00aa00' }] }],
    })
    // The default's own value clears the override.
    state = run(state, setRunValue('color', '#ff0000', DEFAULTS))
    expect(readFormat(state, DEFAULTS).color).toBe('#ff0000')
  })

  it('toggles superscript and subscript', () => {
    let state = stateOf(plain('x2'), 2, 3)
    state = run(state, toggleScript('super', DEFAULTS))
    expect(saved(state).paragraphs[0].runs).toEqual([{ text: 'x' }, { text: '2', script: 'super' }])
    state = run(state, toggleScript('sub', DEFAULTS))
    expect(readFormat(state, DEFAULTS).script).toBe('sub')
    state = run(state, toggleScript('sub', DEFAULTS))
    expect(saved(state)).toEqual(plain('x2'))
  })

  it('sets paragraph values, lists and levels on every touched paragraph', () => {
    const content: RichText<TextFamily> = {
      paragraphs: [{ runs: [{ text: 'one' }] }, { runs: [{ text: 'two' }] }],
    }
    // Select from "one" into "two".
    let state = stateOf(content, 2, 8)
    state = run(state, setParagraphValues({ align: 'center', lineSpacing: 2, spaceAfterPt: 6 }))
    state = run(state, toggleList('number'))
    state = run(state, shiftListLevel(1))
    expect(saved(state).paragraphs).toEqual([
      {
        align: 'center',
        list: { kind: 'number', level: 1 },
        lineSpacing: 2,
        spaceAfterPt: 6,
        runs: [{ text: 'one' }],
      },
      {
        align: 'center',
        list: { kind: 'number', level: 1 },
        lineSpacing: 2,
        spaceAfterPt: 6,
        runs: [{ text: 'two' }],
      },
    ])
    expect(readFormat(state, DEFAULTS)).toMatchObject({
      align: 'center',
      list: { kind: 'number', level: 1 },
      lineSpacing: 2,
    })
    state = run(state, toggleList('number'))
    expect(saved(state).paragraphs[0].list).toBeUndefined()
    // Outside a list, indenting does nothing (Tab then types a tab).
    expect(shiftListLevel(1)(state)).toBe(false)
  })

  it('Enter continues a list, and ends it in an empty item', () => {
    let state = stateOf({
      paragraphs: [{ list: { kind: 'bullet', level: 0 }, runs: [{ text: 'a', bold: true }] }],
    })
    state = run(state, splitParagraph)
    state = run(state, insertSymbol('b'))
    expect(saved(state).paragraphs).toEqual([
      { list: { kind: 'bullet', level: 0 }, runs: [{ text: 'a', bold: true }] },
      { list: { kind: 'bullet', level: 0 }, runs: [{ text: 'b', bold: true }] },
    ])
    state = run(state, splitParagraph)
    state = run(state, splitParagraph)
    expect(saved(state).paragraphs[2]).toEqual({ runs: [] })
  })

  it('keeps tab stops through formatting, typing and Enter', () => {
    const stops = [20, 45]
    let state = stateOf({ paragraphs: [{ tabStopsMm: stops, runs: [{ text: 'a\tb' }] }] }, 2, 3)
    state = run(state, setParagraphValues({ align: 'center' }))
    state = run(state, toggleRunFlag('bold', DEFAULTS))
    state = run(state, toggleList('bullet'))
    state = run(state, toggleList('bullet'))
    state = run(state, (s, dispatch) => {
      dispatch(s.tr.setSelection(TextSelection.atEnd(s.doc)))
      return true
    })
    state = run(state, insertSymbol('\tc'))
    state = run(state, splitParagraph)
    state = run(state, insertSymbol('d\te'))
    expect(saved(state).paragraphs).toEqual([
      {
        align: 'center',
        tabStopsMm: stops,
        runs: [{ text: 'a' }, { text: '\t', bold: true }, { text: 'b\tc' }],
      },
      { align: 'center', tabStopsMm: stops, runs: [{ text: 'd\te' }] },
    ])
  })

  it('starts lists from "- " and "1. " typed at the start of a paragraph', () => {
    const plugins = richTextKeymaps(() => DEFAULTS, { commit() {}, cancel() {} })
    const type = (state: EditorState, text: string) => {
      let next = state
      for (const char of text) {
        const { from, to } = next.selection
        const handled = plugins.some((plugin) =>
          plugin.props.handleTextInput?.call(
            plugin,
            // The input rules read the view's state and dispatch through it.
            {
              state: next,
              dispatch: (tr: Transaction) => {
                next = next.apply(tr)
              },
              composing: false,
            } as never,
            from,
            to,
            char,
            () => next.tr.insertText(char, from, to),
          ),
        )
        if (!handled) next = next.apply(next.tr.insertText(char, from, to))
      }
      return next
    }
    const empty = (): EditorState => {
      const doc = docFromRichText({ paragraphs: [{ runs: [] }] })
      return EditorState.create({ doc, plugins, selection: TextSelection.atStart(doc) })
    }
    expect(saved(type(empty(), '- item')).paragraphs).toEqual([
      { list: { kind: 'bullet', level: 0 }, runs: [{ text: 'item' }] },
    ])
    expect(saved(type(empty(), '3. item')).paragraphs).toEqual([
      { list: { kind: 'number', level: 0, start: 3 }, runs: [{ text: 'item' }] },
    ])
    expect(saved(type(empty(), 'a - b')).paragraphs[0].list).toBeUndefined()
  })
})

describe('reference chips (design-rich-text.md, "Editing")', () => {
  const reference = {
    kind: 'reference' as const,
    source: 'project' as const,
    parameterId: 'project.name',
    label: 'Project name',
  }
  const content: RichText<TextFamily, RichReferenceRun> = {
    paragraphs: [
      {
        runs: [
          { text: 'Job: ', bold: true },
          { ...reference, bold: true, caps: true },
          { text: ' ok' },
        ],
      },
    ],
  }

  it('round-trips a reference run with its emphasis through one atom node', () => {
    const doc = docFromRichText(content)
    const paragraph = doc.firstChild!
    expect(paragraph.childCount).toBe(3)
    const chip = paragraph.child(1)
    expect(chip.type.name).toBe('reference')
    expect(chip.isAtom && chip.isInline).toBe(true)
    expect(chip.attrs.reference).toEqual(reference)
    expect(chip.attrs.label).toBe('Project name')
    expect(chip.marks.map((mark) => mark.type.name).sort()).toEqual(['bold', 'caps'])
    expect(rawRichTextOfDoc<TextFamily, RichReferenceRun>(doc)).toEqual(content)
    expect(referenceOfRun({ ...reference, bold: true, italic: false })).toEqual(reference)
  })

  it('takes the emphasis of a selection around it and counts in the format', () => {
    const doc = docFromRichText<TextFamily, RichReferenceRun>({
      paragraphs: [{ runs: [{ text: 'a ' }, reference, { text: ' b' }] }],
    })
    let state = EditorState.create({
      doc,
      selection: TextSelection.between(doc.resolve(1), doc.resolve(doc.content.size - 1)),
    })
    toggleRunFlag('italic', DEFAULTS)(state, (tr) => {
      state = state.apply(tr)
    })
    const runs = rawRichTextOfDoc<TextFamily, RichReferenceRun>(state.doc).paragraphs[0].runs
    expect(runs.every((run) => run.italic === true)).toBe(true)
    expect(readFormat(state, DEFAULTS).italic).toBe(true)
    // The PDF's normalization keeps literal runs only; the design's keeps the reference.
    expect(richTextFromDoc(state.doc, DEFAULTS).paragraphs[0].runs).toEqual([
      { text: 'a  b', italic: true },
    ])
  })

  it('a reference node is a copied span the schema parses back', () => {
    const node = referenceNode(reference)
    const spec = node.type.spec.toDOM!(node) as [string, Record<string, string>, string]
    expect(spec[1]['data-rich-reference']).toBe(JSON.stringify(reference))
    expect(spec[2]).toBe('Project name')
    expect(parseRichReference(spec[1]['data-rich-reference'])).toEqual(reference)
    expect(parseRichReference('{"kind":"literal"}')).toBeNull()
    expect(parseRichReference('not json')).toBeNull()
  })
})
