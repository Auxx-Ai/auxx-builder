/**
 * Markdown text and the rich text run model (`src/model/rich-text.ts`): what a takeoff guide entry
 * saves (Markdown) and what the shared rich text field edits (the entry body in the PDF app's rich
 * text). A small, stable subset: paragraphs separated by blank lines, `- ` / `* ` bullets and `1. `
 * numbers (two spaces per level, three levels), `**bold**`, `*italic*` / `_italic_`, `~~strike~~`
 * and `# ` headings (read as a bold paragraph). Everything else (links, code, tables) stays literal
 * text, so a body the field does not change comes back unchanged; only an edited body is written in
 * this subset. Pure.
 */
import {
  listCounter,
  type RichList,
  type RichListLevel,
  type RichParagraph,
  type RichRun,
  type RichText,
} from './rich-text'

const LIST = /^( *)([-*+]|\d+[.)]) +(.*)$/
const HEADING = /^#{1,6} +(.*)$/

type Flags = Pick<RichRun, 'bold' | 'italic' | 'strike'>

/** Inline runs of one line: `**`, `*`/`_` and `~~` toggle bold, italic and strike. */
export function markdownRuns(line: string): RichRun[] {
  const runs: RichRun[] = []
  let flags: Flags = {}
  let text = ''
  const flush = () => {
    if (!text) return
    runs.push({ text, ...flags })
    text = ''
  }
  const closes = (marker: string, from: number) => line.indexOf(marker, from) > from
  for (let at = 0; at < line.length; ) {
    const two = line.slice(at, at + 2)
    if (two === '**' && (flags.bold || closes('**', at + 2))) {
      flush()
      flags = { ...flags, bold: flags.bold ? undefined : true }
      at += 2
      continue
    }
    if (two === '~~' && (flags.strike || closes('~~', at + 2))) {
      flush()
      flags = { ...flags, strike: flags.strike ? undefined : true }
      at += 2
      continue
    }
    const one = line[at]!
    if ((one === '*' || one === '_') && (flags.italic || closes(one, at + 1))) {
      // `_` inside a word (snake_case) stays text.
      const wordBefore = /[\p{L}\p{N}]/u.test(line[at - 1] ?? '')
      if (!(one === '_' && wordBefore && !flags.italic)) {
        flush()
        flags = { ...flags, italic: flags.italic ? undefined : true }
        at += 1
        continue
      }
    }
    text += one
    at += 1
  }
  flush()
  return runs.map((run) => {
    const clean: RichRun = { text: run.text }
    if (run.bold) clean.bold = true
    if (run.italic) clean.italic = true
    if (run.strike) clean.strike = true
    return clean
  })
}

const level = (spaces: number): RichListLevel =>
  Math.min(2, Math.floor(spaces / 2)) as RichListLevel

/** Markdown text as rich text (at least one paragraph). */
export function markdownToRichText(markdown: string): RichText {
  const paragraphs: RichParagraph[] = []
  let pending: string[] = []
  const flushText = () => {
    if (pending.length) paragraphs.push({ runs: markdownRuns(pending.join(' ')) })
    pending = []
  }
  for (const raw of markdown.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.replace(/\s+$/, '')
    if (!line.trim()) {
      flushText()
      continue
    }
    const list = LIST.exec(line)
    if (list) {
      flushText()
      const numbered = /\d/.test(list[2]!)
      const item: RichList = {
        kind: numbered ? 'number' : 'bullet',
        level: level(list[1]!.length),
      }
      paragraphs.push({ list: item, runs: markdownRuns(list[3]!) })
      continue
    }
    const heading = HEADING.exec(line)
    if (heading) {
      flushText()
      paragraphs.push({
        runs: markdownRuns(heading[1]!).map((run) => ({ ...run, bold: true })),
      })
      continue
    }
    pending.push(line.trim())
  }
  flushText()
  return { paragraphs: paragraphs.length ? paragraphs : [{ runs: [] }] }
}

/** One run as Markdown (flags around the text, spaces kept outside the markers). */
function runMarkdown(run: RichRun): string {
  const match = /^(\s*)([\s\S]*?)(\s*)$/.exec(run.text)!
  const [, lead, core, trail] = match
  if (!core) return run.text
  let text = core!
  if (run.strike) text = `~~${text}~~`
  if (run.italic) text = `*${text}*`
  if (run.bold) text = `**${text}**`
  return `${lead}${text}${trail}`
}

/** Rich text as Markdown in the subset above (list items one per line, paragraphs apart). */
export function richTextToMarkdown(rich: RichText): string {
  const blocks: string[] = []
  /** The kind of the list being written at level 0 (a new kind starts a new block), or null. */
  let previousList: string | null = null
  // Counted as the canvas counts (`listCounter`): a change of kind restarts a level.
  let counter = listCounter()
  for (const paragraph of rich.paragraphs) {
    const text = paragraph.runs.map(runMarkdown).join('')
    if (paragraph.list) {
      const { kind, level: depth } = paragraph.list
      if (depth === 0 && previousList !== null && previousList !== kind) {
        previousList = null
        counter = listCounter()
      }
      const n = counter(paragraph.list, paragraph.list.start)
      const marker = kind === 'number' ? `${n}.` : '-'
      const line = `${'  '.repeat(depth)}${marker} ${text}`
      if (previousList !== null) blocks[blocks.length - 1] += `\n${line}`
      else blocks.push(line)
      if (depth === 0 || previousList === null) previousList = kind
      continue
    }
    counter(undefined)
    previousList = null
    if (text.trim()) blocks.push(text)
  }
  return blocks.join('\n\n')
}
