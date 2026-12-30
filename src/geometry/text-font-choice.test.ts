import { describe, expect, it } from 'vitest'
import {
  drawnTextFamily,
  familyForFontName,
  familyMatchesFontWidths,
  textFontChoice,
} from './text-font-choice'
import { DEFAULT_TEXT_FAMILY } from './text-fonts'

const installed =
  (...names: string[]) =>
  (name: string) =>
    names.includes(name)

describe('the font a text style draws in (RATQ3)', () => {
  it('draws the named face where it is installed', () => {
    expect(textFontChoice({ fontName: 'Arial Narrow' }, installed('Arial Narrow'))).toEqual({
      family: 'arimo-narrow',
      fontName: 'Arial Narrow',
    })
  })

  it('falls back to the style’s own family, else the family the name reads as', () => {
    const none = installed()
    expect(textFontChoice({ fontName: 'Arial Narrow', family: 'mono' }, none)).toEqual({
      family: 'mono',
      missing: 'Arial Narrow',
    })
    expect(textFontChoice({ fontName: 'Times New Roman' }, none).family).toBe('tinos')
    expect(textFontChoice({ fontName: 'Arial' }, none).family).toBe('arimo')
    expect(textFontChoice({ fontName: '  ' }, none)).toEqual({ family: DEFAULT_TEXT_FAMILY })
  })

  it('draws the family alone without a name, never asking for availability', () => {
    const asked: string[] = []
    const choice = textFontChoice({ family: 'serif' }, (name) => {
      asked.push(name)
      return true
    })
    expect(choice).toEqual({ family: 'serif' })
    expect(asked).toEqual([])
  })

  it('reads a sans serif name as sans', () => {
    expect(familyForFontName('Microsoft Sans Serif')).toBe('arimo')
    expect(familyForFontName('MS Sans Serif')).toBe('arimo')
    expect(familyForFontName('Noto Serif')).toBe('serif')
  })
})

describe('the family text is laid out in (FNTQ3, FNTQ4)', () => {
  it('takes the explicit family, else the family the name draws as, else the default', () => {
    expect(drawnTextFamily({ fontName: 'Arial' })).toBe('arimo')
    expect(drawnTextFamily({ family: 'serif', fontName: 'Arial' })).toBe('serif')
    expect(drawnTextFamily({ fontName: '  ' })).toBe(DEFAULT_TEXT_FAMILY)
    expect(drawnTextFamily({})).toBe(DEFAULT_TEXT_FAMILY)
  })
})

describe('font names choose the bundled family (text-fonts.md FNT3)', () => {
  it('maps exact names, case-insensitive, to their metric-compatible family', () => {
    const cases: [string, string][] = [
      ['Arial', 'arimo'],
      ['helvetica', 'arimo'],
      ['Liberation Sans', 'arimo'],
      ['Arial Narrow', 'arimo-narrow'],
      ['Helvetica Narrow', 'arimo-narrow'],
      ['Times New Roman', 'tinos'],
      ['Times', 'tinos'],
      ['Courier New', 'cousine'],
      ['Courier', 'cousine'],
      ['Calibri', 'carlito'],
      ['Cambria', 'caladea'],
      ['Georgia', 'gelasio'],
      ['ISOCPEUR', 'osifont'],
      ['isoct', 'osifont'],
      ['Inter', 'inter'],
      ['Source Serif 4', 'serif'],
      ['JetBrains Mono', 'mono'],
    ]
    for (const [name, family] of cases) expect(familyForFontName(name), name).toBe(family)
  })

  it('removes style suffixes, comma styles and PDF subset prefixes before comparing', () => {
    expect(familyForFontName('ArialMT')).toBe('arimo')
    expect(familyForFontName('Arial-BoldMT')).toBe('arimo')
    expect(familyForFontName('Arial,Bold')).toBe('arimo')
    expect(familyForFontName('ABCDEF+TimesNewRomanPS-ItalicMT')).toBe('tinos')
    expect(familyForFontName('ArialNarrow-Bold')).toBe('arimo-narrow')
    expect(familyForFontName('Courier-BoldOblique')).toBe('cousine')
    expect(familyForFontName('Calibri Bold Italic')).toBe('carlito')
  })

  it('keeps a narrow face narrow', () => {
    expect(familyForFontName('Arial Narrow Bold')).toBe('arimo-narrow')
  })

  it('reads other names by their fragments, and any other given name as Arimo (FNTQ4)', () => {
    expect(familyForFontName('Consolas')).toBe('mono')
    expect(familyForFontName('Garamond')).toBe('serif')
    expect(familyForFontName('Segoe UI')).toBe('arimo')
    expect(familyForFontName('Firm Lettering 2')).toBe('arimo')
  })

  it('reads no name as the default family (FNTQ6)', () => {
    expect(familyForFontName('')).toBe(DEFAULT_TEXT_FAMILY)
  })

  it('tells when the family has the named face’s widths (FNT4)', () => {
    expect(familyMatchesFontWidths('Arial', 'arimo')).toBe(true)
    expect(familyMatchesFontWidths('arial mt', 'arimo')).toBe(true)
    expect(familyMatchesFontWidths('Helvetica', 'arimo')).toBe(false)
    expect(familyMatchesFontWidths('Arial Narrow', 'arimo')).toBe(false)
    expect(familyMatchesFontWidths('ISOCPEUR', 'osifont')).toBe(false)
  })
})
