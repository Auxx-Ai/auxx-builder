/**
 * The PDF's section of the one settings dialog (project routes and motion), lent to the shell
 * (`ShellSettingsPages`); outside the shell the same dialog shows this section only.
 *
 * - **General**: the PDF's Location and the desktop's file rows (Settings › PDF author, the app
 *   bar's settings entry, ⌘,), and where the author name and Drawing tags went: they are the
 *   person's, not the document's, so they are Settings › Preferences › PDF markup, applied at once.
 * - **Markup statuses**: the document's statuses (Markup › Markup statuses).
 *
 * Markup statuses edit a draft (`PdfSettingsDraft`): the dialog's OK writes them as one undoable
 * edit of the PDF; Cancel drops them.
 *
 * The PDF app lends Preferences the rows whose editors are its own (`useLendPreferenceControl`):
 * Drawing tags' aspect list editor (`./drawing-tags-page.tsx`, on the live list) and Signatures'
 * Manage…, which opens the Signatures dialog.
 *
 * The PDF app's other document-level settings stay where they are: link previews are a View menu
 * toggle of this browser, and markup default styles have no dialog (each kind remembers its last
 * style). A board has no section.
 */
import { CircleDot, Settings2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { SettingsPageEntry } from '../../shell/settings-pages'
import { useLendPreferenceControl } from '../../shell/ui/preferences/lent-controls'
import {
  LENT_PREFERENCE_CONTROLS,
  ManageButton,
} from '../../shell/ui/preferences/preference-controls'
import { PreferencesLink } from '../../shell/ui/preferences/preferences-link'
import { ShellSettingsPages, useSettingsCommit } from '../../shell/ui/settings-dialog'
import { DocumentFileSettingsRows } from '../../ui/document-file'
import { DocumentLocationRow } from '../../ui/document-location-row'
import { FieldPanel } from '../../ui/field-panel'
import { settingsDialogFieldPanel } from '../../ui/field-panel-presets'
import { useDocumentFiles } from '../../platform/platform-context'
import {
  isMarkupStatusInUse,
  markupStatusDeleteRefusal,
  uniqueListName,
} from '../commands/statuses'
import type { PdfMarkupStatus } from '../model/document'
import type { DocumentLocation } from '../../ui/move-to-organization-dialog'
import type { PdfRunCommand } from '../inspector/run-command'
import type { PdfDocument } from '../model/document'
import type { SheetQuery } from '../store/types'
import { type PdfAuthorStore, pdfAuthorStore } from './author'
import { PdfDrawingTagsPage } from './drawing-tags-page'
import { PdfMarkupStatusesPage } from './markup-statuses-page'
import { usePdfAuthor } from './use-pdf-author'

const GENERAL: SettingsPageEntry = {
  id: 'general',
  label: 'General',
  icon: <Settings2 />,
}
const STATUSES: SettingsPageEntry = {
  id: 'statuses',
  label: 'Markup statuses',
  icon: <CircleDot />,
}

export function PdfSettingsPages({
  store = pdfAuthorStore(),
  name,
  document,
  sheets,
  run,
  board,
  location,
  statusesOpen,
  onStatusesClose,
  onManageSignatures,
}: {
  store?: PdfAuthorStore
  /** The active PDF's name (the section's heading). */
  name: string
  /** The active PDF (Markup statuses); null: none open. */
  document: PdfDocument | null
  /** Its store's whole-set queries (a status's uses on every page); null: none open. */
  sheets: SheetQuery | null
  run: PdfRunCommand
  /** A board is active: no section. */
  board: boolean
  /** The active PDF's Location row (with the cloud only). */
  location?: DocumentLocation
  /** Markup › Markup statuses asked for its page. */
  statusesOpen: boolean
  onStatusesClose: () => void
  /** Preferences › PDF markup › Signatures › Manage…: the Signatures dialog. */
  onManageSignatures: () => void
}) {
  const { dialog } = usePdfAuthor(store)
  useLendPreferenceControl(LENT_PREFERENCE_CONTROLS.drawingTags, () => <PdfDrawingTagsPage />)
  useLendPreferenceControl(LENT_PREFERENCE_CONTROLS.signatures, ({ close }) => (
    <ManageButton
      close={close}
      onClick={onManageSignatures}
      testId="preferences-manage-signatures"
    />
  ))
  const pages = board ? [] : document ? [GENERAL, STATUSES] : [GENERAL]
  const openPage = dialog === 'settings' ? 'general' : statusesOpen && document ? 'statuses' : null
  return (
    <ShellSettingsPages
      title={name}
      kind="PDF"
      pages={pages}
      openPage={openPage}
      onClose={() => {
        if (store.getSnapshot().dialog === 'settings') store.cancel()
        onStatusesClose()
      }}
    >
      {(page) => (
        <PdfSettingsDraft
          page={page}
          document={document}
          sheets={sheets}
          run={run}
          location={location}
        />
      )}
    </ShellSettingsPages>
  )
}

/**
 * The PDF section's draft, kept across its pages while the dialog is open: the statuses. Markup
 * statuses edits the draft through the same commands it ran on the PDF (a `run` over a copy of the
 * statuses), so their refusals are unchanged; OK writes the list as one edit of the PDF, checking
 * again that a status it drops is not in use.
 */
function PdfSettingsDraft({
  page,
  document,
  sheets,
  run,
  location,
}: {
  page: string
  document: PdfDocument | null
  sheets: SheetQuery | null
  run: PdfRunCommand
  location?: DocumentLocation
}) {
  const [statuses, setStatuses] = useState<PdfMarkupStatus[] | null>(null)
  const shown = useMemo(
    () => (document && statuses ? { ...document, markupStatuses: statuses } : document),
    [document, statuses],
  )
  const statusesDirty =
    !!document && !!statuses && JSON.stringify(statuses) !== JSON.stringify(document.markupStatuses)
  const draftRun: PdfRunCommand = (mutate) => {
    if (!shown) return 'No PDF is open.'
    const candidate = { ...shown, markupStatuses: shown.markupStatuses.map((s) => ({ ...s })) }
    try {
      mutate(candidate, shown)
    } catch (error) {
      return error instanceof Error ? error.message : String(error)
    }
    setStatuses(candidate.markupStatuses)
    return null
  }
  useSettingsCommit({
    dirty: statusesDirty,
    invalid: null,
    apply: () => {
      if (statusesDirty && statuses) {
        const list = statuses
        const refusal = run((candidate) => {
          const kept = new Set(list.map((status) => status.id))
          for (const status of candidate.markupStatuses) {
            if (kept.has(status.id)) continue
            const inUse = Number(isMarkupStatusInUse(candidate, status.id))
            const why = markupStatusDeleteRefusal(status.id, inUse)
            if (why) throw new Error(why)
          }
          for (const status of list) uniqueListName(list, status.name, 'markup status', status.id)
          candidate.markupStatuses = list.map((status) => ({ ...status }))
        })
        if (refusal) return refusal
        setStatuses(null)
      }
      return null
    },
  })
  return (
    <>
      {page === 'general' && <PdfGeneralPage location={location} />}
      {page === 'statuses' && shown && sheets && (
        <PdfMarkupStatusesPage document={shown} run={draftRun} query={sheets} />
      )}
    </>
  )
}

/**
 * The PDF's General page: the PDF's Location (cloud) and, on desktop, the app's file rows (app
 * settings, applied at once); the author name and Drawing tags are Preferences' now.
 */
function PdfGeneralPage({ location }: { location?: DocumentLocation }) {
  const desktop = !!useDocumentFiles()
  return (
    <>
      <p className="text-xs text-muted-foreground">
        The author name of new markups and the Drawing tags are your preferences:{' '}
        <PreferencesLink page="pdf-markup">Preferences › PDF markup</PreferencesLink>.
      </p>
      {(desktop || location) && (
        <FieldPanel {...settingsDialogFieldPanel}>
          {/*
           * Desktop only: the file write interval and the default folder for new documents, the
           *               same app settings as in Design settings, applied at once.
           */}
          {desktop && <DocumentFileSettingsRows />}
          {location && <DocumentLocationRow location={location} />}
        </FieldPanel>
      )}
    </>
  )
}
