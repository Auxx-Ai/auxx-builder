import { vectorArtErrors } from '../model/vector-art'
import {
  resetPreference,
  resetPreferenceStoreForTests,
  setPreference,
} from '../../shell/preferences'
import { describe, expect, it } from 'vitest'
import { PDF_VECTOR_ART_MAX_NUMBERS } from '../model/stamp'
import {
  addSignature,
  duplicateSignature,
  findSignature,
  newSignatureId,
  removeSignature,
  renameSignature,
  replaceSignature,
  setSignatureColor,
  setSignatureMark,
  signatureCopyName,
} from './book'
import {
  importConflicts,
  mergeImportedSignatures,
  parseSignaturesFile,
  SIGNATURES_FILE_DEFAULT_NAME,
  SIGNATURES_FILE_REFUSALS,
  signaturesFileName,
  signaturesFileText,
} from './file'
import {
  emptySignatureBook,
  initialsOf,
  markAspect,
  PDF_SIGNATURES_KEY,
  type PdfSignature,
  type PdfSignatureBook,
  type PdfSignatureMark,
  parseSignature,
  parseSignatureBook,
  SIGNATURE_IMAGE_MAX_BASE64_CHARS,
  signatureErrors,
  signatureMark,
  signatureMarkErrors,
} from './model'
import {
  createPdfSignaturePreferences,
  dateFormatOptions,
  defaultDateFormat,
  defaultSignaturePreferences,
  formatSignatureDate,
  PDF_SIGNATURE_PREFERENCES_KEY,
  readSignaturePreferences,
} from './preferences'
import { createSignatureStore, readSignatureBook, writeSignatureBook } from './store'

const drawn = (): PdfSignatureMark => ({
  kind: 'drawn',
  art: {
    paint: 'stroke',
    width: 60,
    height: 20,
    strokeWidth: 0.8,
    paths: [
      [1, 1, 30, 18, 59, 2],
      [10, 10, 10, 10],
    ],
  },
  strokeWidth: 'medium',
})

const typed = (): PdfSignatureMark => ({
  kind: 'typed',
  art: {
    paint: 'fill',
    width: 30,
    height: 10,
    shapes: [
      [
        [0, 0, 10, 0, 10, 10, 0, 10],
        [2, 2, 2, 8, 8, 8],
      ],
    ],
  },
  fontId: 'caveat',
  text: 'MK',
})

const image = (): PdfSignatureMark => ({
  kind: 'image',
  png: 'iVBORw0KGgo=',
  pixelWidth: 300,
  pixelHeight: 100,
})

const signature = (id = 'a', change: Partial<PdfSignature> = {}): PdfSignature => ({
  id,
  name: 'Maria Keller',
  color: '#000000',
  signature: drawn(),
  initials: null,
  ...change,
})

const book = (...signatures: PdfSignature[]): PdfSignatureBook => ({ version: 1, signatures })

/** A copy of `value` after `change` (for one bad field in a good value). */
function changed<T>(value: T, change: (copy: any) => void): unknown {
  const copy = structuredClone(value)
  change(copy)
  return copy
}

const memoryStorage = () => {
  const map = new Map<string, string>()
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    map,
  }
}

describe('signature validation', () => {
  it('accepts drawn, typed and image marks, with and without initials', () => {
    expect(signatureErrors(signature())).toEqual([])
    expect(signatureErrors(signature('b', { signature: typed(), initials: image() }))).toEqual([])
    expect(signatureErrors(signature('c', { signature: image(), initials: typed() }))).toEqual([])
    const good = signature()
    expect(parseSignature(good)).toBe(good)
    expect(parseSignatureBook(book(good, signature('b')))).not.toBeNull()
    expect(parseSignatureBook(emptySignatureBook())).toEqual({ version: 1, signatures: [] })
  })

  it('refuses a signature without an id, a name or a lowercase #rrggbb color', () => {
    expect(signatureErrors(null)).toEqual(['A signature must be an object.'])
    expect(signatureErrors(signature(''))).toEqual(['A signature needs an id.'])
    expect(signatureErrors(signature('__proto__'))).toEqual(['A signature needs an id.'])
    expect(signatureErrors(signature('a', { name: '  ' }))).toEqual(['A signature needs a name.'])
    for (const color of ['#FF0000', '#f00', 'red', '#00000g'])
      expect(signatureErrors(signature('a', { color }))).toEqual([
        'A signature needs a color as #rrggbb.',
      ])
    expect(signatureErrors(changed(signature(), (s) => delete s.initials))).toHaveLength(1)
    expect(signatureErrors(changed(signature(), (s) => (s.signature = null)))).toHaveLength(1)
    expect(parseSignature(signature('a', { name: '' }))).toBeNull()
  })

  it('refuses vector art that is not finite, positive, paired or within the size cap', () => {
    const stroke = (drawn() as { art: unknown }).art
    const fill = (typed() as { art: unknown }).art
    expect(vectorArtErrors(stroke, 'Art')).toEqual([])
    expect(vectorArtErrors(fill, 'Art')).toEqual([])
    expect(vectorArtErrors(null, 'Art')).toHaveLength(1)
    const bad = (art: unknown, change: (copy: any) => void) =>
      vectorArtErrors(changed(art, change), 'Art')
    expect(bad(stroke, (a) => (a.width = 0))).toHaveLength(1)
    expect(bad(stroke, (a) => (a.height = -1))).toHaveLength(1)
    expect(bad(stroke, (a) => (a.width = Number.POSITIVE_INFINITY))).toHaveLength(1)
    expect(bad(stroke, (a) => (a.strokeWidth = 0))).toHaveLength(1)
    expect(bad(stroke, (a) => (a.paint = 'dots'))).toHaveLength(1)
    expect(bad(stroke, (a) => (a.paths = []))).toHaveLength(1)
    // A path is at least two points, an even count of finite numbers.
    expect(bad(stroke, (a) => (a.paths[0] = [1, 2]))).toHaveLength(1)
    expect(bad(stroke, (a) => (a.paths[0] = [1, 2, 3, 4, 5]))).toHaveLength(1)
    expect(bad(stroke, (a) => (a.paths[0] = [1, 2, Number.NaN, 4]))).toHaveLength(1)
    expect(bad(stroke, (a) => (a.paths[0] = [1, 2, '3', 4]))).toHaveLength(1)
    expect(bad(stroke, (a) => (a.paths[0] = 'M0 0'))).toHaveLength(1)
    // A ring is at least three points.
    expect(bad(fill, (a) => (a.shapes = []))).toHaveLength(1)
    expect(bad(fill, (a) => (a.shapes[0] = []))).toHaveLength(1)
    expect(bad(fill, (a) => (a.shapes[0][1] = [0, 0, 1, 1]))).toHaveLength(1)
    expect(bad(fill, (a) => (a.shapes[0][1] = [0, 0, 1, 1, 2, 2, 3]))).toHaveLength(1)
    expect(bad(fill, (a) => (a.shapes[0] = [0, 0, 1, 1, 2, 2]))).toHaveLength(1)
    // The cap counts the numbers of all paths together.
    const half = new Array(PDF_VECTOR_ART_MAX_NUMBERS / 2).fill(1)
    expect(bad(stroke, (a) => (a.paths = [half, half]))).toEqual([])
    expect(bad(stroke, (a) => (a.paths = [half, half, [1, 1, 2, 2]]))).toHaveLength(1)
    expect(bad(fill, (a) => (a.shapes = [[half], [half, [0, 0, 1, 1, 2, 2]]]))).toHaveLength(1)
  })

  it('refuses a mark whose art does not fit its kind', () => {
    expect(signatureMarkErrors(drawn())).toEqual([])
    expect(signatureMarkErrors({ ...drawn(), art: (typed() as { art: unknown }).art })).toEqual([
      'A mark is drawn and needs stroked art.',
    ])
    expect(signatureMarkErrors({ ...typed(), art: (drawn() as { art: unknown }).art })).toEqual([
      'A mark is typed and needs filled art.',
    ])
    expect(signatureMarkErrors({ ...drawn(), strokeWidth: 'huge' })).toHaveLength(1)
    expect(signatureMarkErrors({ ...drawn(), strokeWidth: 0.8 })).toHaveLength(1)
    expect(signatureMarkErrors({ ...typed(), fontId: '' })).toHaveLength(1)
    expect(signatureMarkErrors({ ...typed(), text: ' ' })).toHaveLength(1)
    expect(signatureMarkErrors({ ...drawn(), art: undefined })).toHaveLength(1)
    expect(signatureMarkErrors({ ...drawn(), kind: 'scanned' })).toEqual([
      'A mark has an unknown kind.',
    ])
    expect(signatureMarkErrors('drawn')).toEqual(['A mark must be an object.'])
  })

  it('refuses an image mark without base64 text, whole pixel sizes or within the size cap', () => {
    expect(signatureMarkErrors(image())).toEqual([])
    expect(signatureMarkErrors({ ...image(), png: '' })).toHaveLength(1)
    expect(signatureMarkErrors({ ...image(), png: 'data:image/png;base64,iVBORw0KGgo=' })).toEqual([
      'A mark needs its picture as base64 text.',
    ])
    expect(signatureMarkErrors({ ...image(), png: 'abc' })).toHaveLength(1)
    expect(signatureMarkErrors({ ...image(), png: 42 })).toHaveLength(1)
    expect(signatureMarkErrors({ ...image(), pixelWidth: 0 })).toHaveLength(1)
    expect(signatureMarkErrors({ ...image(), pixelHeight: 10.5 })).toHaveLength(1)
    expect(signatureMarkErrors({ ...image(), pixelHeight: '100' })).toHaveLength(1)
    const full = 'A'.repeat(SIGNATURE_IMAGE_MAX_BASE64_CHARS)
    expect(signatureMarkErrors({ ...image(), png: full })).toEqual([])
    expect(signatureMarkErrors({ ...image(), png: `${full}AAAA` })).toEqual([
      'A mark holds a picture that is too large.',
    ])
    // Both marks as images at the cap stay under the plan's 100 KB.
    const largest = signature('a', {
      signature: { ...image(), png: full } as PdfSignatureMark,
      initials: { ...image(), png: full } as PdfSignatureMark,
    })
    expect(JSON.stringify(largest).length).toBeLessThan(100_000)
  })

  it('refuses a book of another version, with an invalid signature or an id used twice', () => {
    expect(parseSignatureBook(null)).toBeNull()
    expect(parseSignatureBook({ version: 2, signatures: [] })).toBeNull()
    expect(parseSignatureBook({ version: 1 })).toBeNull()
    expect(parseSignatureBook(book(signature(), signature('b', { color: 'blue' })))).toBeNull()
    expect(parseSignatureBook(book(signature('a'), signature('a')))).toBeNull()
  })

  it('gives a mark by role, its aspect and the initials of a name', () => {
    const both = signature('a', { initials: typed() })
    expect(signatureMark(both, 'signature')).toBe(both.signature)
    expect(signatureMark(both, 'initials')).toBe(both.initials)
    expect(signatureMark(signature(), 'initials')).toBeNull()
    expect(markAspect(drawn())).toBe(3)
    expect(markAspect(typed())).toBe(3)
    expect(markAspect({ ...image(), pixelWidth: 250 } as PdfSignatureMark)).toBe(2.5)
    expect(initialsOf('Maria Keller')).toBe('MK')
    expect(initialsOf('  ann  marie   lee ')).toBe('AML')
    expect(initialsOf('émile')).toBe('É')
    expect(initialsOf('   ')).toBe('')
  })
})

describe('edits of the saved signatures', () => {
  it('adds, replaces and removes without changing the book it was given', () => {
    const empty = emptySignatureBook()
    const one = addSignature(empty, signature('a'))
    expect(empty.signatures).toEqual([])
    const two = addSignature(one, signature('b', { name: 'Bo' }))
    expect(two.signatures.map((s) => s.id)).toEqual(['a', 'b'])
    expect(findSignature(two, 'b')?.name).toBe('Bo')
    expect(findSignature(two, 'z')).toBeNull()
    // An id the book has is replaced in its place, by add and by replace.
    const again = addSignature(two, signature('a', { name: 'Ann' }))
    expect(again.signatures.map((s) => s.name)).toEqual(['Ann', 'Bo'])
    const replaced = replaceSignature(two, signature('b', { color: '#0000ff' }))
    expect(replaced.signatures[1].color).toBe('#0000ff')
    expect(replaceSignature(two, signature('z')).signatures).toEqual(two.signatures)
    expect(removeSignature(two, 'a').signatures.map((s) => s.id)).toEqual(['b'])
    expect(removeSignature(two, 'z').signatures).toEqual(two.signatures)
    expect(parseSignatureBook(again)).not.toBeNull()
  })

  it('duplicates a signature after it under the next free name', () => {
    const start = book(signature('a'), signature('b', { name: 'Bo' }))
    let added = ''
    const once = duplicateSignature(start, 'a', { newId: () => 'c', onAdded: (id) => (added = id) })
    expect(added).toBe('c')
    expect(once.signatures.map((s) => [s.id, s.name])).toEqual([
      ['a', 'Maria Keller'],
      ['c', 'Maria Keller 2'],
      ['b', 'Bo'],
    ])
    // The copy holds its own marks.
    expect(once.signatures[1].signature).toEqual(start.signatures[0].signature)
    expect(once.signatures[1].signature).not.toBe(start.signatures[0].signature)
    const twice = duplicateSignature(once, 'a', { newId: () => 'd' })
    expect(findSignature(twice, 'd')?.name).toBe('Maria Keller 3')
    expect(signatureCopyName(twice, 'bo')).toBe('bo 2')
    expect(
      duplicateSignature(start, 'a', { name: ' Deputy ', newId: () => 'e' }).signatures[1].name,
    ).toBe('Deputy')
    expect(duplicateSignature(start, 'z')).toBe(start)
    expect(newSignatureId()).not.toBe(newSignatureId())
    expect(parseSignatureBook(twice)).not.toBeNull()
  })

  it('renames, colors and sets marks, ignoring what is not valid', () => {
    const start = book(signature('a'))
    expect(renameSignature(start, 'a', '  Ann Lee ').signatures[0].name).toBe('Ann Lee')
    expect(renameSignature(start, 'a', '   ')).toBe(start)
    expect(setSignatureColor(start, 'a', '#0000FF').signatures[0].color).toBe('#0000ff')
    expect(setSignatureColor(start, 'a', 'blue')).toBe(start)
    const withInitials = setSignatureMark(start, 'a', 'initials', typed())
    expect(withInitials.signatures[0].initials).toEqual(typed())
    expect(start.signatures[0].initials).toBeNull()
    expect(setSignatureMark(withInitials, 'a', 'initials', null).signatures[0].initials).toBeNull()
    expect(setSignatureMark(start, 'a', 'signature', image()).signatures[0].signature).toEqual(
      image(),
    )
    // A signature always has its signature mark.
    expect(setSignatureMark(start, 'a', 'signature', null)).toBe(start)
    expect(setSignatureMark(start, 'z', 'initials', typed()).signatures).toEqual(start.signatures)
  })
})

describe('the signatures and their storage', () => {
  it('keeps the book in storage and reads a broken value as empty', () => {
    const storage = memoryStorage()
    const store = createSignatureStore(storage)
    expect(store.get().signatures).toEqual([])
    expect(store.persisted()).toBe(true)
    let notified = 0
    const stop = store.subscribe(() => notified++)
    expect(store.update((b) => addSignature(b, signature('a')))).toBe(true)
    expect(notified).toBe(1)
    expect(readSignatureBook(storage).signatures.map((s) => s.id)).toEqual(['a'])
    expect(createSignatureStore(storage).get()).toEqual(store.get())
    stop()
    store.set(emptySignatureBook())
    expect(notified).toBe(1)
    for (const broken of ['{"version":9,"signatures":[]}', '{broken', '[]']) {
      storage.map.set(PDF_SIGNATURES_KEY, broken)
      expect(readSignatureBook(storage)).toEqual(emptySignatureBook())
    }
    storage.map.set(PDF_SIGNATURES_KEY, JSON.stringify(book(signature('a', { color: 'red' }))))
    expect(readSignatureBook(storage)).toEqual(emptySignatureBook())
  })

  it('follows another tab’s write on reload', () => {
    const storage = memoryStorage()
    const store = createSignatureStore(storage)
    store.set(book(signature('a')))
    let notified = 0
    store.subscribe(() => notified++)
    writeSignatureBook(book(signature('a'), signature('b')), storage)
    expect(store.get().signatures).toHaveLength(1)
    store.reload()
    expect(store.get().signatures.map((s) => s.id)).toEqual(['a', 'b'])
    expect(notified).toBe(1)
  })

  it('keeps the book for this tab when storage refuses the write, and says so', () => {
    const storage = memoryStorage()
    let full = false
    const refusing = {
      getItem: storage.getItem,
      setItem(key: string, value: string) {
        if (full) throw new Error('QuotaExceededError')
        storage.setItem(key, value)
      },
    }
    const store = createSignatureStore(refusing)
    expect(store.update((b) => addSignature(b, signature('a')))).toBe(true)
    full = true
    expect(store.update((b) => addSignature(b, signature('b')))).toBe(false)
    expect(store.persisted()).toBe(false)
    // This tab still has both; storage holds the last accepted book.
    expect(store.get().signatures.map((s) => s.id)).toEqual(['a', 'b'])
    expect(readSignatureBook(storage).signatures.map((s) => s.id)).toEqual(['a'])
    full = false
    expect(store.update((b) => removeSignature(b, 'a'))).toBe(true)
    expect(store.persisted()).toBe(true)
    expect(readSignatureBook(storage).signatures.map((s) => s.id)).toEqual(['b'])
  })

  it('works in memory without storage or with storage that cannot be read', () => {
    const none = createSignatureStore(null)
    expect(none.persisted()).toBe(false)
    expect(none.set(book(signature('a')))).toBe(false)
    expect(none.get().signatures).toHaveLength(1)
    expect(writeSignatureBook(emptySignatureBook(), null)).toBe(false)
    const closed = createSignatureStore({
      getItem() {
        throw new Error('SecurityError')
      },
      setItem() {
        throw new Error('SecurityError')
      },
    })
    expect(closed.get()).toEqual(emptySignatureBook())
    expect(closed.persisted()).toBe(false)
  })
})

describe('.auxxsign files', () => {
  it('round-trips signatures and names the file', () => {
    const signatures = [
      signature('a', { initials: typed() }),
      signature('b', { name: 'Bo: Lee', signature: image(), color: '#0000ff' }),
    ]
    const text = signaturesFileText(signatures)
    expect(JSON.parse(text)).toMatchObject({ format: 'auxx-signatures', version: 1 })
    expect(parseSignaturesFile(text)).toEqual({ signatures })
    expect(signaturesFileName(signatures)).toBe(SIGNATURES_FILE_DEFAULT_NAME)
    expect(SIGNATURES_FILE_DEFAULT_NAME).toBe('Signatures.auxxsign')
    expect(signaturesFileName([signatures[1]])).toBe('Bo- Lee.auxxsign')
    expect(signaturesFileName([])).toBe(SIGNATURES_FILE_DEFAULT_NAME)
  })

  it('refuses other files, a newer version, an empty file and an invalid signature', () => {
    const file = JSON.parse(signaturesFileText([signature('a')]))
    const read = (change: (copy: any) => void) =>
      parseSignaturesFile(JSON.stringify(changed(file, change)))
    expect(parseSignaturesFile('nope')).toEqual({ refusal: SIGNATURES_FILE_REFUSALS.notJson })
    expect(parseSignaturesFile('null')).toEqual({ refusal: SIGNATURES_FILE_REFUSALS.notJson })
    expect(read((f) => (f.format = 'auxx-pdf-tools'))).toEqual({
      refusal: SIGNATURES_FILE_REFUSALS.notJson,
    })
    expect(read((f) => (f.version = 2))).toEqual({ refusal: SIGNATURES_FILE_REFUSALS.version })
    expect(read((f) => (f.version = '1'))).toEqual({ refusal: SIGNATURES_FILE_REFUSALS.invalid })
    expect(read((f) => delete f.signatures)).toEqual({ refusal: SIGNATURES_FILE_REFUSALS.invalid })
    expect(read((f) => (f.signatures = []))).toEqual({ refusal: SIGNATURES_FILE_REFUSALS.empty })
    expect(read((f) => (f.signatures[0].signature.art.paths[0] = [1, 2, 3]))).toEqual({
      refusal: SIGNATURES_FILE_REFUSALS.invalid,
    })
    // One invalid signature refuses the whole file, as does an id used twice.
    expect(read((f) => f.signatures.push({ ...signature('b'), name: '' }))).toEqual({
      refusal: SIGNATURES_FILE_REFUSALS.invalid,
    })
    expect(read((f) => f.signatures.push(signature('a')))).toEqual({
      refusal: SIGNATURES_FILE_REFUSALS.invalid,
    })
  })

  it('adds imported signatures and replaces one with the same id only when told to', () => {
    const own = book(signature('a'), signature('b', { name: 'Bo' }))
    const imported = [
      signature('a', { name: 'Maria K.' }),
      signature('b', { name: 'Bo' }),
      signature('c', { name: 'Cy' }),
    ]
    // The same signature again is no conflict.
    expect(importConflicts(own, imported).map((s) => s.id)).toEqual(['a'])
    expect(importConflicts(own, [imported[2]])).toEqual([])
    const kept = mergeImportedSignatures(own, imported)
    expect(kept.signatures.map((s) => [s.id, s.name])).toEqual([
      ['a', 'Maria Keller'],
      ['b', 'Bo'],
      ['c', 'Cy'],
    ])
    const replaced = mergeImportedSignatures(own, imported, ['a'])
    expect(replaced.signatures.map((s) => [s.id, s.name])).toEqual([
      ['a', 'Maria K.'],
      ['b', 'Bo'],
      ['c', 'Cy'],
    ])
    expect(mergeImportedSignatures(own, imported, new Set(['a']))).toEqual(replaced)
    expect(own.signatures).toHaveLength(2)
    expect(replaced.signatures[2]).not.toBe(imported[2])
    expect(parseSignatureBook(replaced)).not.toBeNull()
  })
})

describe('the date under a signature', () => {
  it('writes a date in each format from its local parts', () => {
    const date = new Date(2026, 9, 12, 23, 59)
    expect(formatSignatureDate(date, 'medium')).toBe('Oct 12, 2026')
    expect(formatSignatureDate(date, 'us')).toBe('10/12/2026')
    expect(formatSignatureDate(date, 'eu')).toBe('12.10.2026')
    expect(formatSignatureDate(date, 'iso')).toBe('2026-10-12')
    const early = new Date(2027, 0, 5, 0, 0)
    expect(formatSignatureDate(early, 'medium')).toBe('Jan 5, 2027')
    expect(formatSignatureDate(early, 'us')).toBe('01/05/2027')
    expect(formatSignatureDate(early, 'eu')).toBe('05.01.2027')
    expect(formatSignatureDate(early, 'iso')).toBe('2027-01-05')
    expect(dateFormatOptions(date)).toEqual([
      { value: 'medium', label: 'Oct 12, 2026' },
      { value: 'us', label: '10/12/2026' },
      { value: 'eu', label: '12.10.2026' },
      { value: 'iso', label: '2026-10-12' },
    ])
  })

  it('starts from the browser’s locale', () => {
    for (const locale of ['en-US', 'en', 'en-GB', 'en-AU', 'hi-IN', 'xx', '', null, undefined])
      expect(defaultDateFormat(locale)).toBe('medium')
    for (const locale of ['de', 'de-DE', 'de_AT', 'fr-FR', 'es', 'it-IT', 'pl', 'nl-NL', 'nb-NO'])
      expect(defaultDateFormat(locale)).toBe('eu')
    for (const locale of ['sv-SE', 'ja', 'ja-JP', 'zh-CN', 'zh-Hant-TW', 'ko-KR', 'hu', 'en-CA'])
      expect(defaultDateFormat(locale)).toBe('iso')
    expect(defaultDateFormat('fr-CA')).toBe('iso')
    expect(defaultSignaturePreferences('de-DE')).toEqual({
      dateFormat: 'eu',
      lastUsed: null,
      showName: false,
      showDate: false,
    })
  })
})

describe('signature preferences', () => {
  it('starts with the defaults and remembers every change', () => {
    const storage = memoryStorage()
    const store = createPdfSignaturePreferences(storage, 'en-US')
    expect(store.get()).toEqual(defaultSignaturePreferences('en-US'))
    expect(storage.map.has(PDF_SIGNATURE_PREFERENCES_KEY)).toBe(false)
    let notified = 0
    const stop = store.subscribe(() => notified++)
    store.update({ showDate: true })
    store.update({ lastUsed: { signatureId: 'a', mark: 'initials' }, dateFormat: 'iso' })
    expect(notified).toBe(2)
    const expected = {
      dateFormat: 'iso',
      lastUsed: { signatureId: 'a', mark: 'initials' },
      showName: false,
      showDate: true,
    }
    expect(store.get()).toEqual(expected)
    // The old key keeps the remembered state; the format is the preference
    // `units.signatureDateFormat`.
    const { dateFormat: _format, ...state } = expected
    expect(JSON.parse(storage.map.get(PDF_SIGNATURE_PREFERENCES_KEY) ?? '')).toEqual({
      version: 1,
      ...state,
    })
    // Another session (and another locale) reads what was chosen.
    expect(createPdfSignaturePreferences(storage, 'de-DE').get()).toEqual(expected)
    stop()
    store.set(defaultSignaturePreferences('de-DE'))
    expect(notified).toBe(2)
    expect(readSignaturePreferences(storage, 'en-US').dateFormat).toBe('eu')
  })

  it("moves a stored format once, saves no language's format and follows Preferences", () => {
    const storage = memoryStorage()
    storage.map.set(
      PDF_SIGNATURE_PREFERENCES_KEY,
      JSON.stringify({ version: 1, dateFormat: 'us', lastUsed: null, showName: true }),
    )
    const store = createPdfSignaturePreferences(storage, 'de-DE')
    expect(store.get()).toMatchObject({ dateFormat: 'us', showName: true })
    store.update({ showDate: true })
    expect(readSignaturePreferences(storage, 'de-DE').dateFormat).toBe('us')
    // A browser with nothing chosen: toggling Date saves no format, so the language still rules.
    const fresh = memoryStorage()
    createPdfSignaturePreferences(fresh, 'de-DE').update({ showDate: true })
    expect(readSignaturePreferences(fresh, 'sv-SE').dateFormat).toBe('iso')
    // Preferences (the browser's store) reaches the browser's signature store.
    resetPreferenceStoreForTests()
    const shared = createPdfSignaturePreferences(undefined, 'en-US')
    expect(shared.get().dateFormat).toBe('medium')
    let notified = 0
    shared.subscribe(() => notified++)
    setPreference('units.signatureDateFormat', 'iso', 'pdf')
    expect(shared.get().dateFormat).toBe('iso')
    expect(notified).toBe(1)
    resetPreference('units.signatureDateFormat')
    expect(shared.get().dateFormat).toBe('medium')
    resetPreferenceStoreForTests()
  })

  it('ignores invalid stored fields one by one, another version and broken text', () => {
    const storage = memoryStorage()
    storage.map.set(
      PDF_SIGNATURE_PREFERENCES_KEY,
      JSON.stringify({
        version: 1,
        dateFormat: 'long',
        lastUsed: { signatureId: 'a', mark: 'seal' },
        showName: true,
        showDate: 'yes',
      }),
    )
    expect(readSignaturePreferences(storage, 'sv-SE')).toEqual({
      dateFormat: 'iso',
      lastUsed: null,
      showName: true,
      showDate: false,
    })
    storage.map.set(
      PDF_SIGNATURE_PREFERENCES_KEY,
      JSON.stringify({ version: 2, dateFormat: 'us', showName: true }),
    )
    expect(readSignaturePreferences(storage, 'en-US')).toEqual(defaultSignaturePreferences('en-US'))
    storage.map.set(PDF_SIGNATURE_PREFERENCES_KEY, '{broken')
    expect(readSignaturePreferences(storage, 'en-US')).toEqual(defaultSignaturePreferences('en-US'))
    // A caller's invalid value is not kept either.
    const store = createPdfSignaturePreferences(storage, 'en-US')
    store.update({ dateFormat: 'long' as never })
    expect(store.get().dateFormat).toBe('medium')
  })

  it('keeps changes for this tab when storage refuses, and follows another tab on reload', () => {
    const refusing = {
      getItem: () => null,
      setItem() {
        throw new Error('QuotaExceededError')
      },
    }
    const tabOnly = createPdfSignaturePreferences(refusing, 'en-US')
    tabOnly.update({ showName: true })
    expect(tabOnly.get().showName).toBe(true)

    const storage = memoryStorage()
    const store = createPdfSignaturePreferences(storage, 'en-US')
    expect(store.get().showDate).toBe(false)
    createPdfSignaturePreferences(storage, 'en-US').update({ showDate: true })
    expect(store.get().showDate).toBe(false)
    let notified = 0
    store.subscribe(() => notified++)
    store.reload()
    expect(store.get().showDate).toBe(true)
    expect(notified).toBe(1)
  })
})
