/**
 * The ribbon's tooltip card with an explanation: the picture shows only for an action with an entry
 * while Explanations on hover is on, and the entry's sentence fills in only where the action has no
 * description. The host's picture box and the registry are mocked (they are `EC-1`'s and the
 * entries' own), so the card's wiring is what is read.
 */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { markup, textOf } from '../../../test-support/markup'
import type { ExplainEntry } from '../../../ui/explain/types'
import { RibbonTooltipCard } from './ribbon-button'
import { RibbonExplainPicture } from './ribbon-picture'

const state = vi.hoisted(() => ({ explainOn: true }))

const ENTRY: ExplainEntry = {
  sentence: 'Entry sentence.',
  picture: { kind: 'still', key: 'ribbon/explained' },
}

vi.mock('../../preferences/hooks', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../preferences/hooks')>()),
  usePreference: () => state.explainOn,
}))

vi.mock('../../../ui/explain/entries', () => ({
  explainEntry: (id: string | undefined) => (id === 'action:explained' ? ENTRY : undefined),
}))
vi.mock('../../../ui/explain/explain-host', () => ({
  useExplainAnimate: () => true,
  ExplainPictureBox: ({ picture }: { picture: { key?: string } }) =>
    createElement('span', { 'data-test-picture': picture.key }),
}))

beforeAll(async () => {
  await RibbonExplainPicture.load()
})

beforeEach(() => {
  state.explainOn = true
})

const card = (id: string, description?: string) =>
  markup(
    renderToStaticMarkup(
      createElement(RibbonTooltipCard, {
        item: { id, label: 'Tool', shortcut: 'TL', disabled: false },
        ...(description !== undefined ? { description } : {}),
      }),
    ),
  )

const picture = (page: ReturnType<typeof card>) =>
  page.all({ attrs: { 'data-ribbon-card-picture': true } })

describe('RibbonTooltipCard explanations (EC13)', () => {
  it('draws the entry picture and keeps the action description over the entry sentence', () => {
    const page = card('explained', 'Action help.')
    expect(picture(page)).toHaveLength(1)
    expect(page.all({ attrs: { 'data-test-picture': 'ribbon/explained' } })).toHaveLength(1)
    const text = textOf(page.root)
    expect(text).toContain('Action help.')
    expect(text).not.toContain(ENTRY.sentence)
  })

  it('uses the entry sentence when the action has no description', () => {
    expect(textOf(card('explained').root)).toContain(ENTRY.sentence)
  })

  it('draws neither picture nor sentence with the preference off', () => {
    state.explainOn = false
    const page = card('explained')
    expect(picture(page)).toHaveLength(0)
    expect(textOf(page.root)).not.toContain(ENTRY.sentence)
  })

  it('leaves an action without an entry as the plain card', () => {
    const page = card('plain', 'Action help.')
    expect(picture(page)).toHaveLength(0)
    expect(textOf(page.root)).toContain('Action help.')
  })
})
