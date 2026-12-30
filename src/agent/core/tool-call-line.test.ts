import { describe, expect, it } from 'vitest'
import {
  callToolResultFacts,
  formatToolCallLine,
  refusalClass,
  TOOL_CALL_PREFIX,
  toolCallLine,
  toolCallTarget,
} from './tool-call-line'

describe('agent-tool-call line (AS-0)', () => {
  it('names the tool a gateway call ran and reads only its dryRun flag', () => {
    expect(toolCallTarget('list_markups', { pageId: 'p1' })).toEqual({
      tool: 'list_markups',
      viaGateway: false,
      dryRun: false,
    })
    expect(
      toolCallTarget('call_document_tool', {
        tool: 'delete_markups',
        input: { ids: ['a'], dryRun: true },
      }),
    ).toEqual({ tool: 'delete_markups', viaGateway: true, dryRun: true })
    expect(toolCallTarget('apply_batch', { dryRun: true }).dryRun).toBe(true)
    expect(toolCallTarget('call_document_tool', {}).tool).toBe('call_document_tool')
  })

  it('classes timeouts apart from refusals', () => {
    expect(refusalClass('Auxx Builder did not answer within 60 seconds.')).toBe('timeout')
    expect(
      refusalClass(
        'Auxx Builder was busy with other agent calls for 300 seconds, so this call did not start.',
      ),
    ).toBe('timeout')
    expect(refusalClass('Invalid input for echo: text: expected string')).toBe('refused')
  })

  it('measures an MCP answer without keeping it', () => {
    expect(
      callToolResultFacts({
        content: [
          { type: 'image', data: 'AAAA', mimeType: 'image/png' },
          { type: 'text', text: '{"a":1}' },
        ],
      }),
    ).toEqual({ ok: true, chars: 7, pictures: 1 })
    expect(
      callToolResultFacts({
        isError: true,
        content: [{ type: 'text', text: 'No document is open.' }],
      }),
    ).toEqual({ ok: false, error: 'refused', chars: 20, pictures: 0 })
  })

  it('is one prefixed JSON line with the version, rounded times and estimated tokens', () => {
    const line = toolCallLine({
      surface: 'mcp',
      tool: 'get_page_geometry',
      viaGateway: true,
      ok: true,
      durationMs: 12.6,
      queueWaitMs: null,
      chars: 401,
      dryRun: false,
      documentKind: 'pdf',
      session: 's1',
      at: 1000,
    })
    expect(line).toEqual({
      v: 1,
      surface: 'mcp',
      tool: 'get_page_geometry',
      viaGateway: true,
      ok: true,
      durationMs: 13,
      queueWaitMs: null,
      chars: 401,
      tokens: 101,
      dryRun: false,
      documentKind: 'pdf',
      session: 's1',
      at: 1000,
    })
    expect(formatToolCallLine(line)).toBe(`${TOOL_CALL_PREFIX} ${JSON.stringify(line)}`)
  })
})
