/** The shared CSV reader and writer: quoting both ways, blank lines kept or dropped, the options. */
import { describe, expect, it } from 'vitest'
import { csvField, csvText, detectDelimiter, headerDelimiter, parseDelimited } from './csv'

describe('parseDelimited', () => {
  it('keeps blank lines as rows unless asked to drop them', () => {
    expect(parseDelimited('a,b\n\n1,2\n')).toEqual([['a', 'b'], [''], ['1', '2']])
    expect(parseDelimited('a,b\n\n1,2\n', { dropBlank: true })).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ])
  })

  it('reads the delimiter it is given, quotes included', () => {
    expect(parseDelimited('"x, y"\t2', { delimiter: '\t' })).toEqual([['x, y', '2']])
    expect(detectDelimiter('a;b;c\n"1;2";3;4')).toBe(';')
  })
})

describe('headerDelimiter', () => {
  it('reads the header line only: a comma first, then a semicolon, then a tab', () => {
    expect(headerDelimiter('a,b;c\n1;2;3')).toBe(',')
    expect(headerDelimiter('a;b\n1,5;2,5')).toBe(';')
    expect(headerDelimiter('a\tb\n1,2')).toBe('\t')
    expect(headerDelimiter('"a,b";c\n1')).toBe(';')
    expect(headerDelimiter('name\n1,2')).toBe(',')
  })
})

describe('csvField and csvText', () => {
  it('quotes what needs it and defuses formulas when asked', () => {
    expect(csvField('a,b')).toBe('"a,b"')
    expect(csvField('say "hi"')).toBe('"say ""hi"""')
    expect(csvField('=SUM(A1)')).toBe('=SUM(A1)')
    expect(csvField('=SUM(A1)', { formulaGuard: true })).toBe("'=SUM(A1)")
    expect(csvField('-12.50', { formulaGuard: true })).toBe('-12.50')
  })

  it('writes the line ends and byte order mark of the format', () => {
    const rows = [
      ['a', 'b'],
      ['1', '2'],
    ]
    expect(csvText(rows)).toBe('a,b\r\n1,2\r\n')
    expect(csvText(rows, { lineEnd: '\n' })).toBe('a,b\n1,2\n')
    expect(csvText(rows, { bom: true }).charCodeAt(0)).toBe(0xfeff)
  })
})
