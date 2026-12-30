import { describe, expect, it, vi } from 'vitest'
import type { TakeoffTemplate } from './contract/template'
import { addGroup, type TemplateEdit } from './contract/template-edits'
import { createTemplateSession, type TemplateSessionWrite } from './template-session'

const EMPTY: TakeoffTemplate = { groups: [], tables: [], summary: {} }

const names = (template: TakeoffTemplate) => template.groups.map((group) => group.name)

function setup(options: { requests?: boolean; write?: TemplateSessionWrite } = {}) {
  let stored = EMPTY
  const write =
    options.write ??
    vi.fn<TemplateSessionWrite>(async (edit: TemplateEdit) => {
      stored = edit(stored)
      return { status: 'changed' }
    })
  const session = createTemplateSession({
    template: EMPTY,
    requests: !!options.requests,
    write,
    reread: async () => stored,
  })
  return { session, write, stored: () => stored }
}

describe('direct, where the person edits the book', () => {
  it('shows an edit at once and writes it through the book’s route', async () => {
    const { session, write, stored } = setup()
    expect(session.commit(addGroup('a', 'Walls'))).toBeNull()
    expect(names(session.state().template)).toEqual(['Walls'])
    await session.settled()
    expect(write).toHaveBeenCalledTimes(1)
    expect(names(stored())).toEqual(['Walls'])
  })

  it('writes edits in order, one write each', async () => {
    const { session, write, stored } = setup()
    session.commit(addGroup('a', 'Walls'))
    session.commit(addGroup('b', 'Decks'))
    await session.settled()
    expect(write).toHaveBeenCalledTimes(2)
    expect(names(stored())).toEqual(['Walls', 'Decks'])
  })

  it('makes no write for an edit that changes nothing', async () => {
    const { session, write } = setup()
    expect(session.commit((same) => same)).toBeNull()
    await session.settled()
    expect(write).not.toHaveBeenCalled()
  })

  it('gives back an edit’s own refusal, synchronously, as the book’s screen does', () => {
    const { session } = setup()
    const refused = session.commit(() => {
      throw new Error('A name cannot be empty.')
    })
    expect(refused).toBe('A name cannot be empty.')
  })

  it('reads the book again after a refused write, and says why', async () => {
    const heard: string[] = []
    const session = createTemplateSession({
      template: EMPTY,
      requests: false,
      write: async () => ({ refusal: 'The book would not take it.' }),
      reread: async () => EMPTY,
      onRefusal: (text) => heard.push(text),
    })
    session.commit(addGroup('a', 'Walls'))
    expect(names(session.state().template)).toEqual(['Walls'])
    await session.settled()
    expect(names(session.state().template)).toEqual([])
    expect(heard).toEqual(['The book would not take it.'])
  })

  it('undoes and redoes through the same route, a step at a time', async () => {
    const { session, stored } = setup()
    session.commit(addGroup('a', 'Walls'))
    await session.settled()
    session.undo()
    expect(names(session.state().template)).toEqual([])
    await session.settled()
    expect(names(stored())).toEqual([])
    session.redo()
    await session.settled()
    expect(names(stored())).toEqual(['Walls'])
  })

  it('takes a book that moved while it was open, but never over a write on its way', async () => {
    const { session, stored } = setup()
    session.bookMoved(addGroup('x', 'Elsewhere')(EMPTY))
    expect(names(session.state().template)).toEqual(['Elsewhere'])
    session.commit(addGroup('a', 'Walls'))
    session.bookMoved(EMPTY)
    expect(names(session.state().template)).toEqual(['Elsewhere', 'Walls'])
    await session.settled()
    expect(session.state().template).toEqual(stored())
  })
})

describe('as a request, where the book has editors (ED8)', () => {
  it('writes nothing until it is sent, and counts the edits', async () => {
    const { session, write } = setup({ requests: true })
    session.commit(addGroup('a', 'Walls'))
    session.commit(addGroup('b', 'Decks'))
    await session.settled()
    expect(write).not.toHaveBeenCalled()
    expect(session.state()).toMatchObject({ changes: 2 })
    expect(names(session.state().template)).toEqual(['Walls', 'Decks'])
  })

  it('sends one request holding the whole session, and starts clean', async () => {
    const edits: TemplateEdit[] = []
    const write = vi.fn<TemplateSessionWrite>(async (edit) => {
      edits.push(edit)
      return { status: 'requested' }
    })
    const { session } = setup({ requests: true, write })
    session.commit(addGroup('a', 'Walls'))
    session.commit(addGroup('b', 'Decks'))
    expect(await session.send('For 755 Fig')).toEqual({ status: 'requested' })
    expect(write).toHaveBeenCalledTimes(1)
    expect(write.mock.calls[0]?.[1]).toBe('For 755 Fig')
    expect(names(edits[0]!(EMPTY))).toEqual(['Walls', 'Decks'])
    expect(session.state()).toMatchObject({ changes: 0 })
    expect(names(session.state().template)).toEqual([])
  })

  it('keeps the draft when the request is refused', async () => {
    const write = async () => ({ refusal: 'The cloud is away.' })
    const { session } = setup({ requests: true, write })
    session.commit(addGroup('a', 'Walls'))
    expect(await session.send()).toEqual({ refusal: 'The cloud is away.' })
    expect(session.state()).toMatchObject({ changes: 1 })
  })

  it('walks back within the draft, and Discard drops it', async () => {
    const { session } = setup({ requests: true })
    session.commit(addGroup('a', 'Walls'))
    session.commit(addGroup('b', 'Decks'))
    session.undo()
    expect(names(session.state().template)).toEqual(['Walls'])
    session.redo()
    expect(names(session.state().template)).toEqual(['Walls', 'Decks'])
    session.discard()
    expect(session.state()).toMatchObject({ changes: 0 })
    expect(names(session.state().template)).toEqual([])
  })

  it('holds its draft while the book moves underneath', () => {
    const { session } = setup({ requests: true })
    session.commit(addGroup('a', 'Walls'))
    session.bookMoved(addGroup('x', 'Elsewhere')(EMPTY))
    expect(names(session.state().template)).toEqual(['Walls'])
  })
})
