import assert from 'node:assert/strict'
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  type AgentImportQuestion,
  agentImportAnswer,
  agentImportQuestion,
  readAgentImport,
} from './agent-import.ts'

async function folder() {
  const dir = await mkdtemp(join(tmpdir(), 'auxx-agent-import-'))
  return { dir, done: () => rm(dir, { recursive: true, force: true }) }
}

test('the question defaults to Cancel, and Escape cancels', () => {
  const question = agentImportQuestion('/f/S-101.pdf')
  assert.deepEqual(question.buttons, ['Import', 'Cancel'])
  assert.equal(question.defaultId, 1)
  assert.equal(question.cancelId, 1)
  assert.match(question.message, /“S-101\.pdf”/)
})

test('a relative path, a missing file and another kind of file are refused', async () => {
  const { dir, done } = await folder()
  try {
    await writeFile(join(dir, 'notes.txt'), 'x')
    // A Revit project opens through the Revit route, not the agent's import (RVED9).
    await writeFile(join(dir, 'Tower.rvt'), 'x')
    const ask = async () => true
    await assert.rejects(readAgentImport('S-101.pdf', { ask }), /not an absolute path/)
    await assert.rejects(readAgentImport(join(dir, 'none.pdf'), { ask }), /There is no file/)
    await assert.rejects(readAgentImport(join(dir, 'notes.txt'), { ask }), /Only \.auxx and \.pdf/)
    await assert.rejects(readAgentImport(join(dir, 'Tower.rvt'), { ask }), /Only \.auxx and \.pdf/)
  } finally {
    await done()
  }
})

test('the user is asked about the real file, which is the one read', async () => {
  const { dir, done } = await folder()
  try {
    await writeFile(join(dir, 'Real Set.pdf'), '%PDF-1.7 real')
    await symlink(join(dir, 'Real Set.pdf'), join(dir, 'link.pdf'))
    const asked: AgentImportQuestion[] = []
    const read = await readAgentImport(join(dir, 'link.pdf'), {
      ask: async (question) => {
        asked.push(question)
        return true
      },
    })
    assert.equal(asked.length, 1)
    assert.match(asked[0].message, /“Real Set\.pdf”/)
    assert.equal(read?.fileName, 'Real Set.pdf')
    assert.equal(new TextDecoder().decode(read?.bytes), '%PDF-1.7 real')
    // Refused: nothing is read.
    assert.equal(await readAgentImport(join(dir, 'link.pdf'), { ask: async () => false }), null)
  } finally {
    await done()
  }
})

test('a file over the limit is refused before the question', async () => {
  const { dir, done } = await folder()
  try {
    await writeFile(join(dir, 'big.pdf'), new Uint8Array(3 * 1024 * 1024))
    let asked = false
    await assert.rejects(
      readAgentImport(join(dir, 'big.pdf'), {
        ask: async () => (asked = true),
        maxBytes: 2 * 1024 * 1024,
      }),
      /“big\.pdf” is 3 MB; files larger than 2 MB are not imported/,
    )
    assert.equal(asked, false)
  } finally {
    await done()
  }
})

test('the auto-answer switch works in unpackaged builds only', () => {
  const env = { AUXX_DESKTOP_AGENT_IMPORT: 'import' }
  assert.equal(agentImportAnswer(false, env), 'import')
  assert.equal(agentImportAnswer(true, env), undefined)
  assert.equal(agentImportAnswer(false, { AUXX_DESKTOP_AGENT_IMPORT: 'yes' }), undefined)
})
