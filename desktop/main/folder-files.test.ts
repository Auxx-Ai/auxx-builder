import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test } from 'node:test'
import { folderFilePath, isPlainFileName } from './folder-files.ts'

test('plain file names are written into the chosen folder', () => {
  assert.equal(isPlainFileName('A-101 Plans.pdf'), true)
  assert.equal(isPlainFileName('Tower (2).pdf'), true)
  assert.equal(folderFilePath('/Users/a/Export', 'B.pdf'), join('/Users/a/Export', 'B.pdf'))
})

test('a name that could leave the folder or that Windows refuses is not written', () => {
  for (const name of [
    '',
    '.',
    '..',
    '../B.pdf',
    'sub/B.pdf',
    'sub\\B.pdf',
    'C:B.pdf',
    'B.pdf.',
    'a\u0000b',
  ])
    assert.equal(isPlainFileName(name), false, JSON.stringify(name))
  assert.throws(() => folderFilePath('/x', '../escape.pdf'), /not a file name/)
})
