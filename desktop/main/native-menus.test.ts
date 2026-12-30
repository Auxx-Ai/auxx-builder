import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { MenuItemConstructorOptions } from 'electron'
import {
  applicationMenuTemplate,
  dockMenuTemplate,
  type JumpListLaunch,
  jumpListTemplate,
  type NativeMenuActions,
  type NativeMenuState,
  quoteWindowsArgument,
  recentItems,
  recentProjectsFromReport,
  TRAY_RECENT_LIMIT,
} from './native-menus.ts'
import { trayMenuTemplate } from './tray.ts'

/** Actions that log what they were asked. */
function recorder() {
  const calls: string[] = []
  const actions: NativeMenuActions = {
    newWindow: () => calls.push('new-window'),
    newDocument: (kind) => calls.push(`new:${kind}`),
    openFiles: () => calls.push('open-files'),
    openRecent: (recent) =>
      calls.push(`recent:${recent.kind === 'project' ? recent.projectId : recent.path}`),
    focusWindow: (id) => calls.push(`focus:${id}`),
    reload: () => calls.push('reload'),
  }
  return { calls, actions }
}

const project = (id: string, name: string) => ({ kind: 'project' as const, projectId: id, name })
const file = (path: string) => ({
  kind: 'file' as const,
  path,
  name: path.split('/').pop() ?? path,
})

const STATE: NativeMenuState = {
  windows: [
    { windowId: 'w1', title: '100 Main St — Auxx Builder', current: false },
    { windowId: 'w2', title: 'Set.pdf — Auxx Builder', current: true },
  ],
  projects: [project('p1', '100 Main St'), project('p2', 'Mission Bay')],
  files: [file('/d/Set.pdf'), file('/d/Garage.auxx'), file('/d/Mission Bay.auxx')],
}

const click = (item: MenuItemConstructorOptions | undefined) =>
  (item?.click as (() => void) | undefined)?.()

test('recent items: projects first, then files, a project file of a listed project left out', () => {
  assert.deepEqual(
    recentItems(STATE, 10).map((item) => item.name),
    ['100 Main St', 'Mission Bay', 'Set.pdf', 'Garage.auxx'],
  )
  assert.equal(recentItems(STATE, 3).length, 3)
})

/**
 * Keys the renderer handles itself (new, close, open, save, undo/redo, print, the PDF app's draw
 * order): no native menu item may take them. Written as Electron accelerators.
 */
const RENDERER_KEYS = [
  'CmdOrCtrl+N',
  'CmdOrCtrl+W',
  'CmdOrCtrl+O',
  'CmdOrCtrl+S',
  'CmdOrCtrl+Z',
  'Shift+CmdOrCtrl+Z',
  'CmdOrCtrl+P',
  'Shift+CmdOrCtrl+[',
  'Shift+CmdOrCtrl+]',
]
/** An accelerator with its parts in a fixed order, to compare `Shift+CmdOrCtrl+N` with `CmdOrCtrl+Shift+N`. */
const canonical = (accelerator: string) => accelerator.split('+').sort().join('+')

test('the macOS application menu: File and Window with the window commands', () => {
  const { calls, actions } = recorder()
  const template = applicationMenuTemplate(actions)
  const fileItems = template.flatMap((item) =>
    item.role === 'windowMenu' || !Array.isArray(item.submenu) ? [] : item.submenu,
  )
  const newWindow = fileItems.find((item) => item.accelerator === 'Shift+CmdOrCtrl+N')
  const closeWindow = fileItems.find((item) => item.role === 'close')
  assert.ok(newWindow && closeWindow)
  assert.equal(closeWindow.accelerator, 'Shift+CmdOrCtrl+W')
  click(newWindow)
  assert.deepEqual(calls, ['new-window'])

  const window = template.find((item) => item.role === 'windowMenu')
  const windowItems = window?.submenu as MenuItemConstructorOptions[]
  // DW4: the tab keys are macOS's ⌃⇧⇥ and ⌃⇥ (⇧⌘[ and ⇧⌘] are the PDF app's draw order).
  const role = (name: string) => windowItems.find((item) => item.role === name)
  assert.equal(role('selectPreviousTab')?.accelerator, 'Ctrl+Shift+Tab')
  assert.equal(role('selectNextTab')?.accelerator, 'Ctrl+Tab')
  assert.equal(role('selectNextTab')?.registerAccelerator, undefined)
  // Electron has no label for the tab roles: every one is named.
  for (const name of [
    'selectPreviousTab',
    'selectNextTab',
    'moveTabToNewWindow',
    'mergeAllWindows',
    'toggleTabBar',
    'showAllTabs',
  ])
    assert.ok(role(name)?.label, name)
  // New window and Close window are shown in Window too, registered once (File's).
  const repeated = windowItems.filter((entry) => entry.accelerator && !entry.role?.includes('Tab'))
  assert.ok(repeated.length > 0)
  for (const item of repeated) assert.equal(item.registerAccelerator, false)
  // No key the renderer uses: ⌘N, ⌘W and the other reserved keys stay the apps'.
  const reserved = new Set(RENDERER_KEYS.map(canonical))
  const accelerators = template
    .flatMap((item) => (Array.isArray(item.submenu) ? item.submenu : []))
    .flatMap((item) => (item.accelerator ? [String(item.accelerator)] : []))
  for (const accelerator of accelerators)
    assert.ok(!reserved.has(canonical(accelerator)), `${accelerator} is the renderer's`)
})

test('the Dock menu: recent, then New window, New design, New PDF, New estimate, Open…', () => {
  const { calls, actions } = recorder()
  const template = dockMenuTemplate(STATE, actions)
  for (const item of template) click(item)
  assert.deepEqual(calls, [
    'recent:p1',
    'recent:p2',
    'recent:/d/Set.pdf',
    'recent:/d/Garage.auxx',
    'new-window',
    'new:design',
    'new:pdf',
    'new:estimate',
    'open-files',
  ])
  // Nothing recent: no leading separator, the commands only.
  calls.length = 0
  const empty = dockMenuTemplate({ windows: [], projects: [], files: [] }, actions)
  assert.notEqual(empty[0]?.type, 'separator')
  for (const item of empty) click(item)
  assert.deepEqual(calls, ['new-window', 'new:design', 'new:pdf', 'new:estimate', 'open-files'])
})

const LAUNCH: JumpListLaunch = {
  program: 'C:\\Program Files\\Auxx Builder\\Auxx Builder.exe',
  leadingArgs: [],
  iconPath: 'C:\\Program Files\\Auxx Builder\\Auxx Builder.exe',
}

test('the Jump List: Recent projects, the system Recent and the Tasks with their arguments', () => {
  const categories = jumpListTemplate(STATE, LAUNCH)
  assert.deepEqual(
    categories.map((category) => category.type),
    ['custom', 'recent', 'tasks'],
  )
  const [projects, , tasks] = categories
  assert.ok(projects?.name)
  assert.deepEqual(
    projects?.items?.map((item) => [item.title, item.program, item.args]),
    [
      ['100 Main St', LAUNCH.program, '--open-project=p1'],
      ['Mission Bay', LAUNCH.program, '--open-project=p2'],
    ],
  )
  assert.deepEqual(
    tasks?.items?.map((item) => [item.type, item.args]),
    [
      ['task', '--new-window'],
      ['task', '--new=design'],
      ['task', '--new=pdf'],
      ['task', '--new=estimate'],
    ],
  )
  assert.equal(tasks?.items?.[0]?.iconPath, LAUNCH.iconPath)
})

test('the Jump List leaves out an empty Recent projects and keeps the app folder in a dev run', () => {
  const categories = jumpListTemplate(
    { projects: [] },
    { program: 'C:\\electron.exe', leadingArgs: ['C:\\repo\\dist desktop'] },
  )
  assert.deepEqual(
    categories.map((category) => category.type),
    ['recent', 'tasks'],
  )
  assert.equal(categories[1]?.items?.[0]?.args, '"C:\\repo\\dist desktop" --new-window')
  assert.equal(quoteWindowsArgument('plain'), 'plain')
  assert.equal(quoteWindowsArgument('a "b"'), '"a \\"b\\""')
})

test('the tray menu: open windows, five recent, Open Auxx Builder, Quit', () => {
  const calls: string[] = []
  const many = {
    ...STATE,
    projects: Array.from({ length: 7 }, (_, i) => project(`p${i}`, `Project ${i}`)),
  }
  const template = trayMenuTemplate(
    {
      open: () => calls.push('open'),
      quit: () => calls.push('quit'),
      focusWindow: (id) => calls.push(`focus:${id}`),
      openRecent: (recent) => calls.push(`recent:${recent.name}`),
    },
    { windows: STATE.windows, recent: recentItems(many, TRAY_RECENT_LIMIT) },
  )
  const second = template[1]
  assert.ok(second && 'checked' in second && second.checked)
  for (const item of template) if ('click' in item) item.click()
  assert.deepEqual(calls, [
    'focus:w1',
    'focus:w2',
    'recent:Project 0',
    'recent:Project 1',
    'recent:Project 2',
    'recent:Project 3',
    'recent:Project 4',
    'open',
    'quit',
  ])
  // With no windows and nothing recent: the two commands only.
  calls.length = 0
  const empty = trayMenuTemplate({
    open: () => calls.push('open'),
    quit: () => calls.push('quit'),
  })
  assert.ok(!('type' in empty[0]!) || empty[0]?.type !== 'separator')
  for (const item of empty) if ('click' in item) item.click()
  assert.deepEqual(calls, ['open', 'quit'])
})

test('a renderer report of recent projects is checked', () => {
  assert.deepEqual(
    recentProjectsFromReport({
      projects: [
        { id: 'p1', name: 'A' },
        { id: 'p1', name: 'A again' },
        { id: '', name: 'B' },
        { id: 'p3' },
        null,
        { id: 'p4', name: 'D' },
      ],
    }),
    [project('p1', 'A'), project('p4', 'D')],
  )
  assert.deepEqual(recentProjectsFromReport(null), [])
  assert.deepEqual(recentProjectsFromReport({ projects: 'x' }), [])
})
