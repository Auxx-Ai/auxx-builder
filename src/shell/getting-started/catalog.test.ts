import { Rocket } from 'lucide-react'
import { afterEach, describe, expect, it } from 'vitest'
import {
  type GettingStartedCatalog,
  type GettingStartedStep,
  catalogProblems,
  gettingStartedCatalog,
  registerGettingStarted,
  signalInput,
  stepsDoneByAction,
  stepsDoneBySignals,
} from './catalog'

interface Doc {
  walls: number
}

const step = (
  key: string,
  extra: Partial<GettingStartedStep<Doc>> = {},
): GettingStartedStep<Doc> => ({
  key,
  label: `Do ${key}`,
  description: `Does ${key}.`,
  icon: Rocket,
  color: 'blue',
  actionLabel: key,
  actionId: `action.${key}`,
  ...extra,
})

const catalog: GettingStartedCatalog<Doc> = {
  app: 'design',
  steps: [
    step('create', { doneWhen: ({ entries }) => entries.some((e) => e.kind === 'design') }),
    step('walls', { doneWhen: ({ document }) => (document?.walls ?? 0) > 0 }),
    step('broken', {
      doneWhen: () => {
        throw new Error('no')
      },
    }),
    step('export'),
  ],
}

let unregister: (() => void) | undefined
afterEach(() => unregister?.())

describe('Getting started catalog', () => {
  it('a sound catalog has no problems; duplicate keys, empty catalogs and foreign tutorials do', () => {
    expect(catalogProblems(catalog)).toEqual([])
    expect(catalogProblems({ app: 'pdf', steps: [] })).toHaveLength(1)
    expect(catalogProblems({ app: 'pdf', steps: [step('a'), step('a')] })).toEqual([
      'pdf: step key "a" is used twice.',
    ])
    expect(
      catalogProblems({ app: 'pdf', steps: [step('a', { tutorialId: 'design.basics' })] }),
    ).toHaveLength(1)
  })

  it('registers one catalog per app and refuses a broken one', () => {
    const before = gettingStartedCatalog('design')
    unregister = registerGettingStarted(catalog)
    expect(gettingStartedCatalog('design')).toBe(catalog)
    const stand = registerGettingStarted({ ...catalog })
    expect(gettingStartedCatalog('design')).not.toBe(catalog)
    // The unregister puts back the catalog it replaced.
    stand()
    expect(gettingStartedCatalog('design')).toBe(catalog)
    expect(() => registerGettingStarted({ app: 'pdf', steps: [] })).toThrow()
    unregister()
    expect(gettingStartedCatalog('design')).toBe(before)
  })

  it('signals skip samples and the Trash', () => {
    const entries = [
      { id: 's', kind: 'design' },
      { id: 't', kind: 'design', trashed: true },
    ]
    const sampleOnly = signalInput({ document: { walls: 4 }, documentId: 's', entries }, ['s'])
    expect(sampleOnly).toEqual({ document: null, entries: [] })
    expect(stepsDoneBySignals(catalog, sampleOnly)).toEqual([])
    const real = signalInput(
      {
        document: { walls: 4 },
        documentId: 'r',
        entries: [...entries, { id: 'r', kind: 'design' }],
      },
      ['s'],
    )
    // The throwing signal counts as false; a step without a signal is never done by signals.
    expect(stepsDoneBySignals(catalog, real)).toEqual(['create', 'walls'])
    expect(stepsDoneBySignals(catalog, real, ['create'])).toEqual(['walls'])
  })

  it('a step without a signal is done by its action', () => {
    expect(stepsDoneByAction(catalog, 'action.export')).toEqual(['export'])
    expect(stepsDoneByAction(catalog, 'action.walls')).toEqual([])
  })
})
