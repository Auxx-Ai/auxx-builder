/**
 * Copy and paste of a Rows block's rows (`rows-block.tsx`), by its buttons and its keys, as a layer the
 * caller adds: `useRowsClipboard` takes an adapter that says what a copy writes and what a paste takes,
 * and returns the root's key handlers and the footer's pieces.
 *
 * - **Keys**: ⌘C and ⌘V act on rows only with focus in the block and no text selected in a cell, so the
 *   handlers stop those keys there and the page keeps its own. ⌘V pastes replacing, ⇧⌘V adding. ⌘V
 *   goes through the `paste` event, the one way to read the system clipboard unasked: text the adapter
 *   cannot read as rows, with the caret in a cell, stays the cell's. A key with no `paste` event
 *   within 200 ms (a browser that sends none with no text box in focus) pastes with no text, which the
 *   adapter may answer with its held copy.
 * - **Buttons** read the system clipboard, waiting at most 400 ms (the browser may ask, or never
 *   answer), and pass `null` when it will not say.
 */
import { ClipboardPaste, Copy, Plus } from 'lucide-react'
import {
  type ClipboardEvent as ReactClipboardEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from 'react'
import { Button } from '../components/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '../components/dropdown-menu'
import { IconButton } from '../components/icon-button'
import type { RowsMenuItem } from './rows-menu'

export type RowsPasteMode = 'replace' | 'add'

/** What a paste's text reads as: rows to take (with whatever else the adapter keeps), or why not. */
export type RowsPasteRead<Ok extends { ok: true }> = Ok | { ok: false; reason: string }

export interface RowsClipboardAdapter<Ok extends { ok: true }> {
  /** Whether there is anything to copy. */
  canCopy: boolean
  /** The Copy button's tooltip while it cannot copy, such as `No rows yet.`. */
  copyDisabledReason?: string | undefined
  /** Pasting is off (a locked table): the paste buttons and entries are disabled. */
  locked?: boolean | undefined
  /** The text a copy puts on the system clipboard (tab-separated values, `rowsToTsv`). */
  copyText(): string
  /** After a copy: keep an in-app copy, say so in a toast. The system clipboard may still refuse. */
  onCopied?(text: string): void
  /**
   * The rows a paste takes from the clipboard's `text`, null when it could not be read. `fromButton`:
   * a button or a key with no `paste` event, which may fall back to an in-app held copy.
   */
  read(text: string | null, fromButton: boolean): RowsPasteRead<Ok>
  /** Takes the rows; a refusal, or null. */
  paste(source: Ok, mode: RowsPasteMode): string | null
  /** After a paste that went through, such as a toast with Undo. */
  onPasted?(source: Ok, mode: RowsPasteMode): void
  /**
   * When set, the Paste button and Paste N rows open a menu with this question over Replace and Add,
   * rather than replacing at once.
   */
  ask?: string | null | undefined
  /** How many rows an in-app copy holds that the table may take: then `pasteHeldButton` shows. */
  heldCount?: number | undefined
  /** The rows' word in labels, singular and plural; `['row', 'rows']` when absent. */
  noun?: readonly [string, string] | undefined
}

/** How long a key's `paste` event may take before the key pastes without it. */
export const PASTE_EVENT_WAIT_MS = 200
/** How long a button waits on the browser's clipboard. */
export const CLIPBOARD_READ_WAIT_MS = 400

/** Text selected in a cell's box: then ⌘C and ⌘V are the cell's. */
function hasSelectedText(target: EventTarget | null): boolean {
  const box = target as Partial<HTMLInputElement> | null
  return (
    typeof box?.selectionStart === 'number' &&
    typeof box.selectionEnd === 'number' &&
    box.selectionStart !== box.selectionEnd
  )
}

const isTextBox = (target: EventTarget | null): boolean =>
  typeof (target as Partial<HTMLInputElement> | null)?.selectionStart === 'number'

/** The system clipboard's text as a button can read it; null when the browser will not say. */
export async function readClipboardText(view: Window | null | undefined): Promise<string | null> {
  const clipboard = view?.navigator?.clipboard
  if (!clipboard?.readText) return null
  try {
    return await Promise.race([
      clipboard.readText(),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), CLIPBOARD_READ_WAIT_MS)),
    ])
  } catch {
    return null
  }
}

/** Copy and paste of one Rows block. Spread `rootProps` on the `RowsBlock`. */
export function useRowsClipboard<Ok extends { ok: true }>(adapter: RowsClipboardAdapter<Ok>) {
  const [error, setError] = useState<string | null>(null)
  const root = useRef<HTMLDivElement | null>(null)
  const addNext = useRef(false)
  const waiting = useRef<ReturnType<typeof setTimeout> | null>(null)
  const stopWaiting = () => {
    if (waiting.current !== null) clearTimeout(waiting.current)
    waiting.current = null
  }
  useEffect(() => stopWaiting, [])

  const { canCopy, locked = false, ask } = adapter
  const [one, many] = adapter.noun ?? ['row', 'rows']

  const copy = () => {
    setError(null)
    if (!adapter.canCopy) return
    const text = adapter.copyText()
    adapter.onCopied?.(text)
    // A browser that refuses still leaves the adapter's held copy, if it keeps one.
    void root.current?.ownerDocument.defaultView?.navigator?.clipboard
      ?.writeText?.(text)
      ?.catch(() => {})
  }

  const take = (source: RowsPasteRead<Ok>, mode: RowsPasteMode) => {
    if (!source.ok) return setError(source.reason)
    const refusal = adapter.paste(source, mode)
    setError(refusal)
    if (!refusal) adapter.onPasted?.(source, mode)
  }

  /** A button's paste: what the browser says the clipboard holds, or null. */
  const pasteByButton = async (mode: RowsPasteMode) => {
    const text = await readClipboardText(root.current?.ownerDocument.defaultView)
    take(adapter.read(text, true), mode)
  }

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!(event.metaKey || event.ctrlKey) || event.altKey) return
    const key = event.key.toLowerCase()
    if ((key !== 'c' && key !== 'v') || hasSelectedText(event.target)) return
    if (key === 'c') {
      if (event.shiftKey) return
      event.preventDefault()
      event.stopPropagation()
      copy()
      return
    }
    // The browser's default stays, so its `paste` event follows with the clipboard's content.
    event.stopPropagation()
    addNext.current = event.shiftKey
    stopWaiting()
    const mode: RowsPasteMode = event.shiftKey ? 'add' : 'replace'
    const inBox = isTextBox(event.target)
    waiting.current = setTimeout(() => {
      waiting.current = null
      // No `paste` event came (a browser that sends none with no text box in focus).
      if (!inBox) take(adapter.read(null, true), mode)
    }, PASTE_EVENT_WAIT_MS)
  }

  const onPaste = (event: ReactClipboardEvent<HTMLDivElement>) => {
    stopWaiting()
    const mode: RowsPasteMode = addNext.current ? 'add' : 'replace'
    addNext.current = false
    event.stopPropagation()
    if (hasSelectedText(event.target)) return
    const source = adapter.read(event.clipboardData.getData('text/plain'), false)
    // Plain text with the caret in a cell is the cell's.
    if (!source.ok && isTextBox(event.target)) return
    event.preventDefault()
    take(source, mode)
  }

  const pasteChoices = (
    <>
      <DropdownMenuItem onSelect={() => void pasteByButton('replace')}>
        <ClipboardPaste aria-hidden="true" />
        {`Replace ${many}`}
        <DropdownMenuShortcut>⌘V</DropdownMenuShortcut>
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={() => void pasteByButton('add')}>
        <Plus aria-hidden="true" />
        {`Add to ${many}`}
        <DropdownMenuShortcut>⇧⌘V</DropdownMenuShortcut>
      </DropdownMenuItem>
    </>
  )
  const asking = ask !== undefined && ask !== null
  const question = (
    <DropdownMenuLabel className="max-w-[260px] font-normal whitespace-normal">
      {ask}
    </DropdownMenuLabel>
  )

  const copyButton = (
    <IconButton
      size="icon-xs"
      label={`Copy ${many}`}
      data-rows-copy=""
      {...(canCopy ? {} : { disabledReason: adapter.copyDisabledReason ?? `No ${many} yet.` })}
      onClick={copy}
    >
      <Copy aria-hidden="true" />
    </IconButton>
  )

  const pasteButton = asking ? (
    <DropdownMenu>
      <DropdownMenuTrigger asChild disabled={locked}>
        <Button variant="ghost" size="icon-xs" aria-label={`Paste ${many}`} data-rows-paste="">
          <ClipboardPaste aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {question}
        {pasteChoices}
      </DropdownMenuContent>
    </DropdownMenu>
  ) : (
    <IconButton
      size="icon-xs"
      label={`Paste ${many}`}
      data-rows-paste=""
      disabled={locked}
      onClick={() => void pasteByButton('replace')}
    >
      <ClipboardPaste aria-hidden="true" />
    </IconButton>
  )

  const heldCount = adapter.heldCount ?? 0
  const pasteHeldWord = `Paste ${heldCount} ${heldCount === 1 ? one : many}`
  const pasteHeldButton: ReactNode =
    heldCount > 0 ? (
      asking ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild disabled={locked}>
            <Button variant="ghost" size="xs" data-rows-paste-held="">
              <ClipboardPaste aria-hidden="true" />
              {pasteHeldWord}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {question}
            {pasteChoices}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <Button
          variant="ghost"
          size="xs"
          data-rows-paste-held=""
          disabled={locked}
          onClick={() => void pasteByButton('replace')}
        >
          <ClipboardPaste aria-hidden="true" />
          {pasteHeldWord}
        </Button>
      )
    ) : null

  const menuEntries: RowsMenuItem[] = [
    {
      id: 'copy',
      label: `Copy ${many}`,
      icon: <Copy aria-hidden="true" />,
      shortcut: '⌘C',
      disabled: !canCopy,
      onSelect: copy,
    },
    {
      id: 'paste-replace',
      label: `Paste, replacing ${many}`,
      icon: <ClipboardPaste aria-hidden="true" />,
      shortcut: '⌘V',
      disabled: locked,
      onSelect: () => void pasteByButton('replace'),
    },
    {
      id: 'paste-add',
      label: `Paste, adding to ${many}`,
      icon: <Plus aria-hidden="true" />,
      shortcut: '⇧⌘V',
      disabled: locked,
      onSelect: () => void pasteByButton('add'),
    },
  ]

  return {
    /** For the `RowsBlock`: its root's ref and key handlers. */
    rootProps: { rootRef: root, onKeyDown, onPaste },
    root,
    onKeyDown,
    onPaste,
    /** The last refusal of a copy, a paste or (through `setError`) the caller's own actions. */
    error,
    setError,
    canCopy,
    copy,
    pasteByButton,
    /** Copy and Paste icon buttons, for the footer's `footerEnd`. */
    copyButton,
    pasteButton,
    footerButtons: (
      <>
        {copyButton}
        {pasteButton}
      </>
    ),
    /** Paste N rows of the held copy, for the footer's `footerStart`; null with none held. */
    pasteHeldButton,
    /** Copy, Paste replacing and Paste adding, for the ⋯ menu. */
    menuEntries,
  }
}

export type RowsClipboard = ReturnType<typeof useRowsClipboard>
