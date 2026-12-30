/**
 * The Collections flows the dropdown and the row menu share: the name dialog and the sheet picker,
 * one at a time, mounted by whoever calls them through `element`.
 *
 * The picker is `SheetPickerPopover` at a fixed point, the top centre of the window where dialogs
 * open: these flows have no trigger of their own to hang it on, they start from a menu that is
 * closing, and the popover already waits for that menu to go.
 */
import { type ReactNode, useEffect, useState } from 'react'
import { useTileWindow } from '../../../app-windows/tile-window-context'
import { toast } from '../../../ui/components/sonner'
import { FieldInputAdapter } from '../../../ui/field-input-adapter'
import { FieldPanel, FieldPanelRow } from '../../../ui/field-panel'
import { settingsDialogFieldPanel } from '../../../ui/field-panel-presets'
import { SHEET_COLLECTION_REFUSALS } from '../../project/sheet-collections'
import { PdfDialog, PdfDialogActions, PdfDialogBody } from '../../settings/dialog-parts'
import { type SheetPickerSource, tabSheetPickerSource } from '../../sheet-picker/entries'
import { SheetPickerPopover } from '../../sheet-picker/sheet-picker-popover'
import { countText } from '../count'
import {
  collectionCreatedMessage,
  mergedCollectionSheets,
  newCollectionTitle,
} from './collection-flows-model'
import type { SheetsSectionState } from './use-sheets-section'

export interface CollectionFlows {
  /** Asks for a name and creates a collection of `sheetIds`; none given: the sheet picker first (SC10). */
  newCollection(sheetIds?: readonly string[]): void
  /** The sheet picker with the collection's sheets ticked (SC11). */
  editSheets(collectionId: string): void
  /** Asks for the new name. */
  rename(collectionId: string): void
  /** Mount once beside whatever calls these: the dialogs and the picker. */
  element: ReactNode
}

/** Where the picker opens, below the window's top edge, CSS px. */
const PICKER_TOP_PX = 64

type Flow =
  /** `ticked`: back from the name dialog, the ticks it left with. */
  | { kind: 'pick-new'; source: SheetPickerSource; ticked?: readonly string[] }
  | {
      kind: 'pick-edit'
      collectionId: string
      earlier: readonly string[]
      source: SheetPickerSource
    }
  /**
   * `pick`: the collection goes on (it started from the dropdown); else the user stays put (SC17).
   * `back`: the picker it came from, which Cancel returns to with the ticks.
   */
  | { kind: 'name-new'; sheetIds: readonly string[]; pick: boolean; back?: SheetPickerSource }
  | { kind: 'rename'; collectionId: string; name: string }

/** Shows a refused operation's words the way the pages browser shows others. */
export function toastCollectionRefusal(result: Promise<string | null>): Promise<string | null> {
  return result
    .catch((error: unknown) =>
      error instanceof Error ? error.message : 'The collection could not be changed.',
    )
    .then((refusal) => {
      if (refusal) toast.error(refusal)
      return refusal
    })
}

export function useCollectionFlows(section: SheetsSectionState | null): CollectionFlows {
  // Its `window` is read where it is used: the getter throws outside a browser.
  const tile = useTileWindow()
  const [flow, setFlow] = useState<Flow | null>(null)
  const tab = section?.tab
  // What is open belongs to the project it was opened on.
  useEffect(() => setFlow(null), [tab])
  const close = () => setFlow(null)

  /** The tab's sheets as the picker lists them; the collections as the section reads them. */
  const pickerSource = (): SheetPickerSource | null => {
    if (!section) return null
    const { collections: _saved, ...source } = tabSheetPickerSource(section.tab)
    return section.collections.length ? { ...source, collections: section.collections } : source
  }

  const newCollection = (sheetIds?: readonly string[]) => {
    if (sheetIds?.length) return setFlow({ kind: 'name-new', sheetIds, pick: false })
    const source = pickerSource()
    if (source) setFlow({ kind: 'pick-new', source })
  }

  const collectionOf = (collectionId: string) => {
    const found = section?.collections.find((each) => each.id === collectionId)
    if (!found && section) toast.error(SHEET_COLLECTION_REFUSALS.noCollection)
    return found
  }

  const editSheets = (collectionId: string) => {
    const collection = collectionOf(collectionId)
    const source = pickerSource()
    if (collection && source)
      setFlow({ kind: 'pick-edit', collectionId, earlier: collection.sheetIds, source })
  }

  const rename = (collectionId: string) => {
    const collection = collectionOf(collectionId)
    if (collection) setFlow({ kind: 'rename', collectionId, name: collection.name })
  }

  const applyEdit = async (
    current: Extract<Flow, { kind: 'pick-edit' }>,
    picked: readonly string[],
  ) => {
    if (!section) return
    // As it is now: a teammate may have changed it while the picker was open.
    const earlier =
      section.collections.find((each) => each.id === current.collectionId)?.sheetIds ??
      current.earlier
    const offered = current.source.entries.map((entry) => entry.id)
    const refusal = await toastCollectionRefusal(
      section.setCollectionSheets(
        current.collectionId,
        mergedCollectionSheets(earlier, picked, offered),
      ),
    )
    if (!refusal) close()
  }

  const createFrom = async (current: Extract<Flow, { kind: 'name-new' }>, name: string) => {
    if (!section) return null
    const refusal = await section.createCollection(
      name,
      current.sheetIds,
      current.pick ? { pick: true } : undefined,
    )
    if (refusal) return refusal
    if (!current.pick) toast.success(collectionCreatedMessage(name, current.sheetIds.length))
    close()
    return null
  }

  const element =
    !section || !flow ? null : flow.kind === 'pick-new' || flow.kind === 'pick-edit' ? (
      <SheetPickerPopover
        open
        onOpenChange={(open) => {
          if (!open) close()
        }}
        anchor={{ x: tile.window.innerWidth / 2, y: PICKER_TOP_PX }}
        align="center"
        {...flow.source}
        many
        placeholder="Search, or type S2.01-S2.05…"
        groupBy="discipline"
        // A sheet's entry has the sheet's id (`entries.ts`); one the picker lacks is left out. Edit
        // sheets… may untick every sheet: the collection stays, empty or with what was not offered.
        {...(flow.kind === 'pick-edit'
          ? { initialTicked: flow.earlier, allowNoTicks: true }
          : flow.ticked
            ? { initialTicked: flow.ticked }
            : {})}
        applyLabel={(count) =>
          flow.kind === 'pick-edit'
            ? count === 0
              ? 'Save with no sheets'
              : `Save ${countText(count, 'sheet', 'sheets')}`
            : count === 0
              ? 'Continue'
              : `Continue with ${countText(count, 'sheet', 'sheets')}`
        }
        onApply={(rows) => {
          const picked = rows.map((row) => row.entry.id)
          if (flow.kind === 'pick-edit') void applyEdit(flow, picked)
          else setFlow({ kind: 'name-new', sheetIds: picked, pick: true, back: flow.source })
        }}
      />
    ) : flow.kind === 'name-new' ? (
      <CollectionNameDialog
        title={newCollectionTitle(flow.sheetIds.length)}
        description="Name the list of sheets. Everyone on the project sees it."
        initial=""
        submitLabel="Create"
        onCancel={() =>
          flow.back
            ? setFlow({ kind: 'pick-new', source: flow.back, ticked: flow.sheetIds })
            : close()
        }
        onSubmit={(name) => createFrom(flow, name)}
      />
    ) : (
      <CollectionNameDialog
        title="Rename collection"
        description="Give the collection a new name. Everyone on the project sees it."
        initial={flow.name}
        submitLabel="Rename"
        onCancel={close}
        onSubmit={async (name) => {
          const refusal = await section.renameCollection(flow.collectionId, name)
          if (!refusal) close()
          return refusal
        }}
      />
    )

  return { newCollection, editSheets, rename, element }
}

/** The name of a collection: a refusal (a name taken) shows here and keeps the dialog open. */
function CollectionNameDialog({
  title,
  description,
  initial,
  submitLabel,
  onCancel,
  onSubmit,
}: {
  title: string
  description: string
  initial: string
  submitLabel: string
  onCancel: () => void
  /** Writes; the refusal in words, or null once written (the caller closes the dialog). */
  onSubmit: (name: string) => Promise<string | null>
}) {
  const [name, setName] = useState(initial)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const submit = async () => {
    if (busy || !name.trim()) return
    setBusy(true)
    setError(null)
    try {
      setError(await onSubmit(name))
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The collection could not be saved.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <PdfDialog
      open
      onOpenChange={(open) => {
        if (!open) onCancel()
      }}
      title={title}
      description={description}
      size="xs"
      dismissable={!busy}
    >
      <PdfDialogBody>
        <FieldPanel {...settingsDialogFieldPanel} className="px-1.5 py-0.5">
          <FieldPanelRow title="Name">
            <FieldInputAdapter
              id="sheet-collection-name"
              aria-label="Name"
              data-testid="sheet-collection-name"
              autoFocus
              placeholder="Area A basement"
              value={name}
              aria-invalid={!!error || undefined}
              onFocus={(event) => event.target.select()}
              onChange={(event) => {
                setName(event.target.value)
                setError(null)
              }}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' || event.metaKey || event.ctrlKey) return
                event.preventDefault()
                void submit()
              }}
            />
          </FieldPanelRow>
        </FieldPanel>
      </PdfDialogBody>
      <PdfDialogActions
        error={error}
        onCancel={onCancel}
        submitLabel={submitLabel}
        submitDisabled={!name.trim()}
        onSubmit={() => void submit()}
        busy={busy}
      />
    </PdfDialog>
  )
}
