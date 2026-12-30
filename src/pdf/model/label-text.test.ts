/**
 * The PDF label text: the PDF keys, defaults and the prefix. The shared syntax (parsing, escapes,
 * lines, the line split) is `src/model/annotation-label.test.ts`.
 */
import { describe, expect, it } from 'vitest'
import { defaultLabelText, labelPrefixText, parseLabelKey, takesLabel } from './label-text'

describe('label keys (LB14)', () => {
  it('reads the keys', () => {
    expect(parseLabelKey('value')).toEqual({ kind: 'value' })
    expect(parseLabelKey('q:3')).toEqual({ kind: 'quantity', number: 3 })
    expect(parseLabelKey('q:4')).toEqual({ kind: 'unknown', key: 'q:4' })
    expect(parseLabelKey('field:f1')).toEqual({ kind: 'field', fieldId: 'f1' })
    expect(parseLabelKey('field:field:repeat')).toEqual({ kind: 'field', fieldId: 'field:repeat' })
    expect(parseLabelKey('zone:s1')).toEqual({ kind: 'zone', setId: 's1' })
    expect(parseLabelKey('zone:s1:p1')).toEqual({ kind: 'zone', setId: 's1', propertyId: 'p1' })
    expect(parseLabelKey('col:c-1')).toEqual({ kind: 'column', columnId: 'c-1' })
    expect(parseLabelKey('page')).toEqual({ kind: 'page' })
    expect(parseLabelKey('Value')).toEqual({ kind: 'unknown', key: 'Value' })
  })
})

describe('defaults and kinds (LB8, LB15)', () => {
  it('gives each kind its default label and says which kinds take one', () => {
    expect(defaultLabelText('measure-length')).toBe('[value]')
    expect(defaultLabelText('measure-arc-length')).toBe('[value]')
    expect(defaultLabelText('measure-area')).toBe('[q:1]')
    expect(defaultLabelText('zone')).toBe('[name]')
    expect(defaultLabelText('rectangle')).toBe('')
    for (const kind of ['measure-count', 'zone', 'rectangle', 'line', 'cloud'])
      expect(takesLabel(kind)).toBe(true)
    for (const kind of ['pen', 'text-box', 'callout', 'stamp', 'image', 'link'])
      expect(takesLabel(kind)).toBe(false)
  })

  it('reads the text before the value as a prefix', () => {
    expect(labelPrefixText('Wall: [value] TYP')).toBe('Wall')
    expect(labelPrefixText('Curb: [q:1]')).toBe('Curb')
    expect(labelPrefixText('[value] TYP')).toBe('')
    expect(labelPrefixText('EQ')).toBe('')
    expect(labelPrefixText('[name]: [q:2]')).toBe('')
  })
})
