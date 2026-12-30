import assert from 'node:assert/strict'
import { test } from 'node:test'
import { appOrigins, decideNavigation } from './navigation.ts'

test('the app stays on its own pages', () => {
  assert.equal(decideNavigation('app://bundle/design/abc'), 'allow')
  assert.equal(decideNavigation('app://bundle/'), 'allow')
})

test('other hosts of the app scheme and local files are refused', () => {
  assert.equal(decideNavigation('app://evil/'), 'deny')
  assert.equal(decideNavigation('file:///etc/passwd'), 'deny')
  assert.equal(decideNavigation('javascript:alert(1)'), 'deny')
  assert.equal(decideNavigation('not a url'), 'deny')
})

test('allowed https links open in the system browser', () => {
  assert.equal(decideNavigation('https://auxx-lift.com/products/x'), 'open-external')
  assert.equal(decideNavigation('https://www.auxx-lift.com/'), 'open-external')
  assert.equal(decideNavigation('https://builder.auxx.ai/'), 'open-external')
  assert.equal(decideNavigation('https://checkout.stripe.com/c/pay/cs_test_1'), 'open-external')
  assert.equal(decideNavigation('https://billing.stripe.com/p/session/x'), 'open-external')
})

test('other external links are refused', () => {
  assert.equal(decideNavigation('http://auxx-lift.com/'), 'deny')
  assert.equal(decideNavigation('https://auxx-lift.com.evil.example/'), 'deny')
  assert.equal(decideNavigation('https://user@auxx-lift.com/'), 'deny')
  assert.equal(decideNavigation('https://auxx-lift.com:8443/'), 'deny')
  assert.equal(decideNavigation('https://example.com/'), 'deny')
  assert.equal(decideNavigation('mailto:someone@auxx-lift.com'), 'deny')
})

test('the dev server is an app origin only in development', () => {
  assert.deepEqual(appOrigins(undefined), ['app://bundle'])
  const dev = appOrigins('http://localhost:3920/desktop.html')
  assert.deepEqual(dev, ['app://bundle', 'http://localhost:3920'])
  assert.equal(decideNavigation('http://localhost:3920/pdf/x', dev), 'allow')
  assert.equal(decideNavigation('http://localhost:3920/pdf/x'), 'deny')
  assert.equal(decideNavigation('http://localhost:3921/', dev), 'deny')
})
