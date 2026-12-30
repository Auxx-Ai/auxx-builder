/**
 * The action bar's split command with a switch as its main part and options in its ▾: pressed while
 * on, its own text, entries with `checked` as checkbox items; a command entry keeps Simplify's
 * look.
 */
import { DropdownMenu as DropdownMenuPrimitive } from 'radix-ui'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { markup } from '../../test-support/markup'
import { TooltipProvider } from '../../ui/components/tooltip'
import {
  ActionBarSplitButton,
  type ActionBarSplitMenuEntry,
  SplitMenuEntry,
} from './action-bar-split-button'
import { documentWindowKey } from './document-window-keys'

const render = (element: ReactNode) =>
  renderToStaticMarkup(createElement(TooltipProvider, null, element))

/** One entry in an open menu, without the portal (the server render has no document). */
const entryHtml = (entry: ActionBarSplitMenuEntry) =>
  render(
    createElement(
      DropdownMenuPrimitive.Root,
      { open: true },
      createElement(
        DropdownMenuPrimitive.Content,
        { forceMount: true },
        createElement(SplitMenuEntry, { entry }),
      ),
    ),
  )

describe('ActionBarSplitButton', () => {
  it('shows a switch pressed with its own text, the label staying the name', () => {
    const html = render(
      createElement(ActionBarSplitButton, {
        label: 'Detect',
        text: 'Detect · Outline',
        pressed: true,
        onRun: () => {},
        menuLabel: 'Detect options',
        entries: [],
        commandId: 'detect',
      }),
    )
    expect(html).toMatch(/<button[^>]*aria-label="Detect"[^>]*>/)
    expect(html).toMatch(
      /aria-label="Detect"[^>]*aria-pressed="true"|aria-pressed="true"[^>]*aria-label="Detect"/,
    )
    expect(html).toContain('Detect · Outline')
    expect(html).toMatch(/aria-label="Detect options"/)
    // No count: no pill.
    expect(html).not.toContain('data-split-count')
  })

  it('gives the ▾ the pressed look, not the switch, while the main part is pressed', () => {
    const props = {
      label: 'Detect',
      onRun: () => {},
      menuLabel: 'Detect options',
      entries: [],
      commandId: 'detect',
    }
    const menuButton = (html: string) =>
      markup(html).get({ tag: 'button', attrs: { 'aria-label': 'Detect options' } }).attrs
    const on = menuButton(render(createElement(ActionBarSplitButton, { ...props, pressed: true })))
    expect(on['data-pressed']).toBe('true')
    expect(on['aria-pressed']).toBeUndefined()
    const off = menuButton(
      render(createElement(ActionBarSplitButton, { ...props, pressed: false })),
    )
    expect(off['data-pressed']).toBeUndefined()
  })

  it('leaves a command without aria-pressed (Simplify)', () => {
    const html = render(
      createElement(ActionBarSplitButton, {
        label: 'Simplify',
        count: 3,
        onRun: () => {},
        menuLabel: 'Ways to simplify',
        entries: [],
      }),
    )
    expect(html).not.toContain('aria-pressed')
    expect(html).toContain('data-split-count="3"')
  })
})

describe('SplitMenuEntry', () => {
  it('draws an option as a checkbox item, checked while chosen, with its description', () => {
    const chosen = entryHtml({
      id: 'detect-line',
      label: 'Follow line',
      description: 'Along the drawn line to its corner or end',
      checked: true,
      run: () => {},
    })
    expect(chosen).toMatch(/role="menuitemcheckbox"/)
    expect(chosen).toMatch(/aria-checked="true"/)
    expect(chosen).toContain('data-split-entry="detect-line"')
    expect(chosen).toContain('Along the drawn line to its corner or end')
    const other = entryHtml({
      id: 'detect-outline',
      label: 'Outline',
      checked: false,
      run: () => {},
    })
    expect(other).toMatch(/aria-checked="false"/)
  })

  it('draws a command as a plain item (no check)', () => {
    const html = entryHtml({ id: 'sketch-simplify', label: 'Simplify', run: () => {} })
    expect(html).toMatch(/role="menuitem"/)
    expect(html).not.toContain('menuitemcheckbox')
    expect(html).not.toContain('aria-checked')
  })
})

describe('document-window-keys', () => {
  const press = (key: string, shift = false) => ({
    key,
    code: '',
    metaKey: true,
    ctrlKey: true,
    shiftKey: shift,
    altKey: false,
  })
  const desktop = { newWindow: true, closeWindow: true }

  describe('documentWindowKey', () => {
    it('reads New window, Close window and ⌘W where no app listens', () => {
      expect(documentWindowKey(press('N', true), desktop)).toBe('new-window')
      expect(documentWindowKey(press('W', true), desktop)).toBe('close-window')
      expect(documentWindowKey(press('w'), desktop)).toBe('close-tab')
      expect(documentWindowKey(press('x'), desktop)).toBeNull()
    })
    it('leaves the window keys to the browser on the web', () => {
      const web = { newWindow: true, closeWindow: false }
      expect(documentWindowKey(press('w'), web)).toBeNull()
      expect(documentWindowKey(press('W', true), web)).toBeNull()
      expect(documentWindowKey(press('N', true), web)).toBe('new-window')
    })
  })
})
