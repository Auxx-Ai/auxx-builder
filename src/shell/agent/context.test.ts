import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { applyMention, mentionQuery } from './agent-mention-picker'
import {
  type AgentAppContext,
  agentDocumentAddress,
  agentMentions,
  agentPictureAttachments,
  agentSelectionChip,
  ambientChips,
  buildAgentAmbientContext,
  hideAmbientChip,
  mentionChip,
  pictureRefusal,
  registerAgentAppContext,
  resetAgentContext,
  setAgentLocalDocumentAddress,
  setAgentProjectContext,
  takeAgentViewPicture,
} from './context'
import { agentAmbientContext, agentAmbientContextSchema } from './context-wire'
import { createFakeAgentHost } from './fake-host'
import { installAgentHost } from './host'
import {
  agentCanShow,
  agentPanelState,
  requestAgentShow,
  resetAgentPanel,
  setAgentWorkspace,
} from './store'

const pdf = (change: Partial<AgentAppContext> = {}): AgentAppContext => ({
  app: 'pdf',
  documentId: 'pdf-1',
  page: { id: 'page-3', label: 'S-201 p.3' },
  selection: [
    { id: 'm1', kind: 'area', line: 'Slab · SOG 150 · 42.5 m² · S-201 p.3' },
    { id: 'm2', kind: 'area', line: 'Slab · SOG 150 · 12 m² · S-201 p.3' },
  ],
  noun: { one: 'markup', many: 'markups' },
  takeoffPhase: 'Takeoff',
  ...change,
})

const offs: (() => void)[] = []
beforeEach(() => {
  resetAgentPanel()
  resetAgentContext()
  setAgentWorkspace({
    projectId: 'project-1',
    projectName: 'Garage',
    document: { id: 'pdf-1', kind: 'pdf', name: 'Structural' },
  })
})
afterEach(() => {
  for (const off of offs.splice(0)) off()
})

describe('Agent context (IA10, IA-5)', () => {
  it('builds the ambient context of the focused app, valid on the wire', () => {
    offs.push(registerAgentAppContext(pdf()))
    setAgentProjectContext(
      [{ id: 'pdf-1', kind: 'pdf', name: 'Structural', cloudId: 'cloud-pdf-1' }],
      ['Ada', 'Grace'],
    )
    const context = buildAgentAmbientContext()
    expect(context).toEqual({
      app: 'pdf',
      document: { id: 'cloud-pdf-1', name: 'Structural', kind: 'pdf' },
      page: 'S-201 p.3',
      selection: {
        items: [
          { id: 'm1', kind: 'area', line: 'Slab · SOG 150 · 42.5 m² · S-201 p.3' },
          { id: 'm2', kind: 'area', line: 'Slab · SOG 150 · 12 m² · S-201 p.3' },
        ],
        total: 2,
      },
      project: { id: 'project-1', name: 'Garage', members: ['Ada', 'Grace'] },
      takeoffPhase: 'Takeoff',
    })
    expect(agentAmbientContextSchema.safeParse(context).success).toBe(true)
    // Installed as the transport's source.
    offs.push(setAgentLocalDocumentAddress((id) => `local:device-1:${id}`))
    expect(agentDocumentAddress('pdf-2')).toBe('local:device-1:pdf-2')
  })

  it('cuts long lines and large selections to the wire’s limits', () => {
    const selection = Array.from({ length: 80 }, (_, index) => ({
      id: `m${index}`,
      kind: 'area',
      line: 'x'.repeat(300),
    }))
    offs.push(registerAgentAppContext(pdf({ selection })))
    const context = buildAgentAmbientContext()
    expect(context.selection?.items).toHaveLength(50)
    expect(context.selection?.total).toBe(80)
    expect(context.selection?.items[0]?.line).toHaveLength(200)
    expect(agentAmbientContextSchema.safeParse(context).success).toBe(true)
    const chip = agentSelectionChip()!
    expect(chip.label).toBe('80 markups')
    expect(JSON.stringify(chip.data).length).toBeLessThanOrEqual(4000)
  })

  it('shows the page and selection as chips; a removed one stays out until it changes', () => {
    offs.push(registerAgentAppContext(pdf()))
    const chips = ambientChips()
    expect(chips.map((chip) => chip.label)).toEqual(['S-201 p.3', '2 markups'])
    hideAmbientChip(chips[1]!.id)
    expect(ambientChips().map((chip) => chip.label)).toEqual(['S-201 p.3'])
    expect(buildAgentAmbientContext().selection).toBeUndefined()
    // Another selection brings it back.
    offs.push(registerAgentAppContext(pdf({ selection: [pdf().selection[0]!] })))
    expect(ambientChips().map((chip) => chip.label)).toEqual(['S-201 p.3', 'Slab'])
    expect(buildAgentAmbientContext().selection?.total).toBe(1)
  })

  it('reads the focused document’s app, not another registered one', () => {
    offs.push(registerAgentAppContext(pdf()))
    offs.push(
      registerAgentAppContext(
        pdf({ app: 'design', documentId: 'design-1', page: undefined, selection: [] }),
      ),
    )
    expect(buildAgentAmbientContext().app).toBe('pdf')
    setAgentWorkspace({ projectId: null, document: { id: 'other', kind: 'estimate', name: 'E' } })
    expect(buildAgentAmbientContext()).toEqual({
      app: 'estimator',
      document: { id: 'other', name: 'E', kind: 'estimate' },
    })
  })

  it('lists the app’s "@" candidates, then the project’s documents', () => {
    offs.push(
      registerAgentAppContext(
        pdf({
          mentions: (query) =>
            [{ kind: 'sheet' as const, id: 'page-3', label: 'S-201 p.3' }].filter((entry) =>
              entry.label.toLowerCase().includes(query.toLowerCase()),
            ),
        }),
      ),
    )
    setAgentProjectContext(
      [
        { id: 'pdf-1', kind: 'pdf', name: 'Structural S-set' },
        { id: 'est-1', kind: 'estimate', name: 'Bid estimate' },
      ],
      [],
    )
    expect(agentMentions('s-').map((entry) => entry.label)).toEqual([
      'S-201 p.3',
      'Structural S-set',
    ])
    expect(agentMentions('bid')).toEqual([
      { kind: 'document', id: 'est-1', label: 'Bid estimate', detail: 'Estimate' },
    ])
    expect(mentionChip({ kind: 'sheet', id: 'page-3', label: 'S-201 p.3' })).toEqual({
      id: 'mention:sheet:page-3',
      kind: 'mention',
      label: 'S-201 p.3',
      data: { kind: 'sheet', id: 'page-3', documentId: 'pdf-1' },
    })
  })

  it('takes the app’s picture as a chip and sends it as an attachment', async () => {
    expect(pictureRefusal()).toBe('No view to take a picture of')
    offs.push(registerAgentAppContext(pdf()))
    expect(pictureRefusal()).toBe('This app has no picture of its view')
    offs.push(
      registerAgentAppContext(
        pdf({
          picture: async () => ({
            blob: new Blob(['png'], { type: 'image/png' }),
            width: 1024,
            height: 768,
          }),
        }),
      ),
    )
    const chip = await takeAgentViewPicture()
    expect(chip.label).toBe('Picture of S-201 p.3')
    expect(agentPanelState().chips).toContainEqual(chip)
    const attachments = agentPictureAttachments([chip])
    expect(attachments).toEqual([
      expect.objectContaining({ id: chip.id, name: 'Picture of S-201 p.3.png', type: 'image/png' }),
    ])
    // Sent once.
    expect(agentPictureAttachments([chip])).toEqual([])
  })

  it('routes Show me to the app showing the document', () => {
    expect(agentCanShow()).toBe(false)
    const shown: string[][] = []
    offs.push(
      registerAgentAppContext(
        pdf({
          show: (target) => {
            shown.push([...target.ids])
            return true
          },
        }),
      ),
    )
    expect(agentCanShow()).toBe(true)
    expect(requestAgentShow({ documentId: 'elsewhere', ids: ['m1'] })).toBe(false)
    expect(requestAgentShow({ documentId: 'local:device-9:pdf-1', ids: ['m1'] })).toBe(true)
    expect(shown).toEqual([['m1']])
    for (const off of offs.splice(0)) off()
    expect(agentCanShow()).toBe(false)
  })

  it('is the source the transport reads once installed', async () => {
    const { installAgentContextSource } = await import('./context')
    offs.push(registerAgentAppContext(pdf()))
    expect(agentAmbientContext()).toEqual({})
    offs.push(installAgentContextSource())
    expect(agentAmbientContext().page).toBe('S-201 p.3')
  })

  it('asks about the selection through the panel', () => {
    const host = createFakeAgentHost()
    offs.push(installAgentHost(host))
    offs.push(registerAgentAppContext(pdf()))
    const chip = agentSelectionChip()!
    expect(chip.data).toMatchObject({ app: 'pdf', total: 2, page: 'S-201 p.3' })
  })
})

describe('a project’s Sheets tab in the agent’s context (SG-15)', () => {
  const sheets = (change: Partial<AgentAppContext> = {}) =>
    pdf({
      documentId: 'sheets.project-1',
      projectId: 'project-1',
      page: {
        id: 'sf-a-p0',
        label: 'S-201',
        ref: { sheetId: 'sheet-1', documentId: 'sf-a', pageId: 'sf-a-p0' },
      },
      holds: (libraryId) => libraryId === 'sf-a' || libraryId === 'sf-old',
      ...change,
    })

  beforeEach(() =>
    setAgentWorkspace({
      projectId: 'project-1',
      projectName: 'Garage',
      document: { id: 'sheets.project-1', kind: 'pdf', name: 'Garage · Sheets' },
    }),
  )

  it('sends the page’s sheet and sheet file, valid on the wire, and on the selection chip', () => {
    offs.push(registerAgentAppContext(sheets()))
    const context = buildAgentAmbientContext()
    expect(context.page).toBe('S-201')
    expect(context.pageRef).toEqual({ sheetId: 'sheet-1', documentId: 'sf-a', pageId: 'sf-a-p0' })
    expect(agentAmbientContextSchema.safeParse(context).success).toBe(true)
    expect(agentSelectionChip()!.data).toMatchObject({
      page: 'S-201',
      pageRef: { sheetId: 'sheet-1', documentId: 'sf-a', pageId: 'sf-a-p0' },
      projectId: 'project-1',
    })
  })

  it('addresses its chips and the shown document by the project (SG-15b)', () => {
    offs.push(setAgentLocalDocumentAddress((id) => `local:device-9:${id}`))
    offs.push(registerAgentAppContext(sheets()))
    const address = 'local:device-9:project-1'
    expect(agentSelectionChip()!.data).toMatchObject({ documentId: address, projectId: address })
    expect(buildAgentAmbientContext().document?.id).toBe(address)
    expect(
      mentionChip({ kind: 'sheet', id: 'sf-a-p0', label: 'S-201', detail: 'Sheet' }).data,
    ).toMatchObject({ id: 'sf-a-p0', documentId: address })
  })

  it('keeps a single PDF’s chips on the PDF', () => {
    offs.push(setAgentLocalDocumentAddress((id) => `local:device-9:${id}`))
    offs.push(registerAgentAppContext(sheets({ projectId: undefined })))
    expect(agentSelectionChip()!.data).toMatchObject({
      documentId: 'local:device-9:sheets.project-1',
    })
  })

  it('routes Show me on a result naming a sheet file or the project to the tab', () => {
    const shown: string[] = []
    offs.push(
      registerAgentAppContext(
        sheets({
          show: (target) => {
            shown.push(target.documentId)
            return true
          },
        }),
      ),
    )
    expect(requestAgentShow({ documentId: 'sf-a', ids: ['m1'] })).toBe(true)
    expect(requestAgentShow({ documentId: 'local:device-9:sf-old', ids: ['m1'] })).toBe(true)
    expect(requestAgentShow({ documentId: 'project-1', ids: ['m1'] })).toBe(true)
    expect(requestAgentShow({ documentId: 'sf-other', ids: ['m1'] })).toBe(false)
    expect(shown).toEqual(['sf-a', 'local:device-9:sf-old', 'project-1'])
  })
})

describe('the "@" picker’s text', () => {
  it('finds the "@" before the caret', () => {
    expect(mentionQuery('take off @S-2', 13)).toEqual({ at: 9, query: 'S-2' })
    expect(mentionQuery('@', 1)).toEqual({ at: 0, query: '' })
    expect(mentionQuery('mail a@b', 8)).toBeNull()
    expect(mentionQuery('@S-201 done', 11)).toBeNull()
  })

  it('writes the picked name in place of what was typed', () => {
    expect(applyMention('see @S-2 now', 4, 8, 'S-201 p.3')).toEqual({
      text: 'see @S-201 p.3  now',
      caret: 15,
    })
  })
})
