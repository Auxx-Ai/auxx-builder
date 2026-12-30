import { describe, expect, it } from 'vitest'
import {
  CONCRETE_STARTER,
  createGuideDocument,
  editCompanyGuideEntry,
  guideDocumentErrors,
  guideForTakeoff,
  mergedEntry,
} from '.'

const starterOnly = () => {
  const merged = guideForTakeoff({ discipline: CONCRETE_STARTER.discipline })
  if (!merged) throw new Error('No concrete starter.')
  return merged
}

describe('editCompanyGuideEntry', () => {
  it('makes a company guide over the starter when the discipline has none, the change an override', () => {
    const merged = starterOnly()
    const id = merged.entries[0].entry.id
    const { document, base } = editCompanyGuideEntry(merged, undefined, id, { body: 'Ours.' })
    expect(base).toBeNull()
    expect(guideDocumentErrors(document)).toEqual([])
    expect(document.starter).toEqual(merged.starter)
    expect(document.added).toEqual([])
    expect(document.overrides).toEqual([expect.objectContaining({ id, fields: { body: 'Ours.' } })])
    const after = guideForTakeoff({ discipline: merged.discipline, company: document })
    expect(after && mergedEntry(after, id)?.entry.body).toBe('Ours.')
  })

  it('revises an existing company guide on the revision it read', () => {
    const company = createGuideDocument({
      name: 'Concrete',
      discipline: CONCRETE_STARTER.discipline,
      starter: { id: CONCRETE_STARTER.id, version: CONCRETE_STARTER.version },
    })
    const merged = guideForTakeoff({ discipline: company.discipline, company })
    if (!merged) throw new Error('No merged guide.')
    const id = merged.entries[0].entry.id
    const { document, base } = editCompanyGuideEntry(merged, company, id, { title: 'Renamed' })
    expect(base).toBe(company.revisionId)
    expect(document.documentId).toBe(company.documentId)
    expect(document.parentRevisionId).toBe(company.revisionId)
    expect(document.version).toBe(company.version + 1)
    expect(document.overrides[0].fields).toEqual({ title: 'Renamed' })
  })

  it('refuses an entry neither the company guide nor its starter has', () => {
    expect(() => editCompanyGuideEntry(starterOnly(), undefined, 'NOPE-1', { body: 'x' })).toThrow()
  })
})
