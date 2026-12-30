/**
 * The one owner rule of every agent write and the Checklist section: named, own view, home, the
 * only project, none, several; never UI state.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { chooseOwner, documentOwner, projectWrite } from './document-owner-rule'
import { forgetDocumentSets, setCurrentSet } from './document-set-rule'
import { forgetProjectSets, rememberProjectSet } from './project-set'

const home = { id: 'p-home', name: 'Tower' }
const ref = (id: string, name: string) => ({ id, name, reference: true as const })

afterEach(() => {
  forgetDocumentSets()
  forgetProjectSets()
})

describe('chooseOwner', () => {
  it('takes the project named, then the own view, then the home, then the only one', () => {
    const projects = [ref('p-a', 'Annex'), home]
    expect(chooseOwner(projects, { setId: 'p-a', own: 'p-own' })).toMatchObject({
      kind: 'project',
      id: 'p-a',
      reason: 'named',
    })
    expect(chooseOwner(projects, { own: 'p-own' })).toMatchObject({ id: 'p-own', reason: 'own' })
    expect(chooseOwner(projects)).toMatchObject({ id: 'p-home', project: home, reason: 'home' })
    expect(chooseOwner([ref('p-a', 'Annex')])).toMatchObject({ id: 'p-a', reason: 'only' })
    expect(chooseOwner([])).toEqual({ kind: 'none' })
  })

  it('answers several for two homes, or two references and no home', () => {
    expect(chooseOwner([home, { id: 'p-b', name: 'B' }])).toMatchObject({ kind: 'several' })
    const refs = [ref('p-a', 'Annex'), ref('p-b', 'B')]
    expect(chooseOwner(refs)).toEqual({ kind: 'several', projects: refs })
  })
})

describe('documentOwner', () => {
  const library = (projects: { id: string; name: string; reference?: true }[]) => ({
    projectsContaining: async () => projects,
  })

  it('never reads the tab’s current project or the opened-from memory', async () => {
    const refs = [ref('p-a', 'Annex'), ref('p-b', 'Bay')]
    setCurrentSet('p-a')
    rememberProjectSet('doc', 'p-b')
    const owner = await documentOwner(library(refs), 'doc', { what: 'The open PDF' })
    expect(owner).toEqual({
      refusal:
        'The open PDF is in 2 projects: “Annex” (p-a), “Bay” (p-b). Name the project with setId.',
      projects: refs,
    })
  })

  it('answers the home, none, and the library’s failure as a refusal', async () => {
    expect(await documentOwner(library([ref('p-a', 'Annex'), home]), 'doc')).toEqual({
      setId: 'p-home',
      reason: 'home',
    })
    expect(await documentOwner(library([]), 'doc')).toEqual({ setId: null })
    const failing = {
      projectsContaining: async () => {
        throw new Error('offline')
      },
    }
    expect(await documentOwner(failing, 'doc', { what: 'The open PDF' })).toEqual({
      refusal:
        'The projects holding the open PDF cannot be read (offline). Name the project with setId.',
    })
    // Named or own: the library is not asked.
    expect(await documentOwner(failing, 'doc', { own: 'p-own' })).toEqual({
      setId: 'p-own',
      reason: 'own',
    })
  })

  it('echoes a project write as where set', () => {
    expect(projectWrite('p-home')).toEqual({ where: 'set', setId: 'p-home' })
  })
})
