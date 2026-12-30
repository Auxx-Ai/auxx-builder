/**
 * Documents as files in the apps (desktop app plan, D5): the hook that tells the platform which
 * document is shown, the app bar's status (one word for the working copy and the file, "Saved" /
 * "Not in file yet", the file and its time as the tooltip) and the file write interval field. Everything here
 * renders nothing and registers nothing unless the platform has `documentFiles`
 * (`capabilities.userFiles`, the desktop app): the web app and the embed are unchanged.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { PDF_ONLY } from '../config/app-edition'
import type { DocumentKind } from '../persistence/library-entry'
import type { DocumentFileHost, DocumentFileStatus } from '../platform/platform'
import { useDocumentFiles } from '../platform/platform-context'
import { Button } from './components/button'
import { FieldInputAdapter } from './field-input-adapter'
import { FieldPanelRow } from './field-panel'
import { useAppShown } from '../shell/app-visibility'

const NO_STATUS: DocumentFileStatus = {
  file: null,
  writtenAt: null,
  pending: false,
  writing: false,
}
const noSubscription = () => () => {}

/** `14:32` in the user's clock. */
export function fileTime(iso: string, locale?: string): string {
  return new Date(iso).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
}

/** The app bar's words for a document's file status (the status's tooltip). */
export function fileStatusText(status: DocumentFileStatus, locale?: string): string {
  if (status.writing) return 'Writing file…'
  if (!status.file) return 'Not saved to a file'
  if (status.pending) return 'Changes not in the file yet'
  return status.writtenAt ? `Saved to file ${fileTime(status.writtenAt, locale)}` : 'Saved to file'
}

/** The working copy's save state, as the app bar reads it (`SaveStatus['state']` or `session`). */
export type WorkingCopyState = string | undefined

/**
 * The desktop app bar's one status: the working copy and the file together, in one word. The file
 * name, its path and when it was written are the tooltip (the name field already names the
 * document). `warn` draws it amber, `busy` grey as a dot; `saveAs` makes it a button that runs Save As.
 */
export function documentStatus(
  save: WorkingCopyState,
  status: DocumentFileStatus,
  locale?: string,
): { text: string; title: string; warn: boolean; busy: boolean; saveAs: boolean } {
  const fileLines = [status.file?.path, fileStatusText(status, locale)].filter(Boolean)
  const saveAs = !status.file && !status.writing
  const title = saveAs
    ? 'Not saved to a file. Save As (⇧⌘S / Ctrl Shift S) to choose one'
    : fileLines.join('\n')
  const result = (text: string, warn = false, busy = false) => ({ text, title, warn, busy, saveAs })
  if (save === 'failed') return result("Couldn't save", true)
  if (save === 'conflict') return result('Saving paused', true)
  if (save === 'session') return result('This session only', true)
  if (save === 'saving' || status.writing) return result('Saving…', false, true)
  if (!status.file) return result('Not saved to a file', true)
  if (status.pending) return result('Not in file yet', true)
  return result('Saved')
}

export interface DocumentFile {
  host: DocumentFileHost
  status: DocumentFileStatus
}

/**
 * The shown document's file on desktop, or null elsewhere. Registers `kind`/`id` as the shown
 * document while it is (closing or switching writes its file); `flush` hands its pending edits to
 * the working copy (the session's autosave, at once).
 */
export function useDocumentFile(
  kind: DocumentKind,
  id: string | null | undefined,
  flush: () => Promise<boolean>,
): DocumentFile | null {
  const host = useDocumentFiles()
  const flushRef = useRef(flush)
  flushRef.current = flush
  // Shown only while its app is: an app kept mounted and hidden lets go of it, which writes its
  // file as leaving the app did, and Save is the shown app's.
  const appShown = useAppShown()
  useEffect(() => {
    if (!host || !id || !appShown) return
    return host.show(kind, id, () => flushRef.current())
  }, [host, kind, id, appShown])
  const subscribe = useCallback(
    (listener: () => void) => (host ? host.subscribe(listener) : noSubscription()),
    [host],
  )
  const status = useSyncExternalStore(subscribe, () =>
    host && id ? statusKey(host.status(id)) : '',
  )
  if (!host) return null
  return { host, status: id && status ? host.status(id) : NO_STATUS }
}
/** A stable snapshot for `useSyncExternalStore` (the status object is new on every call). */
const statusKey = (status: DocumentFileStatus) =>
  `${status.file?.path ?? ''}|${status.writtenAt ?? ''}|${status.pending}|${status.writing}`

/**
 * The desktop app bar's status (`documentStatus`), in place of the web app's save status: one word,
 * the details as its tooltip. Without a file it is a button that runs Save As.
 */
export function DocumentFileStatusText({
  file,
  saveState,
}: {
  file: DocumentFile | null
  saveState?: WorkingCopyState
}) {
  if (!file) return null
  const { text, title, warn, busy, saveAs } = documentStatus(saveState, file.status)
  return (
    <span
      role="status"
      aria-label="File status"
      className={`save-status file-status${warn ? ' pending' : busy ? ' saving' : ''}`}
      title={title}
    >
      {saveAs ? (
        <button
          type="button"
          className="save-status-text cursor-pointer border-0 bg-transparent p-0 text-inherit hover:underline"
          onClick={() => void file.host.saveAs()}
        >
          {text}
        </button>
      ) : (
        <span className="save-status-text">{text}</span>
      )}
    </span>
  )
}

/** Labels of the file write interval choices. */
export const intervalLabel = (minutes: number | null): string =>
  minutes === null
    ? 'Off (Save and close only)'
    : minutes === 1
      ? 'Every minute'
      : `Every ${minutes} minutes`

/** The file write interval (owner decision 2): an app setting, applied at once; null off desktop. */
export function useWriteInterval(): {
  value: number | null
  choices: readonly (number | null)[]
  change(minutes: number | null): void
} | null {
  const host = useDocumentFiles()
  const [value, setValue] = useState<number | null>(5)
  useEffect(() => {
    if (!host) return
    let live = true
    void host.writeInterval().then((minutes) => live && setValue(minutes))
    return () => {
      live = false
    }
  }, [host])
  if (!host) return null
  return {
    value,
    choices: host.writeIntervalChoices,
    change: (minutes) => {
      setValue(minutes)
      void host.setWriteInterval(minutes)
    },
  }
}

/**
 * "Default folder for new documents": a folder, or null for **Last used**; null off desktop.
 */
export function useDefaultFolder(): {
  value: string | null
  choose(): void
  reset(): void
} | null {
  const host = useDocumentFiles()
  const [value, setValue] = useState<string | null>(null)
  useEffect(() => {
    if (!host) return
    let live = true
    void host.defaultFolder().then((folder) => live && setValue(folder))
    return () => {
      live = false
    }
  }, [host])
  if (!host) return null
  const change = (folder: string | null) => {
    setValue(folder)
    void host.setDefaultFolder(folder)
  }
  return {
    value,
    choose: () =>
      void host.chooseFolder(value ?? undefined).then((folder) => {
        if (folder) change(folder)
      }),
    reset: () => change(null),
  }
}

/**
 * The app's file settings (desktop only; design settings and the PDF app's settings): the file
 * write interval and the default folder for new documents, both applied at once. Rows of a
 * `FieldPanel`; nothing off desktop.
 */
export function DocumentFileSettingsRows() {
  const writeInterval = useWriteInterval()
  const folder = useDefaultFolder()
  if (!writeInterval || !folder) return null
  return (
    <>
      <FieldPanelRow
        title={<> Write to file </>}
        description="App setting for every document, applied at once. Changes always reach the working copy within a second; the file (.auxx, or the PDF itself) is also written on Save and on close."
      >
        <FieldInputAdapter
          kind="select"
          aria-label="File write interval"
          value={writeInterval.value === null ? 'off' : writeInterval.value}
          onValueChange={(value) => writeInterval.change(value === 'off' ? null : Number(value))}
        >
          {writeInterval.choices.map((minutes) => (
            <option key={minutes ?? 'off'} value={minutes ?? 'off'}>
              {intervalLabel(minutes)}
            </option>
          ))}
        </FieldInputAdapter>
      </FieldPanelRow>
      <FieldPanelRow
        title={<> New documents in </>}
        description={`Default folder for new documents: the Save in row of New PDF${PDF_ONLY ? '' : ', New design'} and the other create dialogs starts here. Last used starts in the folder used last for that kind of document.`}
      >
        {/*
         * `w-full`: the row's content column lays its children out at their own width. The path
         *             scrolls inside its own box; the buttons stay at the right end.
         */}
        <div className="flex w-full min-w-0 items-center gap-2">
          <span
            className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap text-sm [scrollbar-width:none]"
            title={folder.value ?? undefined}
            data-testid="default-folder"
          >
            {folder.value ?? 'Last used'}
          </span>
          {folder.value && (
            <Button variant="ghost" size="xs" onClick={folder.reset}>
              Last used
            </Button>
          )}
          <Button
            variant="ghost"
            size="xs"
            aria-label="Choose default folder"
            onClick={folder.choose}
          >
            Choose…
          </Button>
        </div>
      </FieldPanelRow>
    </>
  )
}
