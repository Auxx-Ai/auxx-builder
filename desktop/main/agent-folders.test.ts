import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  AGENT_FOLDERS_SETTING,
  AgentFolderGrants,
  isInsideFolder,
  listGrantedImages,
  readGrantedImage,
} from './agent-folders.ts'

/*
 * Images are read only inside the folders the user granted, after every link is followed; a path
 * outside them is refused naming the setting.
 */

async function sandbox() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'auxx-agent-folders-')))
  const photos = join(root, 'Arrowhead')
  const secrets = join(root, 'secrets')
  await mkdir(photos)
  await mkdir(secrets)
  await writeFile(join(photos, 'IMG_0412.HEIC'), new Uint8Array([1, 2, 3]))
  await writeFile(join(photos, 'IMG_0413.jpg'), new Uint8Array([4]))
  await writeFile(join(photos, 'notes.txt'), 'not an image')
  await writeFile(join(secrets, 'id.jpg'), new Uint8Array([9]))
  return { root, photos, secrets, done: () => rm(root, { recursive: true, force: true }) }
}

test('reads an image inside a granted folder, by its real path', async () => {
  const { photos, done } = await sandbox()
  try {
    const read = await readGrantedImage(join(photos, 'IMG_0412.HEIC'), [photos])
    assert.equal(read.fileName, 'IMG_0412.HEIC')
    assert.deepEqual([...read.bytes], [1, 2, 3])
  } finally {
    await done()
  }
})

test('refuses a path outside every grant and names the setting (PIA02)', async () => {
  const { photos, secrets, done } = await sandbox()
  try {
    await assert.rejects(readGrantedImage(join(secrets, 'id.jpg'), [photos]), (error: Error) =>
      error.message.includes(AGENT_FOLDERS_SETTING),
    )
    // A missing file outside reads as outside, so a refusal tells nothing of what exists there.
    await assert.rejects(readGrantedImage(join(secrets, 'none.jpg'), [photos]), (error: Error) =>
      error.message.includes(AGENT_FOLDERS_SETTING),
    )
    await assert.rejects(readGrantedImage(join(photos, 'none.jpg'), [photos]), /There is no file/)
    await assert.rejects(readGrantedImage(join(photos, '..', 'secrets', 'id.jpg'), [photos]))
    await assert.rejects(readGrantedImage('Arrowhead/IMG_0412.HEIC', [photos]), /absolute/)
    await assert.rejects(readGrantedImage(join(photos, 'IMG_0412.HEIC'), []))
  } finally {
    await done()
  }
})

test('follows links before checking: a link out of a grant is refused, a grant replaced by a link does not widen', async () => {
  const { root, photos, secrets, done } = await sandbox()
  try {
    await symlink(join(secrets, 'id.jpg'), join(photos, 'link.jpg'))
    await assert.rejects(readGrantedImage(join(photos, 'link.jpg'), [photos]), (error: Error) =>
      error.message.includes(AGENT_FOLDERS_SETTING),
    )
    const listed = await listGrantedImages(photos, [photos])
    assert.deepEqual(
      listed.map((file) => file.fileName),
      ['IMG_0412.HEIC', 'IMG_0413.jpg'],
    )
    // The grant `granted` later becomes a link to the secrets folder: it resolves there now.
    const granted = join(root, 'granted')
    await symlink(secrets, granted)
    await readGrantedImage(join(granted, 'id.jpg'), [granted])
    await assert.rejects(readGrantedImage(join(granted, 'id.jpg'), [photos]))
  } finally {
    await done()
  }
})

test('refuses files that are not images and files over the limit', async () => {
  const { photos, done } = await sandbox()
  try {
    await assert.rejects(readGrantedImage(join(photos, 'notes.txt'), [photos]), /not an image/)
    await assert.rejects(readGrantedImage(join(photos, 'IMG_0412.HEIC'), [photos], 2), /larger/)
  } finally {
    await done()
  }
})

test('keeps grants as real paths, added and removed', async () => {
  const { root, photos, done } = await sandbox()
  try {
    const grants = new AgentFolderGrants(join(root, 'agent-folders.json'))
    assert.deepEqual(await grants.list(), [])
    await symlink(photos, join(root, 'via-link'))
    assert.deepEqual(await grants.add(join(root, 'via-link')), [photos])
    assert.deepEqual(await new AgentFolderGrants(join(root, 'agent-folders.json')).list(), [photos])
    assert.deepEqual(await grants.remove(photos), [])
    assert.equal(isInsideFolder('/a/b/c', '/a/b'), true)
    assert.equal(isInsideFolder('/a/bc', '/a/b'), false)
    assert.equal(isInsideFolder('/a', '/a/b'), false)
  } finally {
    await done()
  }
})
