import { describe, expect, it } from 'vitest'
import { addCompany, addPerson, createDirectoryDocument } from '../directory'
import { carryProjectPicks } from './project-contacts'
import { createProjectDocument } from './project-document'

const directoryWith = (name: string, person?: string) => {
  const { directory, company } = addCompany(createDirectoryDocument(), { name })
  if (!person) return { directory, companyId: company.id, personId: '' }
  const added = addPerson(directory, company.id, { name: person })
  return { directory: added.directory, companyId: company.id, personId: added.person!.id }
}

const projectPicking = (companyId: string, personIds?: string[]) => ({
  ...createProjectDocument({ name: 'Job' }),
  contacts: [{ id: 'pick', companyId, role: 'client' as const, ...(personIds && { personIds }) }],
})

describe('carryProjectPicks (PW21)', () => {
  it('adds a company the target lacks and keeps the pick on its id', () => {
    const from = directoryWith('Acme', 'Dana')
    const into = createDirectoryDocument()
    const project = projectPicking(from.companyId, [from.personId])
    const carried = carryProjectPicks(project, into, [from.directory])
    expect(carried.directory.companies.map((company) => company.name)).toEqual(['Acme'])
    expect(carried.project).toBe(project)
  })

  it('finds a company by name and rewrites the pick to the ids it lands on', () => {
    const from = directoryWith('Acme', 'Dana')
    const target = directoryWith(' acme ', 'dana')
    const project = projectPicking(from.companyId, [from.personId])
    const carried = carryProjectPicks(project, target.directory, [from.directory])
    expect(carried.directory).toBe(target.directory)
    expect(carried.project.contacts).toEqual([
      { id: 'pick', role: 'client', companyId: target.companyId, personIds: [target.personId] },
    ])
    expect(carried.project.revisionId).not.toBe(project.revisionId)
  })

  it('changes nothing for a company already there, and leaves a pick found nowhere', () => {
    const same = directoryWith('Acme')
    const project = projectPicking(same.companyId)
    expect(carryProjectPicks(project, same.directory, [same.directory])).toEqual({
      project,
      directory: same.directory,
    })
    const unknown = projectPicking('nobody')
    expect(carryProjectPicks(unknown, same.directory, [same.directory]).project).toBe(unknown)
  })

  it('looks in the directories in order', () => {
    const first = directoryWith('First')
    const second = structuredClone(first.directory)
    second.companies[0]!.name = 'Second'
    const carried = carryProjectPicks(projectPicking(first.companyId), createDirectoryDocument(), [
      first.directory,
      second,
    ])
    expect(carried.directory.companies.map((company) => company.name)).toEqual(['First'])
  })
})
