import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  byteRange,
  CONTENT_SECURITY_POLICY,
  contentSecurityPolicy,
  contentTypeFor,
  resolveAppRequest,
} from './protocol.ts'

const root = join('/', 'opt', 'auxx', 'renderer')

test('the start URL serves the desktop entry', () => {
  assert.deepEqual(resolveAppRequest('app://bundle/', root), {
    kind: 'file',
    path: join(root, 'desktop.html'),
  })
})

test('absolute asset paths resolve under the build folder', () => {
  for (const path of [
    '/models/auxxlift/versions/v9-guide/part-library.glb',
    '/textures/basis/oak.ktx2',
    '/vendor/planegcs/1.3.0/dist/planegcs_dist/planegcs.wasm',
    '/assets/plane-gcs-worker-entry-abc123.js',
    '/assets/pdf.worker-abc123.mjs',
    '/models/ocr/ppocr_v4_det.onnx',
    '/models/ocr/ppocr_v5_keys_en.txt',
    '/vendor/ort/ort-wasm-simd-threaded.wasm',
    '/vendor/ort/ort-wasm-simd-threaded.mjs',
  ]) {
    assert.deepEqual(resolveAppRequest(`app://bundle${path}?v=1#x`, root), {
      kind: 'file',
      path: join(root, ...path.split('/')),
    })
  }
})

test('percent-encoded names are decoded', () => {
  assert.deepEqual(resolveAppRequest('app://bundle/models/a%20b.glb', root), {
    kind: 'file',
    path: join(root, 'models', 'a b.glb'),
  })
})

test('extensionless paths are routes that fall back to the entry', () => {
  assert.deepEqual(resolveAppRequest('app://bundle/design/abc', root), {
    kind: 'route',
    path: join(root, 'design', 'abc'),
    entry: join(root, 'desktop.html'),
  })
})

test('a dot in a route id is no file extension (a project Sheets tab, sheets.<pid>)', () => {
  const pid = 'b92ef6a8-a186-4131-93af-0cee75d3d2f7'
  assert.deepEqual(resolveAppRequest(`app://bundle/project/${pid}/pdf/sheets.${pid}?w=1`, root), {
    kind: 'route',
    path: join(root, 'project', pid, 'pdf', `sheets.${pid}`),
    entry: join(root, 'desktop.html'),
  })
})

test('dot segments the URL parser resolves stay at the build folder root', () => {
  assert.deepEqual(resolveAppRequest('app://bundle/%2e%2e/%2e%2e/secret.txt', root), {
    kind: 'file',
    path: join(root, 'secret.txt'),
  })
})

test('nothing outside the build folder or the app host resolves', () => {
  for (const url of [
    'app://bundle/..%2fsecret.txt',
    'app://bundle/models/..%2f..%2f..%2fsecret.txt',
    'app://bundle/a%5c..%5c..%5csecret.txt',
    'app://bundle/a%00.js',
    'app://bundle/%E0%A4%A',
    'app://other/desktop.html',
    'https://bundle/desktop.html',
    'file:///etc/passwd',
    'not a url',
  ]) {
    assert.deepEqual(resolveAppRequest(url, root), { kind: 'refused' }, url)
  }
})

test('content types cover the WASM, worker, OCR and model files', () => {
  assert.equal(contentTypeFor('/x/manifold.wasm'), 'application/wasm')
  assert.equal(contentTypeFor('/x/pdf.worker.MJS'), 'text/javascript; charset=utf-8')
  assert.equal(contentTypeFor('/x/part-library.glb'), 'model/gltf-binary')
  assert.equal(contentTypeFor('/models/ocr/ppocr_v4_det.onnx'), 'application/octet-stream')
  assert.equal(contentTypeFor('/models/ocr/ppocr_v5_keys_en.txt'), 'text/plain; charset=utf-8')
  assert.equal(contentTypeFor('/vendor/ort/ort-wasm-simd-threaded.wasm'), 'application/wasm')
  assert.equal(
    contentTypeFor('/vendor/ort/ort-wasm-simd-threaded.mjs'),
    'text/javascript; charset=utf-8',
  )
  assert.equal(contentTypeFor('/x/unknown.xyz'), 'application/octet-stream')
})

test('a video is served by byte range, so it can be seeked', () => {
  assert.equal(contentTypeFor('/help/videos/wall-chain.mp4'), 'video/mp4')
  for (const [header, expected] of [
    ['bytes=0-', { start: 0, end: 99 }],
    ['bytes=10-19', { start: 10, end: 19 }],
    ['bytes=90-500', { start: 90, end: 99 }],
    ['bytes=-5', { start: 95, end: 99 }],
    ['bytes=-500', { start: 0, end: 99 }],
    ['bytes=100-', 'unsatisfiable'],
    ['bytes=-0', 'unsatisfiable'],
    // Served whole.
    [null, null],
    ['bytes=-', null],
    ['bytes=20-10', null],
    ['bytes=0-1,5-6', null],
    ['items=0-1', null],
  ] as const)
    assert.deepEqual(byteRange(header, 100), expected, String(header))
})

test('the CSP allows WebAssembly and blob workers, and nothing remote but the help clips', () => {
  assert.match(
    CONTENT_SECURITY_POLICY,
    /script-src 'self' blob: 'unsafe-eval' 'wasm-unsafe-eval'(;|$)/,
  )
  assert.match(CONTENT_SECURITY_POLICY, /worker-src 'self' blob:(;|$)/)
  assert.match(CONTENT_SECURITY_POLICY, /object-src 'none'/)
  // The help center's clips: one origin, for media only.
  const media = "media-src 'self' data: blob: https://builder.auxx.ai"
  const directives = CONTENT_SECURITY_POLICY.split('; ')
  assert.ok(directives.includes(media))
  const others = directives.filter((directive) => directive !== media).join('; ')
  assert.doesNotMatch(others, /https?:|\*/)
})

test('with the cloud (CL-4), the CSP adds only the room socket and account pictures', () => {
  const policy = contentSecurityPolicy('https://api.builder.auxx.ai')
  assert.match(policy, /connect-src 'self' data: blob: wss:\/\/api\.builder\.auxx\.ai(;|$)/)
  assert.match(policy, /img-src 'self' data: blob: https:\/\/lh3\.googleusercontent\.com(;|$)/)
  assert.doesNotMatch(policy, /connect-src[^;]*https:/)
  assert.match(
    contentSecurityPolicy('http://127.0.0.1:8797'),
    /connect-src [^;]*ws:\/\/127\.0\.0\.1:8797/,
  )
})
