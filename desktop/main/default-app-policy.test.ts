import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  ASK_AGAIN_AFTER_DAYS,
  applyDefaultAppAnswer,
  INITIAL_DEFAULT_APP_STATE,
  parseDefaultAppState,
  parseMacDefaultApp,
  regQueryValue,
  shouldAskDefaultApp,
  windowsSettingsPage,
  windowsSettingsUrl,
} from './default-app-policy.ts'

const DAY = 24 * 60 * 60 * 1000
const now = Date.UTC(2026, 9, 27)
const ask = (part: Partial<Parameters<typeof shouldAskDefaultApp>[0]> = {}) =>
  shouldAskDefaultApp({
    state: INITIAL_DEFAULT_APP_STATE,
    isDefault: false,
    canChange: true,
    askedThisSession: false,
    now,
    ...part,
  })

test('the card asks when the app is not the default and was never answered', () => {
  assert.equal(ask(), true)
})

test('no card when default, unchangeable, already shown this session or never', () => {
  assert.equal(ask({ isDefault: true }), false)
  assert.equal(ask({ canChange: false }), false)
  assert.equal(ask({ askedThisSession: true }), false)
  assert.equal(ask({ state: { never: true, notNowAt: null } }), false)
})

test(`Not now asks again after ${ASK_AGAIN_AFTER_DAYS} days`, () => {
  const state = applyDefaultAppAnswer(INITIAL_DEFAULT_APP_STATE, 'not-now', now)
  assert.equal(ask({ state, now: now + (ASK_AGAIN_AFTER_DAYS - 1) * DAY }), false)
  assert.equal(ask({ state, now: now + ASK_AGAIN_AFTER_DAYS * DAY }), true)
})

test('answers: never stops asking, ask clears both, shown saves nothing', () => {
  const never = applyDefaultAppAnswer(INITIAL_DEFAULT_APP_STATE, 'never', now)
  assert.deepEqual(never, { never: true, notNowAt: null })
  assert.deepEqual(applyDefaultAppAnswer({ never: true, notNowAt: now }, 'ask', now), {
    never: false,
    notNowAt: null,
  })
  assert.equal(applyDefaultAppAnswer(never, 'shown', now), never)
})

test('the saved state reads back and survives a damaged file', () => {
  const state = { never: true, notNowAt: now }
  assert.deepEqual(parseDefaultAppState(JSON.stringify(state)), state)
  assert.deepEqual(parseDefaultAppState(null), INITIAL_DEFAULT_APP_STATE)
  assert.deepEqual(parseDefaultAppState('{oops'), INITIAL_DEFAULT_APP_STATE)
  assert.deepEqual(
    parseDefaultAppState('{"never":"yes","notNowAt":"x"}'),
    INITIAL_DEFAULT_APP_STATE,
  )
})

test('Windows 11 opens the app page, Windows 10 the general one', () => {
  assert.equal(windowsSettingsPage('10.0.22631'), 'app')
  assert.equal(windowsSettingsPage('10.0.19045'), 'general')
  assert.equal(windowsSettingsPage('weird'), 'general')
  assert.equal(
    windowsSettingsUrl('app'),
    'ms-settings:defaultapps?registeredAppUser=Auxx%20Builder',
  )
  assert.equal(windowsSettingsUrl('general'), 'ms-settings:defaultapps')
})

test('reg query values', () => {
  const out = [
    '',
    'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\.pdf\\UserChoice',
    '    ProgId    REG_SZ    AcroExch.Document.DC',
    '    Hash    REG_SZ    abc=',
    '',
  ].join('\r\n')
  assert.equal(regQueryValue(out, 'ProgId'), 'AcroExch.Document.DC')
  assert.equal(regQueryValue(out, 'Missing'), null)
  assert.equal(regQueryValue('', 'ProgId'), null)
  assert.equal(
    regQueryValue('    ApplicationName    REG_SZ    Adobe Acrobat Reader\r\n', 'ApplicationName'),
    'Adobe Acrobat Reader',
  )
})

test('the macOS helper answer', () => {
  assert.deepEqual(
    parseMacDefaultApp('/System/Applications/Preview.app\nPreview\ncom.apple.Preview\n'),
    { path: '/System/Applications/Preview.app', name: 'Preview', bundleId: 'com.apple.Preview' },
  )
  assert.equal(parseMacDefaultApp(''), null)
})
