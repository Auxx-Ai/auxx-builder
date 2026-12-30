/**
 * The aspect list: aspects read from titles with the list in force, the phrase a hand-set aspect
 * offers, and a saved list read back.
 */
import { describe, expect, it } from 'vitest'
import {
  aspectOfTitle,
  BUILT_IN_ASPECTS,
  effectiveAspectList,
  foldTitle,
  learnedPhrase,
  newAspectId,
  readAspectList,
  withAspectWord,
} from './aspects'

describe('aspectOfTitle (LG12)', () => {
  it('reads the built-in aspects from the plan’s title words', () => {
    const read = (title: string) => aspectOfTitle(title).aspect
    expect(read('LEVEL 2 BOTTOM MAT REINFORCING PLAN')).toBe('rebar-bottom')
    expect(read('LEVEL 2 BOT. REINF. PLAN')).toBe('rebar-bottom')
    expect(read('LEVEL 2 TOP REINFORCING PLAN')).toBe('rebar-top')
    expect(read('LEVEL 3 POST-TENSIONED SLAB PLAN')).toBe('pt')
    expect(read('LEVEL 3 TENDON LAYOUT')).toBe('pt')
    expect(read('LEVEL 4 EMBEDS PLAN')).toBe('embeds')
    expect(read('LEVEL 4 EDGE OF SLAB PLAN')).toBe('slab-edge')
    expect(read('LEVEL 5 SHORING AND RESHORE PLAN')).toBe('formwork')
    expect(read('LEVEL 2 FRAMING PLAN')).toBe('general')
    expect(read('')).toBe('general')
    // Whole words: "RESHORING" is not "SHORING" (it is its own word), "TOPPING" is no top mat.
    expect(aspectOfTitle('RESHORING PLAN').word).toBe('RESHORING')
    expect(read('LEVEL 2 TOPPING MAT PLAN')).toBe('general')
  })

  it('takes the longest word found, and a list the user edited', () => {
    expect(aspectOfTitle('TOP AND BOTTOM MAT PLAN')).toEqual({
      aspect: 'rebar-bottom',
      word: 'BOTTOM MAT',
    })
    const list = withAspectWord(BUILT_IN_ASPECTS, 'rebar-bottom', 'B.M. REBAR')
    expect(aspectOfTitle('LEVEL 2 B.M. REBAR', list).aspect).toBe('rebar-bottom')
    expect(aspectOfTitle('LEVEL 2 B.M. REBAR').aspect).toBe('general')
  })

  it('folds marks between letters', () => {
    expect(foldTitle('Bot. Reinf.')).toBe('BOT REINF')
    expect(foldTitle(' POST-TENSION ')).toBe('POST TENSION')
  })
})

describe('learnedPhrase (LG13)', () => {
  it('offers the phrase of the title the list lacks, without level and plan words', () => {
    expect(learnedPhrase('LEVEL 2 B.M. REBAR PLAN', 'rebar-bottom')).toBe('B.M. REBAR')
    expect(learnedPhrase('3RD FLOOR LOWER STEEL - AREA B', 'rebar-bottom')).toBe('STEEL')
    expect(learnedPhrase('L2 SLAB SLEEVES PLAN', 'embeds')).toBe('SLEEVES')
  })

  it('offers nothing when the list reads it already, for General, or with nothing left', () => {
    expect(learnedPhrase('LEVEL 2 BOTTOM MAT PLAN', 'rebar-bottom')).toBeNull()
    expect(learnedPhrase('LEVEL 2 SLEEVES PLAN', 'general')).toBeNull()
    expect(learnedPhrase('LEVEL 2 FRAMING PLAN', 'pt')).toBeNull()
    expect(learnedPhrase('LEVEL 2 PLAN', 'unknown')).toBeNull()
    // A phrase that is another aspect's word is not offered twice.
    expect(learnedPhrase('LEVEL 2 TOP MAT PLAN', 'rebar-bottom')).toBeNull()
  })
})

describe('the saved list', () => {
  it('reads a list with General first and every built-in aspect, and refuses others', () => {
    const list = withAspectWord(BUILT_IN_ASPECTS, 'pt', 'P.T.')
    expect(readAspectList(JSON.parse(JSON.stringify(list)))).toEqual(list)
    const added = [...list, { id: 'sleeves', name: 'Sleeves', words: ['SLEEVE'] }]
    expect(readAspectList(added)).toEqual(added)
    expect(readAspectList(null)).toBeNull()
    expect(readAspectList(list.slice(1))).toBeNull()
    expect(readAspectList(list.filter((aspect) => aspect.id !== 'pt'))).toBeNull()
    expect(readAspectList([...list, { ...list[1] }])).toBeNull()
    expect(readAspectList([...list, { id: 'x', name: 'X', words: [' '] }])).toBeNull()
  })

  it('names new aspects uniquely and prefers a project’s list', () => {
    expect(newAspectId(BUILT_IN_ASPECTS, 'Sleeves')).toBe('sleeves')
    expect(newAspectId(BUILT_IN_ASPECTS, 'PT')).toBe('pt-2')
    const user = withAspectWord(BUILT_IN_ASPECTS, 'pt', 'P.T.')
    expect(effectiveAspectList(null)).toBe(BUILT_IN_ASPECTS)
    expect(effectiveAspectList(user)).toBe(user)
    expect(effectiveAspectList(user, BUILT_IN_ASPECTS)).toBe(BUILT_IN_ASPECTS)
  })
})
