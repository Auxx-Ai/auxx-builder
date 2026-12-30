import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { strFromU8, unzipSync } from 'fflate'
import type { DesktopAgentConfiguration } from '../../src/platform/desktop/bridge-types.ts'
import {
  BACKUP_SUFFIX,
  claudeExtension,
  claudeExtensionStatus,
  clientCandidates,
  olderVersion,
  remoteServer,
  scanClientFiles,
  withCodexServer,
  withJsonServer,
  writeClientFiles,
} from './agent-clients.ts'

const launch: DesktopAgentConfiguration = {
  name: 'auxx-desktop',
  command: '/Applications/Auxx Builder.app/Contents/MacOS/Auxx Builder',
  args: [
    '/Applications/Auxx Builder.app/Contents/Resources/agent-shim/auxx-mcp.cjs',
    '--endpoint',
    '/Users/a/Library/Application Support/Auxx Builder/agent-endpoint.json',
    '--name',
    'auxx-desktop',
    '--launch',
    '/Applications/Auxx Builder.app/Contents/MacOS/Auxx Builder',
  ],
  env: { ELECTRON_RUN_AS_NODE: '1' },
}

async function home(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'auxx-clients-'))
}

test('finds every Claude Code configuration folder, not only ~/.claude.json', async () => {
  const dir = await home()
  try {
    await writeFile(join(dir, '.claude.json'), '{}')
    await mkdir(join(dir, '.claude1'))
    await writeFile(join(dir, '.claude1', '.claude.json'), '{}')
    // A folder without a `.claude.json` (the default `~/.claude` settings folder) is not one.
    await mkdir(join(dir, '.claude'))
    // A backup file beside it is not a folder.
    await writeFile(join(dir, '.claude.json.backup'), '{}')
    const found = await clientCandidates({ home: dir, env: {}, platform: 'darwin' })
    assert.deepEqual(
      found.map(({ app, path }) => [app, path.slice(dir.length)]),
      [
        ['claude-code', '/.claude.json'],
        ['claude-code', '/.claude1/.claude.json'],
      ],
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('lists CLAUDE_CONFIG_DIR and CODEX_HOME first, and each path once', async () => {
  const dir = await home()
  try {
    await mkdir(join(dir, '.claude-work'))
    await writeFile(join(dir, '.claude-work', '.claude.json'), '{}')
    await mkdir(join(dir, 'codex-home'))
    await mkdir(join(dir, '.codex'))
    const found = await clientCandidates({
      home: dir,
      env: { CLAUDE_CONFIG_DIR: join(dir, '.claude-work'), CODEX_HOME: join(dir, 'codex-home') },
      platform: 'linux',
    })
    assert.deepEqual(
      found.map(({ app, path }) => [app, path.slice(dir.length)]),
      [
        ['claude-code', '/.claude-work/.claude.json'],
        ['codex', '/codex-home/config.toml'],
        ['codex', '/.codex/config.toml'],
      ],
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("offers Claude Desktop's file when its folder exists, before the file does", async () => {
  const dir = await home()
  try {
    const folder = join(dir, 'Library', 'Application Support', 'Claude')
    await mkdir(folder, { recursive: true })
    const [file] = await scanClientFiles(launch, { home: dir, env: {}, platform: 'darwin' })
    assert.equal(file?.app, 'claude-desktop')
    assert.equal(
      file?.displayPath,
      '~/Library/Application Support/Claude/claude_desktop_config.json',
    )
    assert.equal(file?.exists, false)
    assert.equal(file?.current, null)
    assert.equal(file?.upToDate, false)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('merges the JSON entry and keeps everything else', () => {
  const text = `{\n    "theme": "dark",\n    "mcpServers": {\n        "other": { "command": "x" }\n    }\n}\n`
  const next = JSON.parse(withJsonServer(text, 'claude-code', launch))
  assert.equal(next.theme, 'dark')
  assert.deepEqual(next.mcpServers.other, { command: 'x' })
  assert.equal(next.mcpServers['auxx-desktop'].type, 'stdio')
  assert.deepEqual(next.mcpServers['auxx-desktop'].args, launch.args)
  // The file's own indentation is kept.
  assert.match(withJsonServer(text, 'claude-code', launch), /\n {4}"theme"/)
  // Claude Desktop's entry has no `type`.
  const desktop = JSON.parse(withJsonServer('', 'claude-desktop', launch))
  assert.equal(desktop.mcpServers['auxx-desktop'].type, undefined)
  assert.throws(() => withJsonServer('{ not json', 'claude-code', launch), SyntaxError)
  assert.throws(() => withJsonServer('[]', 'claude-code', launch), /JSON object/)
})

test("replaces Codex's tables and leaves the rest of config.toml as it was", () => {
  const text = [
    '# my settings',
    'model = "gpt-5"',
    '',
    '[mcp_servers.auxx-desktop]',
    'command = "/old"',
    '',
    '[mcp_servers.auxx-desktop.env]',
    'ELECTRON_RUN_AS_NODE = "1"',
    '',
    '[mcp_servers.other]',
    'command = "other"  # keep me',
    '',
  ].join('\n')
  const next = withCodexServer(text, launch)
  assert.ok(next.startsWith('# my settings\nmodel = "gpt-5"\n\n[mcp_servers.other]\n'))
  assert.ok(next.includes('command = "other"  # keep me'))
  assert.ok(!next.includes('/old'))
  assert.equal(next.match(/\[mcp_servers\.auxx-desktop\]/g)?.length, 1)
  assert.ok(next.endsWith('ELECTRON_RUN_AS_NODE = "1"\n'))
  // Writing twice changes nothing.
  assert.equal(withCodexServer(next, launch), next)
  // A quoted table name is the same table.
  assert.ok(
    !withCodexServer('[mcp_servers."auxx-desktop"]\ncommand = "/old"\n', launch).includes('/old'),
  )
})

test('writes the files asked for, with a backup and the old permissions', async () => {
  const dir = await home()
  try {
    const code = join(dir, '.claude.json')
    await writeFile(code, '{\n  "projects": {}\n}\n', { mode: 0o600 })
    await mkdir(join(dir, '.codex'))
    const before = await scanClientFiles(launch, { home: dir, env: {}, platform: 'linux' })
    assert.deepEqual(
      before.map((file) => [file.app, file.exists, file.upToDate]),
      [
        ['claude-code', true, false],
        ['codex', false, false],
      ],
    )
    const results = await writeClientFiles(
      launch,
      [code, join(dir, '.codex', 'config.toml'), join(dir, 'elsewhere.json')],
      { home: dir, env: {}, platform: 'linux' },
    )
    assert.deepEqual(
      results.map(({ ok, backup }) => [ok, backup ?? null]),
      [
        [true, `${code}${BACKUP_SUFFIX}`],
        [true, null],
        [false, null],
      ],
    )
    assert.equal((await stat(code)).mode & 0o777, 0o600)
    assert.equal(await readFile(`${code}${BACKUP_SUFFIX}`, 'utf8'), '{\n  "projects": {}\n}\n')
    const after = await scanClientFiles(launch, { home: dir, env: {}, platform: 'linux' })
    assert.deepEqual(
      after.map((file) => file.upToDate),
      [true, true],
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('leaves a file that is not valid JSON alone', async () => {
  const dir = await home()
  try {
    const code = join(dir, '.claude.json')
    await writeFile(code, '{ broken')
    const [file] = await scanClientFiles(launch, { home: dir, env: {}, platform: 'linux' })
    assert.match(file?.error ?? '', /not valid JSON/)
    const [result] = await writeClientFiles(launch, [code], {
      home: dir,
      env: {},
      platform: 'linux',
    })
    assert.equal(result?.ok, false)
    assert.equal(await readFile(code, 'utf8'), '{ broken')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('the Claude Desktop extension runs the bundled shim with this computer’s paths', () => {
  const files = unzipSync(
    claudeExtension({ launch, shim: new TextEncoder().encode('// shim'), version: '1.2.3' }),
  )
  assert.deepEqual(Object.keys(files).sort(), ['manifest.json', 'server/auxx-mcp.cjs'])
  const manifest = JSON.parse(strFromU8(files['manifest.json']!))
  assert.equal(manifest.manifest_version, '0.3')
  assert.equal(manifest.name, 'auxx-desktop')
  assert.equal(manifest.version, '1.2.3')
  assert.equal(manifest.server.entry_point, 'server/auxx-mcp.cjs')
  assert.equal(manifest.server.mcp_config.command, 'node')
  assert.deepEqual(manifest.server.mcp_config.args, [
    // biome-ignore lint/suspicious/noTemplateCurlyInString: MCPB's own placeholder.
    '${__dirname}/server/auxx-mcp.cjs',
    '--endpoint',
    '/Users/a/Library/Application Support/Auxx Builder/agent-endpoint.json',
    '--name',
    'auxx-desktop',
    '--launch',
    '/Applications/Auxx Builder.app/Contents/MacOS/Auxx Builder',
  ])
  assert.equal(strFromU8(files['server/auxx-mcp.cjs']!), '// shim')
})

const cloud = { name: 'auxx-cloud', url: 'https://api.builder.auxx.ai/mcp' }

test('a remote MCP entry: a URL for Claude Code and Codex, no Claude Desktop file', async () => {
  const dir = await home()
  try {
    await mkdir(join(dir, 'Library', 'Application Support', 'Claude'), { recursive: true })
    await writeFile(join(dir, '.claude.json'), '{}\n')
    await mkdir(join(dir, '.codex'))
    await writeFile(join(dir, '.codex', 'config.toml'), 'model = "gpt-5"\n')
    const environment = { home: dir, env: {}, platform: 'darwin' as const }
    const files = await scanClientFiles(cloud, environment)
    assert.deepEqual(
      files.map((file) => file.app),
      ['claude-code', 'codex'],
    )
    // Claude Desktop's file is refused for a remote entry even when asked for by path.
    const desktop = join(
      dir,
      'Library',
      'Application Support',
      'Claude',
      'claude_desktop_config.json',
    )
    const results = await writeClientFiles(
      cloud,
      [...files.map((file) => file.path), desktop],
      environment,
    )
    assert.deepEqual(
      results.map((result) => result.ok),
      [true, true, false],
    )
    const code = JSON.parse(await readFile(join(dir, '.claude.json'), 'utf8'))
    assert.deepEqual(code.mcpServers['auxx-cloud'], { type: 'http', url: cloud.url })
    assert.equal(
      await readFile(join(dir, '.codex', 'config.toml'), 'utf8'),
      'model = "gpt-5"\n\n[mcp_servers.auxx-cloud]\nurl = "https://api.builder.auxx.ai/mcp"\n',
    )
    // The local entry sits beside it, under its own name.
    await writeClientFiles(launch, [join(dir, '.claude.json')], environment)
    const both = JSON.parse(await readFile(join(dir, '.claude.json'), 'utf8'))
    assert.deepEqual(Object.keys(both.mcpServers).sort(), ['auxx-cloud', 'auxx-desktop'])
    assert.deepEqual(
      (await scanClientFiles(cloud, environment)).map((file) => file.upToDate),
      [true, true],
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('writes only a plain name with an https or loopback http URL', () => {
  assert.deepEqual(remoteServer(cloud), cloud)
  assert.deepEqual(remoteServer({ name: 'auxx-cloud-local', url: 'http://localhost:8787/mcp' }), {
    name: 'auxx-cloud-local',
    url: 'http://localhost:8787/mcp',
  })
  for (const value of [
    null,
    { name: 'auxx-cloud', url: 'http://example.com/mcp' },
    { name: 'auxx-cloud', url: 'https://user:pass@example.com/mcp' },
    { name: 'auxx-cloud', url: 'file:///etc/passwd' },
    { name: 'Auxx Cloud', url: cloud.url },
    { name: 'a]\n[x', url: cloud.url },
    { name: 'auxx-cloud' },
  ])
    assert.equal(remoteServer(value), null)
})

test('reads whether Claude Desktop has the extension installed and turned on', async () => {
  const dir = await home()
  try {
    const environment = { home: dir, env: {}, platform: 'darwin' as const }
    const folder = join(dir, 'Library', 'Application Support', 'Claude')
    await mkdir(join(folder, 'Claude Extensions Settings'), { recursive: true })
    assert.deepEqual(await claudeExtensionStatus('auxx-desktop', '0.1.45', environment), {
      installed: false,
      version: null,
      enabled: false,
      outdated: false,
    })
    const id = 'local.mcpb.auxx.auxx-desktop'
    await writeFile(
      join(folder, 'extensions-installations.json'),
      JSON.stringify({
        extensions: {
          'other.thing': { version: '1.0.0', manifest: { name: 'other' } },
          [id]: { id, version: '0.1.44', manifest: { name: 'auxx-desktop', version: '0.1.44' } },
        },
      }),
    )
    assert.deepEqual(await claudeExtensionStatus('auxx-desktop', '0.1.45', environment), {
      installed: true,
      version: '0.1.44',
      enabled: true,
      outdated: true,
    })
    await writeFile(
      join(folder, 'Claude Extensions Settings', `${id}.json`),
      '{ "isEnabled": false }',
    )
    const off = await claudeExtensionStatus('auxx-desktop', '0.1.44', environment)
    assert.equal(off.enabled, false)
    assert.equal(off.outdated, false)
    // The development build's own name is another extension.
    assert.equal(
      (await claudeExtensionStatus('auxx-desktop-dev', '0.1.45', environment)).installed,
      false,
    )
    // A record that is not JSON is "not installed".
    await writeFile(join(folder, 'extensions-installations.json'), '{ nope')
    assert.equal(
      (await claudeExtensionStatus('auxx-desktop', '0.1.45', environment)).installed,
      false,
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('compares dotted versions', () => {
  assert.equal(olderVersion('0.1.44', '0.1.45'), true)
  assert.equal(olderVersion('0.1.45', '0.1.45'), false)
  assert.equal(olderVersion('0.2.0', '0.1.45'), false)
  assert.equal(olderVersion('0.1.9', '0.1.10'), true)
  assert.equal(olderVersion('dev', '0.1.45'), false)
})
