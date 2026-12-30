import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { agentOk, defineAgentTool } from './define'
import { createAgentRegistry } from './registry'
import {
  AGENT_INPUT_FIELD_ALIASES,
  AGENT_TOOL_ALIASES,
  aliasInputFields,
  aliasReleaseRefused,
  currentAgentToolName,
  resolveAgentToolCall,
  retiredToolRefusal,
} from './tool-aliases'

describe('old input field names (OP-5)', () => {
  it("renames the cloud tools' snake_case fields to the camelCase both servers take", () => {
    expect(resolveAgentToolCall('get_project', { set_id: 'p1', discipline: 'S' })).toEqual({
      name: 'get_project',
      input: { setId: 'p1', discipline: 'S' },
    })
    expect(
      resolveAgentToolCall('open_document', {
        document_id: 'd1',
        with_set: false,
      }),
    ).toEqual({
      name: 'open_document',
      input: { documentId: 'd1', withSet: false },
    })
    expect(
      resolveAgentToolCall('create_document', {
        kind: 'design',
        set_id: 'p',
        folder_id: null,
      }),
    ).toEqual({
      name: 'create_document',
      input: { kind: 'design', setId: 'p', folderId: null },
    })
    // The same value under both names is one; different values are refused.
    expect(aliasInputFields('get_project', { set_id: 'p', setId: 'p' })).toEqual({
      input: { setId: 'p' },
    })
    expect(aliasInputFields('get_project', { set_id: 'p', setId: 'q' })).toEqual({
      refusal: '"set_id" is the old name of "setId"; give one of them (the two differ).',
    })
    // Another tool's field of that name is left alone; an old tool name is renamed first.
    expect(aliasInputFields('list_sheets', { set_id: 'p' })).toEqual({
      input: { set_id: 'p' },
    })
    expect(resolveAgentToolCall('get_set', { set_id: 'p' })).toEqual({
      name: 'get_project',
      input: { setId: 'p' },
      alias: 'get_set',
    })
  })

  it('names only camelCase fields as current', () => {
    for (const fields of Object.values(AGENT_INPUT_FIELD_ALIASES))
      for (const [old, current] of Object.entries(fields)) {
        expect(old).toMatch(/_/)
        expect(current).toMatch(/^[a-z]+(?:[A-Z][a-z]+)+$/)
      }
  })

  it('runs a registry tool called with the old field names', async () => {
    const registry = createAgentRegistry()
    registry.registerTools('op5', [
      defineAgentTool({
        name: 'get_project',
        title: 'Get project',
        description: 'Echoes setId.',
        documentKind: 'any',
        requiresDocument: false,
        effect: 'read',
        input: z.strictObject({ setId: z.string().optional() }),
        run: (_host: null, { setId }) => agentOk(setId ?? null),
      }),
    ])
    expect(await registry.run('get_project', { set_id: 'p1' })).toEqual({
      ok: true,
      value: 'p1',
    })
  })
})

describe('old tool names (AT2, AT-5)', () => {
  it('routes the renames to their tools with the input as given', () => {
    expect(resolveAgentToolCall('query_drawing', { kind: 'beam' })).toEqual({
      name: 'query_elements',
      input: { kind: 'beam' },
      alias: 'query_drawing',
    })
    expect(currentAgentToolName('count_symbols')).toBe('place_symbol_counts')
    expect(currentAgentToolName('get_levels')).toBe('project_levels')
    expect(resolveAgentToolCall('list_sheets', { a: 1 })).toEqual({
      name: 'list_sheets',
      input: { a: 1 },
    })
  })

  it('reshapes the merged forms', () => {
    expect(resolveAgentToolCall('get_sheet_index', { discipline: 'S' })).toMatchObject({
      name: 'list_sheets',
      input: { discipline: 'S', withViews: true },
    })
    expect(resolveAgentToolCall('calibrate_page', { ids: [1], ratio: 48 })).toMatchObject({
      name: 'set_page_scales',
      input: { pageIds: [1], ratio: 48 },
    })
    expect(resolveAgentToolCall('calibrate_page', { ids: [1], pageIds: [2] })).toEqual({
      refusal: '"ids" is the old name of "pageIds"; give one of them (the two differ).',
    })
    expect(resolveAgentToolCall('undo_project_edit', { setId: 'p' })).toMatchObject({
      name: 'undo',
      input: { setId: 'p', scope: 'project' },
    })
    // PJ-1's old name of undo_project_edit goes on to undo.
    expect(resolveAgentToolCall('undo_set_edit', {})).toMatchObject({
      name: 'undo',
      input: { scope: 'project' },
      alias: 'undo_set_edit',
    })
    expect(resolveAgentToolCall('undo_board_edit', { redo: true })).toMatchObject({
      name: 'undo',
      input: { redo: true, scope: 'board' },
    })
  })

  it("sends manage_zones' zone actions to edit_zones, and refuses the set and value ones (TF-1)", () => {
    expect(currentAgentToolName('manage_zones', { action: 'reshape_zone' })).toBe('edit_zones')
    expect(resolveAgentToolCall('manage_zones', { action: 'set_zone_values' })).toMatchObject({
      name: 'edit_zones',
      input: { action: 'set_zone_fields' },
    })
    // Category sets and their values are takeoff fields now: no one-to-one input to route.
    for (const action of ['create_set', 'add_value', 'move_to_set', 'nope'])
      expect(resolveAgentToolCall('manage_zones', { action })).toEqual({
        refusal: expect.stringMatching(/^manage_zones is now edit_zones .* manage_takeoff_fields/),
      })
  })

  it('keeps detect_page_labels, its apply mode going to apply_page_labels', () => {
    expect(resolveAgentToolCall('detect_page_labels', { region: 1 })).toEqual({
      name: 'detect_page_labels',
      input: { region: 1 },
    })
    expect(resolveAgentToolCall('detect_page_labels', { region: 1, apply: true })).toMatchObject({
      name: 'apply_page_labels',
      input: { region: 1 },
    })
    expect(resolveAgentToolCall('detect_page_labels', { region: 1, apply: false })).toMatchObject({
      name: 'detect_page_labels',
      input: { region: 1 },
    })
  })

  it('is not refusing AT-5 yet; the refusal names the new form', () => {
    expect(aliasReleaseRefused('AT-5')).toBe(false)
    expect(retiredToolRefusal('calibrate_page', AGENT_TOOL_ALIASES.calibrate_page)).toBe(
      'calibrate_page was renamed in AT-5: call set_page_scales { pageIds, ratio | a, b, realLength, unit }.',
    )
    expect(retiredToolRefusal('get_levels', AGENT_TOOL_ALIASES.get_levels)).toBe(
      'get_levels was renamed in AT-5: call project_levels.',
    )
  })
})

describe('a tool as a scope of another (scopeOf, AT-5)', () => {
  const undo = defineAgentTool({
    name: 'undo',
    title: 'Undo',
    description: 'Undoes the document.',
    documentKind: 'any',
    requiresDocument: false,
    effect: 'edit',
    input: z.strictObject({
      scope: z.enum(['document', 'project']).default('document'),
    }),
    run: async () => agentOk('document'),
  })
  const projectUndo = defineAgentTool({
    name: 'undo_widget_edit',
    title: 'Undo widget edit',
    description: 'Undoes a project.',
    documentKind: 'any',
    requiresDocument: false,
    effect: 'edit',
    scopeOf: { tool: 'undo', scope: 'project' },
    input: z.strictObject({ setId: z.string().optional() }),
    run: async (_host, input) => agentOk(`project ${input.setId ?? '-'}`),
  })

  it('runs for tool { scope }, without scope in its input, and is never listed', async () => {
    const registry = createAgentRegistry()
    registry.registerTools('document', [undo])
    registry.registerTools('project', [projectUndo])
    expect(registry.describe(null).map((tool) => tool.name)).toEqual(['undo'])
    expect(registry.tools().map((tool) => tool.name)).toEqual(['undo'])
    expect(await registry.run('undo', {})).toEqual({
      ok: true,
      value: 'document',
    })
    expect(await registry.run('undo', { scope: 'project', setId: 'p' })).toEqual({
      ok: true,
      value: 'project p',
    })
    // Its own name is not a tool.
    expect(await registry.run('undo_widget_edit', {})).toMatchObject({
      ok: false,
    })
  })

  it('reports the call under the tool it is a scope of', async () => {
    const registry = createAgentRegistry()
    registry.registerTools('document', [undo])
    registry.registerTools('project', [projectUndo])
    const names: string[] = []
    registry.onCall((call) => names.push(`${call.name} ${call.effect}`))
    await registry.run('undo', { scope: 'project' })
    expect(names).toEqual(['undo edit'])
  })
})
