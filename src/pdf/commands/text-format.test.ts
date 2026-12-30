import { describe, expect, it } from 'vitest'
import type { PdfMarkup, PdfRichText } from '../model/markup'
import { runPdfCommand, type PdfHistory } from './history'
import { contentAfterFontChange, updatePdfMarkups } from './markups'
import {
  formatSampleOfMarkup,
  NOT_A_TEXT_FRAME_MESSAGE,
  paintedMarkup,
  paintTextFormatMutation,
  type PdfTextFrameMarkup,
} from './text-format'
import { markupHistory, T1, testId, testLine, testTextBox } from './test-fixtures'

const at = { now: T1, newId: testId }
const markup = (history: PdfHistory, id: string) =>
  history.document.records.markups.find((item) => item.id === id) as PdfTextFrameMarkup

/** A text box with "Hello world" where "world" is bold, red and highlighted. */
function richBox(id: string): PdfTextFrameMarkup {
  const box = testTextBox(id) as PdfTextFrameMarkup
  box.geometry.content = {
    paragraphs: [
      {
        runs: [
          { text: 'Hello ' },
          { text: 'world', bold: true, color: '#0000ff', highlight: '#ffff00' },
        ],
      },
      { align: 'center', runs: [{ text: 'Second', italic: true }] },
    ],
  }
  return box
}

const runs = (content: PdfRichText) => content.paragraphs.flatMap((p) => p.runs)

describe('whole-markup font writes (pdf-rich-text.md, "Saved shape")', () => {
  it('bold on the whole markup clears run-level bold, so the whole text is bold', () => {
    const history = markupHistory([richBox('a')])
    const result = updatePdfMarkups(history, ['a'], { style: { font: { bold: true } } }, at)
    expect(result.status).toBe('committed')
    const after = markup(history, 'a')
    expect(after.style.font?.bold).toBe(true)
    expect(runs(after.geometry.content).some((run) => 'bold' in run)).toBe(false)
    // Other run values stay.
    expect(runs(after.geometry.content)[1]).toMatchObject({
      color: '#0000ff',
      highlight: '#ffff00',
    })
    // One undo step brings the run's own bold back.
    history.undo()
    expect(runs(markup(history, 'a').geometry.content)[1].bold).toBe(true)
  })

  it('bold off on the whole markup clears run-level bold too', () => {
    const history = markupHistory([richBox('a')])
    updatePdfMarkups(history, ['a'], { style: { font: { bold: false } } }, at)
    expect(runs(markup(history, 'a').geometry.content).some((run) => run.bold)).toBe(false)
  })

  it('a colour or size keeps the runs that override it and drops overrides equal to it', () => {
    const history = markupHistory([richBox('a')])
    updatePdfMarkups(history, ['a'], { style: { font: { color: '#0000ff', sizePt: 14 } } }, at)
    const after = markup(history, 'a')
    expect(after.style.font).toMatchObject({ color: '#0000ff', sizePt: 14 })
    // "world" was red: now the default, so the override is gone (normalized), and it stays bold.
    expect(runs(after.geometry.content)[1]).toEqual({
      text: 'world',
      bold: true,
      highlight: '#ffff00',
    })
  })

  it('writes every selected text box in one step and leaves other kinds alone', () => {
    const history = markupHistory([richBox('a'), richBox('b'), testLine('l')])
    updatePdfMarkups(history, ['a', 'b', 'l'], { style: { font: { italic: true } } }, at)
    for (const id of ['a', 'b']) {
      const after = markup(history, id)
      expect(after.style.font?.italic).toBe(true)
      expect(runs(after.geometry.content).some((run) => 'italic' in run)).toBe(false)
    }
    history.undo()
    expect(markup(history, 'a').style.font?.italic).toBe(false)
    expect(markup(history, 'b').style.font?.italic).toBe(false)
  })

  it('contentAfterFontChange clears only the flags that changed', () => {
    const box = richBox('a')
    const font = { ...box.style.font!, underline: true }
    const content = contentAfterFontChange(box.geometry.content, font, { underline: true })
    expect(runs(content)[1].bold).toBe(true)
    expect(runs(content)[2].italic).toBe(true)
  })

  it('writes Fit, Vertical alignment and Padding of text boxes; refuses a negative padding', () => {
    const history = markupHistory([richBox('a')])
    updatePdfMarkups(
      history,
      ['a'],
      { geometry: { fit: 'fixed', verticalAlign: 'middle', paddingMm: 2 } },
      at,
    )
    expect(markup(history, 'a').geometry).toMatchObject({
      fit: 'fixed',
      verticalAlign: 'middle',
      paddingMm: 2,
    })
    expect(updatePdfMarkups(history, ['a'], { geometry: { paddingMm: -1 } }, at).status).toBe(
      'rejected',
    )
  })
})

describe('format painter', () => {
  it('picks up the first run, the first paragraph and the box of a text box', () => {
    const source = richBox('s')
    source.geometry.content.paragraphs[0].runs = [{ text: 'Red', color: '#0000ff', sizePt: 20 }]
    source.geometry.fit = 'fixed'
    source.style.fillColor = '#00ff00'
    const sample = formatSampleOfMarkup(source)
    expect(sample?.character).toMatchObject({
      family: 'inter',
      color: '#0000ff',
      sizePt: 20,
      bold: false,
      highlight: null,
      script: null,
    })
    expect(sample?.paragraph.align).toBe(source.style.font?.align)
    expect(sample?.box).toMatchObject({ fit: 'fixed', fillColor: '#00ff00' })
    expect(formatSampleOfMarkup(testLine() as PdfMarkup)).toBeNull()
  })

  it('paints the whole target: its font, every run and paragraph, and its box', () => {
    const source = testTextBox('s') as PdfTextFrameMarkup
    source.style.font = { ...source.style.font!, family: 'serif', italic: true, align: 'right' }
    source.style.strokeColor = '#123456'
    source.geometry.verticalAlign = 'bottom'
    const sample = formatSampleOfMarkup(source)!
    const painted = paintedMarkup(richBox('t'), sample)
    expect(painted.style.font).toMatchObject({ family: 'serif', italic: true, align: 'right' })
    // Run and paragraph values of the painted properties are gone, a highlight is cleared, and the
    // runs that now look alike merge.
    expect(painted.geometry.content.paragraphs).toEqual([
      { runs: [{ text: 'Hello world' }] },
      { runs: [{ text: 'Second' }] },
    ])
    expect(painted.style.strokeColor).toBe('#123456')
    expect(painted.geometry.verticalAlign).toBe('bottom')
  })

  it('a sample without a box (from the editor) leaves the box and unknown values alone', () => {
    const painted = paintedMarkup(richBox('t'), {
      character: { bold: true },
      paragraph: {},
    })
    expect(painted.style.font?.bold).toBe(true)
    expect(painted.geometry.content.paragraphs[0].runs[1]).toMatchObject({
      color: '#0000ff',
      highlight: '#ffff00',
    })
    expect(painted.geometry.content.paragraphs[1].align).toBe('center')
    expect(painted.geometry.fit).toBe(richBox('x').geometry.fit)
  })

  it('one click is one undo step; locked targets and other kinds are refused', () => {
    const source = testTextBox('s') as PdfTextFrameMarkup
    source.style.font = { ...source.style.font!, bold: true }
    const locked = richBox('k')
    locked.locked = true
    const history = markupHistory([source, richBox('t'), locked, testLine('l')])
    const sample = formatSampleOfMarkup(source)!
    expect(runPdfCommand(history, paintTextFormatMutation(['t'], sample, at)).status).toBe(
      'committed',
    )
    expect(markup(history, 't').style.font?.bold).toBe(true)
    expect(markup(history, 't').modifiedAt).toBe(T1)
    history.undo()
    expect(markup(history, 't').style.font?.bold).toBe(false)
    const lockedResult = runPdfCommand(history, paintTextFormatMutation(['k'], sample, at))
    expect(lockedResult.status).toBe('rejected')
    const line = runPdfCommand(history, paintTextFormatMutation(['l'], sample, at))
    expect(line).toMatchObject({ status: 'rejected', errors: [NOT_A_TEXT_FRAME_MESSAGE] })
  })
})
