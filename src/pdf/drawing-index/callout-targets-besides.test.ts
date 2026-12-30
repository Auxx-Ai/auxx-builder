/**
 * Callout targets over the register's keys described, not listed: every question has the answer of
 * the targets built from the keys themselves, and so do the callouts and references resolved
 * against them.
 */
import { describe, expect, it } from 'vitest'
import type { ProjectSheet } from '../../persistence/project-register'
import {
  type CalloutCandidates,
  type CalloutTargets,
  calloutTargets,
  documentCalloutTargets,
  documentTargetKeys,
  rememberSetCalloutKeys,
  knownSetCalloutKeys,
  knownSetCalloutSource,
  resolveCallouts,
  sheetsNamed,
  specTargetsOf,
  unresolvedReferences,
} from './callout-resolver'
import { registerCalloutKeys, registerCalloutKeysBesides } from './register-callouts'

const revision = (documentId: string, pageId = `${documentId}-p0`) => ({ documentId, pageId })

const sheet = (id: string, number: string, documentId: string, extra = {}): ProjectSheet =>
  ({ id, number, revisions: [revision(documentId)], ...extra }) as ProjectSheet

const REGISTER: ProjectSheet[] = [
  sheet('own', 'A-101', 'doc-own'),
  sheet('a', 'A-102', 'doc-a'),
  sheet('a2', 'a 102', 'doc-b'),
  sheet('a3', 'A-102', 'doc-b'),
  sheet('b', 'S2.09', 'doc-c'),
  sheet('c', 'A2.09', 'doc-d'),
  sheet('d', 'S300', 'doc-e'),
  sheet('e', 'S310', 'doc-own'),
  sheet('f', 'K', 'doc-f'),
  sheet('g', '101', 'doc-g'),
  sheet('h', 'A-101', 'doc-h'),
  sheet('s1', '09 29 00', 'doc-spec', { kind: 'spec', title: 'Gypsum' }),
  sheet('s2', '09 29 00', 'doc-own', { kind: 'spec', title: 'Own spec' }),
  // An earlier revision in the document left out: left out too.
  {
    id: 'moved',
    number: 'M-1',
    revisions: [revision('doc-own', 'doc-own-p9'), revision('doc-m')],
  } as ProjectSheet,
]

const QUESTIONS = [
  'a-101',
  'a-102',
  'a 102',
  'A102',
  'A101',
  's2.09',
  'S209',
  '209',
  'S300',
  's310',
  'S310',
  'k',
  'K',
  '101',
  '102',
  'm-1',
  'M1',
  'nothing',
  '',
  'own-sheet',
  'OWNSHEET',
  'SK-1',
  'sk-1',
]

/** Every answer of `targets`, as data. */
const answers = (targets: CalloutTargets) => ({
  hasKeys: targets.hasKeys,
  hasSpecs: targets.hasSpecs,
  keys: targets.keys,
  numbers: targets.numbers,
  each: QUESTIONS.map((text) => ({
    text,
    byText: targets.byText.get(text),
    byFold: targets.byFold.get(text),
    words: targets.words.get(text),
    numbersByFold: targets.numbersByFold.get(text),
    numbersBySuffix: targets.numbersBySuffix.get(text),
    named: sheetsNamed(targets, text),
    resolves: text ? targets.nameResolves(text, null) : null,
    series: text ? targets.nameResolves(text, text.toUpperCase().slice(0, 2)) : null,
  })),
  specs: ['092900', '09 29 00', '0929', '092116'].map((section) => targets.specs.get(section)),
  specFound: specTargetsOf(targets, { section: '092900', start: 0, end: 6 } as never),
})

const line = (text: string, words: string[], sheetName?: string) => ({
  line: text,
  boxMm: { minX: 10, minY: 10, maxX: 20, maxY: 12 },
  words,
  ...(sheetName
    ? { reference: { detail: null, sheet: sheetName, start: 0, end: sheetName.length } }
    : {}),
  spans: [],
  runs: [],
})

const CANDIDATES = {
  sourceIndex: 0,
  lines: [
    line('A-102', ['a-102'], 'A-102'),
    line('SEE S300 SERIES', ['s300'], 'S300'),
    line('SEE A-101 AND S310', ['a-101', 's310']),
    line('REFER TO Z-999', ['z-999'], 'Z-999'),
    line('SEE SHEET 2.09', ['2.09'], '2.09'),
    line('SEE M-1', ['m-1'], 'M-1'),
  ],
} as unknown as CalloutCandidates

describe('callout targets of the register described (LR-6a)', () => {
  const documents = ['doc-own', 'doc-a', 'doc-b', 'doc-spec', 'doc-m', 'doc-none']
  const ownKeyCases: [
    string,
    { sheets: { sheetNumber: { text: string } | null }[] } | null,
    string[],
  ][] = [
    ['nothing of its own', null, []],
    ['its read number', { sheets: [{ sheetNumber: { text: 'A-101' } }] }, []],
    ['another number', { sheets: [{ sheetNumber: { text: 'OWN-SHEET' } }] }, []],
    ['a label', { sheets: [{ sheetNumber: null }] }, ['SK-1']],
  ]
  for (const documentId of documents)
    for (const [name, index, labels] of ownKeyCases)
      it(`answers as the keys listed: ${documentId}, ${name}`, () => {
        const described = registerCalloutKeysBesides(REGISTER, documentId)
        const listed = registerCalloutKeys(REGISTER, { leaveOut: documentId })
        expect(described.keys()).toBe(listed)
        const keys = documentTargetKeys(index as never, labels, listed)
        const plain = calloutTargets(keys)
        const fast = documentCalloutTargets(index as never, labels, described)
        expect(answers(fast)).toEqual(answers(plain))
        const box = { minX: 0, minY: 0, maxX: 5, maxY: 5 }
        const candidates = () => structuredClone(CANDIDATES)
        expect(resolveCallouts(candidates(), fast, box)).toEqual(
          resolveCallouts(candidates(), plain, box),
        )
        expect(unresolvedReferences(candidates(), fast, box)).toEqual(
          unresolvedReferences(candidates(), plain, box),
        )
      })

  it('makes one object per register and document, and one set of targets while its keys hold', () => {
    const described = registerCalloutKeysBesides(REGISTER, 'doc-a')
    expect(registerCalloutKeysBesides(REGISTER, 'doc-a')).toBe(described)
    const targets = documentCalloutTargets(null, [], described)
    expect(documentCalloutTargets(null, [], described)).toBe(targets)
    expect(documentCalloutTargets(null, ['SK-1'], described)).not.toBe(targets)
  })

  it('remembers keys described as the source and lists them when asked', () => {
    const described = registerCalloutKeysBesides(REGISTER, 'doc-a')
    rememberSetCalloutKeys('doc-a', described)
    expect(knownSetCalloutSource('doc-a')).toBe(described)
    expect(knownSetCalloutKeys('doc-a')).toBe(described.keys())
    const alone = [sheet('only', 'A-1', 'doc-alone')]
    rememberSetCalloutKeys('doc-alone', registerCalloutKeysBesides(alone, 'doc-alone'))
    expect(knownSetCalloutKeys('doc-alone')).toEqual([])
    rememberSetCalloutKeys('doc-a', [])
    expect(knownSetCalloutKeys('doc-a')).toEqual([])
  })
})
