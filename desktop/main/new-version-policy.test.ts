import assert from 'node:assert/strict'
import { test } from 'node:test'
import { enabledIn, findNewVersion, newerVersion } from './new-version-policy.ts'

test('only a newer, finished version is offered', () => {
  for (const [tag, current, expected] of [
    ['v0.2.0', '0.1.74', '0.2.0'],
    ['v0.1.100', '0.1.99', '0.1.100'],
    ['1.0.0', '0.9.9', '1.0.0'],
    ['v0.1.74', '0.1.74', null],
    ['v0.1.9', '0.2.0', null],
    ['v0.3.0-beta.1', '0.1.0', null],
    ['v0.2.0" onclick="x', '0.1.0', null],
    [undefined, '0.1.0', null],
  ] as const)
    assert.equal(newerVersion(tag, current), expected, `${tag} over ${current}`)
})

test('the request says nothing of the person or their version; no release yet is no news', async () => {
  const sent: { url: string; init?: RequestInit }[] = []
  const answer = (status: number, body: unknown) =>
    (async (url: string | URL | Request, init?: RequestInit) => {
      sent.push({ url: String(url), init })
      return new Response(JSON.stringify(body), { status })
    }) as typeof fetch
  assert.equal(await findNewVersion('0.1.74', answer(200, { tag_name: 'v0.2.0' })), '0.2.0')
  assert.equal(await findNewVersion('0.1.74', answer(404, {})), null)
  await assert.rejects(findNewVersion('0.1.74', answer(500, {})))
  for (const { url, init } of sent)
    assert.doesNotMatch(url + JSON.stringify(init?.headers), /0\.1\.74|\?/)
})

test('it looks unless it was turned off', () => {
  assert.equal(enabledIn(null), true)
  assert.equal(enabledIn('{"enabled":false}'), false)
  assert.equal(enabledIn('{"enabled":true}'), true)
  assert.equal(enabledIn('not json'), true)
})
