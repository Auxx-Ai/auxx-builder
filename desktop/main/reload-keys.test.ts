import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isReloadKey, type KeyInput } from './reload-keys.ts'

const key = (part: Partial<KeyInput>): KeyInput => ({
  type: 'keyDown',
  key: 'r',
  control: false,
  meta: false,
  alt: false,
  shift: false,
  ...part,
})

test('Ctrl+R and F5 reload on Windows and Linux', () => {
  for (const platform of ['win32', 'linux'] as const) {
    assert.equal(isReloadKey(platform, key({ control: true })), true)
    assert.equal(isReloadKey(platform, key({ control: true, key: 'R' })), true)
    assert.equal(isReloadKey(platform, key({ key: 'F5' })), true)
  }
})

test('other keys, key ups and modified keys do not reload', () => {
  assert.equal(isReloadKey('win32', key({})), false)
  assert.equal(isReloadKey('win32', key({ control: true, type: 'keyUp' })), false)
  assert.equal(isReloadKey('win32', key({ control: true, shift: true })), false)
  assert.equal(isReloadKey('win32', key({ control: true, alt: true })), false)
  assert.equal(isReloadKey('win32', key({ key: 'F5', control: true })), false)
})

test('macOS leaves the keys to the View menu', () => {
  assert.equal(isReloadKey('darwin', key({ control: true })), false)
  assert.equal(isReloadKey('darwin', key({ meta: true })), false)
  assert.equal(isReloadKey('darwin', key({ key: 'F5' })), false)
})
