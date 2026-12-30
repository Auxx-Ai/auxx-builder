import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { DesktopFileLink } from '../../src/platform/desktop/bridge-types.ts'
import { recoveryCandidates, recoveryMessage, unwrittenFiles } from './recovery.ts'

const link = (path: string, fileRevisionId: string | null): DesktopFileLink => ({
  path,
  kind: 'auxx',
  stamp: { size: 1, mtimeMs: 1 },
  fileRevisionId,
  writtenAt: null,
})

test('a working copy newer than its file is offered for recovery; others are not', () => {
  const candidates = recoveryCandidates(
    {
      changed: { kind: 'design', name: 'Smith garage', revisionId: 'r2', trashed: false },
      clean: { kind: 'design', name: 'Clean', revisionId: 'r1', trashed: false },
      untitled: { kind: 'design', name: 'New', revisionId: 'r9', trashed: false },
      trashed: { kind: 'pdf', name: 'Old', revisionId: 'r3', trashed: true },
      pdf: { kind: 'pdf', name: 'Plans', revisionId: 'p2', trashed: false },
      unknown: { kind: 'design', name: 'Unknown', revisionId: 'r1', trashed: false },
    },
    {
      changed: link('/f/Smith garage.auxx', 'r1'),
      clean: link('/f/Clean.auxx', 'r1'),
      trashed: link('/f/Old.auxx', 'r1'),
      pdf: link('/f/Plans.auxx', 'p1'),
      unknown: link('/f/Unknown.auxx', null),
      orphan: link('/f/Orphan.auxx', 'x'),
    },
  )
  assert.deepEqual(candidates, [
    { documentId: 'pdf', kind: 'pdf', name: 'Plans', path: '/f/Plans.auxx' },
    { documentId: 'changed', kind: 'design', name: 'Smith garage', path: '/f/Smith garage.auxx' },
  ])
})

test('the question names the document and its file', () => {
  const text = recoveryMessage({
    documentId: 'a',
    kind: 'design',
    name: 'Smith',
    path: '/x/Smith.auxx',
  })
  assert.match(text.message, /Smith/)
  assert.match(text.detail, /\/x\/Smith\.auxx/)
})

test('unwritten files: a newer working copy, a write due, a project with changed sheets (DW6)', () => {
  const documents = {
    changed: { kind: 'design' as const, name: 'A', revisionId: 'r2', trashed: false },
    clean: { kind: 'design' as const, name: 'B', revisionId: 'r1', trashed: false },
    due: { kind: 'pdf' as const, name: 'C', revisionId: 'r1', trashed: false },
    project: { kind: 'project' as const, name: 'P', revisionId: 'r1', trashed: false },
    trashed: { kind: 'pdf' as const, name: 'D', revisionId: 'r5', trashed: true },
    loose: { kind: 'design' as const, name: 'E', revisionId: 'r5', trashed: false },
  }
  const links = {
    changed: link('/a.auxx', 'r1'),
    clean: link('/b.auxx', 'r1'),
    due: link('/c.pdf', null),
    project: link('/p.auxx', 'r1'),
    trashed: link('/d.pdf', 'r1'),
  }
  assert.deepEqual(unwrittenFiles(documents, links), ['/a.auxx', '/c.pdf'])
  assert.deepEqual(unwrittenFiles(documents, links, ['project', 'loose']), [
    '/a.auxx',
    '/c.pdf',
    '/p.auxx',
  ])
})
