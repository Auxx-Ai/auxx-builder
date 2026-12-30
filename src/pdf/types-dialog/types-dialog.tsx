/**
 * The PDF **Types** dialog: Markup types and Measurement types (plan "Measurement types", M9) in
 * one dialog, in the Design library's sidebar layout (`DialogSidebarPane`, TD13: `3xl`, sidebar
 * width remembered as `pdf-types`). The sidebar has two groups, **Markups** (every typed markup
 * kind) and **Measurements** (every measurement kind), a row per kind with its type count, 0
 * included (TD14: Markup types seed none, MT7); on hover the count gives way to **+**, New type of
 * that kind (TD2; a takeoff kind's + is New condition). The pane lists the checked kind's types as
 * `DialogSidebarTypeRow`s (TD7): a sample, the name, "N markups" / "N measurements" / "unused" at
 * the end, swapped for ⋯ (Duplicate, Rename, Delete) on hover; a click drills into the type's page
 * (`DialogSidebarSubpages`), whose crumb joins the header (`Types › Cloud › Red`). Back and Escape
 * return to the kind's list, a second Escape closes (TD6). The search lists matching types of every
 * kind under their kind's heading (TD10).
 *
 * The header starts with **Types**, the dialog's name (TD15): a click pops every drill and clears
 * the sidebar's selection; with nothing selected the pane shows an empty template (TD16,
 * `EmptySection`), as do a kind with no types and a search with no match, each with New type.
 *
 * A condition (a type of a takeoff kind) opens in the pane too (TD17): its row and + on a takeoff
 * kind drill into the Condition dialog's page (`ConditionPage`, `placement="pane"`) with its draft,
 * Duplicate, Cancel and OK. OK writes the draft as one command and returns to the kind's list;
 * opened directly (`TY` or Edit type on a takeoff measurement), OK and Cancel close the dialog, Back
 * and Escape go to the list (TD6). Escape drops an unsaved draft, as the Condition dialog's does.
 * Edit… on a condition anywhere (the Conditions panel, the Pricing table) opens here directly; New condition and the family commands keep
 * the Condition dialog. A type's
 * checkbox takes the place of its
 * sample on hover; with one checked a click on a row checks it, and a bar over the pane's foot
 * duplicates or deletes the checked types in one edit (a measurement type in use, or the last of
 * its kind, is kept with the reason). Every edit is immediate and undoable; no OK/Cancel footer.
 */
import { Copy, Palette, Plus, Ruler, Search, Shapes, TextCursorInput, Trash2 } from 'lucide-react'
import { type ReactNode, useRef, useState } from 'react'
import { Button } from '../../ui/components/button'
import { Checkbox } from '../../ui/components/checkbox'
import { DialogFooter } from '../../ui/components/dialog'
import { Kbd, KbdSubmit } from '../../ui/components/kbd'
import { EmptySection } from '../../ui/components/section'
import { RowSelectionBar } from '../../ui/components/row-selection-bar'
import { TooltipProvider } from '../../ui/components/tooltip'
import { useRowCheckHandlers } from '../../ui/components/tree-row'
import {
  DialogSidebar,
  type DialogSidebarItem,
  type DialogSidebarItemMenu,
  DialogSidebarPane,
  DialogSidebarSelect,
  DialogSidebarSubpage,
  DialogSidebarSubpages,
  DialogSidebarTypeList,
  DialogSidebarTypeRow,
  type DialogSidebarDrillStack,
  useDialogSidebarDrill,
} from '../../ui/dialog-sidebar'
import { DocumentDialog } from '../../ui/document-dialog-parts'
import { cn } from '../../ui/lib/utils'
import { useRowRename } from '../../ui/rename-input'
import { useRowSelection } from '../../ui/row-selection'
import { EMPTY_ROW_SELECTION } from '../../ui/row-selection-model'
import type { DisplayPreferences } from '../../units/display'
import {
  deleteMarkupTypeMutation,
  duplicateMarkupTypeMutation,
  markupTypeFollowers,
  renameMarkupTypeMutation,
} from '../commands/markup-types'
import {
  deletableMeasurementTypeIds,
  deleteMeasurementTypeMutation,
  deleteMeasurementTypesMutation,
  duplicateMeasurementTypeMutation,
  measurementTypeCopyName,
  measurementTypeDeleteRefusal,
  renameMeasurementTypeMutation,
} from '../commands/measurement-types'
import { createTypeMutation } from '../commands/type-create'
import type { PdfRunCommand } from '../inspector/run-command'
import { markupTypeUsesLabel, PdfMarkupTypeFields } from '../markup-types/type-fields'
import {
  measurementTypeUses,
  measurementTypeUsesLabel,
  PdfMeasurementTypeFields,
} from '../measure/type-fields'
import type { PdfDocument } from '../model/document'
import { isTypedMarkupKind, type PdfMarkupType } from '../model/markup-type'
import { pdfTypeSample } from './type-sample'
import type { PdfMeasurementType } from '../model/measurement-type'
import { conditionKindOf, isTakeoffKind, type PdfTakeoffKind } from '../model/takeoff'
import { appMeasureTypeMemory } from '../tools/measure/dimension/measure-type-memory'
import { ConditionPage, type ConditionPageProps } from '../takeoff/condition-dialog'
import type { SheetQuery } from '../store/types'
import {
  checkedTypesKey,
  documentWithDraft,
  duplicateTypeDraft,
  editTypeDraft,
  newTypeDraft,
  PDF_TYPES_GROUP_LABELS,
  type PdfTypesDialogRequest,
  type PdfTypesKey,
  type PdfTypesKind,
  type PdfTypesPick,
  pdfTypesKinds,
  pdfTypesSearch,
  typesKeyOfType,
  typeSelection,
  typeSelectionNote,
} from './types-dialog-model'

export interface PdfTypesDialogProps {
  /** What the dialog opens on; null: closed. */
  request: PdfTypesDialogRequest | null
  onClose: () => void
  document: PdfDocument
  /** One atomic command on the open document; answers its refusal or null. */
  onCommand: PdfRunCommand
  /** The store's whole-set answers (a measurement type's uses on every page). */
  sheetQuery: SheetQuery
  /** Units of real lengths in a measurement type's fields; feet and inches by default. */
  realLength?: DisplayPreferences
  /**
   * What a condition's page in the pane takes beyond the document (TD17): its real-length units,
   * Edit categories… and the selection Pricing previews.
   */
  conditionPage?: Pick<ConditionPageProps, 'realLength' | 'onEditCategories'>
}

/** The drilled subpage of a new condition (TD17). */
const NEW_CONDITION_PAGE = 'new-condition'
/** The drilled subpage of a condition's Duplicate draft (TD26). */
const DUPLICATE_CONDITION_PAGE = 'duplicate-condition'
/** The drilled subpage of a new or duplicated markup or measurement type's draft (TD26, TD27). */
const DRAFT_PAGE = 'type-draft'

/** A markup or measurement type not yet in the document (TD27): New type or Duplicate. */
interface TypeDraft {
  type: PdfMarkupType | PdfMeasurementType
  mode: 'new' | 'duplicate'
}

export function PdfTypesDialog(props: PdfTypesDialogProps) {
  const drill = useDialogSidebarDrill()
  return (
    <DocumentDialog
      open={props.request !== null}
      onOpenChange={(open) => {
        if (!open) props.onClose()
      }}
      title="Types"
      description="The PDF's markup and measurement types by kind. Editing one changes every markup that follows it."
      size="3xl"
      // Its pane holds the condition page's long list.
      backdropBlur={false}
      // A drilled-in type goes back to its kind's list first (TD6).
      onEscapeKeyDown={drill.onEscapeKeyDown}
    >
      <TooltipProvider>
        {props.request && <TypesBody {...props} request={props.request} drill={drill} />}
      </TooltipProvider>
    </DocumentDialog>
  )
}

type AnyType = PdfMarkupType | PdfMeasurementType

const isMarkupType = (document: PdfDocument, id: string) =>
  (document.records.markupTypes ?? []).some((type) => type.id === id)

const findType = (document: PdfDocument, id: string): AnyType | undefined =>
  (document.records.markupTypes ?? []).find((type) => type.id === id) ??
  document.records.measurementTypes.find((type) => type.id === id)

function TypesBody({
  request,
  drill,
  document,
  onCommand,
  sheetQuery,
  realLength,
  onClose,
  conditionPage,
}: PdfTypesDialogProps & { request: PdfTypesDialogRequest; drill: DialogSidebarDrillStack }) {
  const [picked, setPicked] = useState<PdfTypesPick>(null)
  const [typeId, setTypeId] = useState<string | null>(request.typeId ?? null)
  // + on a takeoff kind: the new condition's page (TD17).
  const [newCondition, setNewCondition] = useState<PdfTakeoffKind | null>(null)
  // Duplicate on a condition's page: the copy's draft page (TD26).
  const [conditionCopyOf, setConditionCopyOf] = useState<string | null>(null)
  // + or Duplicate on a markup or measurement kind: the draft's page (TD26, TD27).
  const [draft, setDraft] = useState<TypeDraft | null>(null)
  // The selection the dialog was opened from, kept for the whole visit (TD30).
  const [markupIds] = useState(request.markupIds)
  // Opened on its type (TD6): its page's OK and Cancel close the dialog until the user moves on.
  const [direct, setDirect] = useState(!!request.typeId)
  const [query, setQuery] = useState('')
  const [error, setError] = useState<string | null>(null)
  const key = checkedTypesKey(document, request, picked, typeId)
  const kinds = pdfTypesKinds(document)
  // Nothing selected (the root crumb, TD15): the empty template (TD16).
  const current = key ? (kinds.find((entry) => entry.key === key) ?? kinds[0]) : null
  // A type deleted meanwhile (Undo) falls back to the kind's list.
  const type = typeId ? findType(document, typeId) : undefined
  const searching = query.trim() !== ''
  const listed: PdfTypesKind[] = searching
    ? pdfTypesSearch(document, query)
    : current
      ? [current]
      : []
  const order = listed.flatMap((entry) => entry.types.map((each) => each.id))
  const selection = useRowSelection(order)
  const checkedIds = selection.selection.ids
  const anyChecked = checkedIds.length > 0
  const act = (refusal: string | null) => {
    setError(refusal)
    return refusal
  }
  const rename = useRowRename((id, name) => {
    const refusal = onCommand(
      isMarkupType(document, id)
        ? renameMarkupTypeMutation(id, name)
        : renameMeasurementTypeMutation(id, name),
    )
    const kind = document.records.measurementTypes.find((type) => type.id === id)?.kind
    // A condition renamed here is the one its tool opens on (`measure-type-memory.ts`).
    if (!refusal && kind && isTakeoffKind(kind))
      appMeasureTypeMemory.write(document.documentId, kind, id)
    return refusal
  })
  const uses = (each: AnyType) =>
    isMarkupType(document, each.id)
      ? markupTypeFollowers(document, each.id).length
      : measurementTypeUses(sheetQuery, each.id)
  const leaveDrafts = () => {
    setNewCondition(null)
    setConditionCopyOf(null)
    setDraft(null)
  }
  const open = (each: AnyType) => {
    setError(null)
    setDirect(false)
    leaveDrafts()
    setPicked(typesKeyOfType(document, each.id))
    setTypeId(each.id)
  }
  const back = () => {
    // Stay on the type's kind (a direct open may have named no kind).
    setPicked(key ?? 'none')
    setTypeId(null)
    leaveDrafts()
    setDirect(false)
  }
  const choose = (next: PdfTypesKey | '') => {
    setPicked(next || 'none')
    setTypeId(null)
    leaveDrafts()
    setDirect(false)
    setQuery('')
    setError(null)
    selection.set(EMPTY_ROW_SELECTION)
  }
  /**
   * + (TD27): a New type draft of the kind, or a new condition's page on a takeoff kind (TD17);
   * nothing is written until Create. From a type page's header (`fromPage`) a direct open stays
   * direct, so Create and Cancel close the dialog as the page's own buttons do (TD6).
   */
  const addType = (entry: PdfTypesKind, fromPage = false) => {
    setError(null)
    setQuery('')
    setPicked(entry.key)
    setTypeId(null)
    leaveDrafts()
    if (!fromPage) setDirect(false)
    if (entry.group === 'measurements' && isTakeoffKind(entry.kind)) {
      setNewCondition(entry.kind)
      return
    }
    const made = newTypeDraft(document, entry.kind)
    if (made) setDraft({ type: made, mode: 'new' })
  }
  /** Duplicate on a type's page (TD26): the copy's draft page; the type stays open behind it. */
  const duplicateType = (each: AnyType) => {
    setError(null)
    if (isTakeoffKind(each.kind)) {
      setConditionCopyOf(each.id)
      return
    }
    const made = duplicateTypeDraft(document, each.id)
    if (made) setDraft({ type: made, mode: 'duplicate' })
  }
  const addsCondition = (entry: PdfTypesKind) =>
    entry.group === 'measurements' && isTakeoffKind(entry.kind)
  const newLabel = (entry: PdfTypesKind) =>
    `New ${entry.label} ${addsCondition(entry) ? 'condition' : 'type'}`
  const sidebarItems: DialogSidebarItem<PdfTypesKey | ''>[] = kinds.map((entry) => ({
    value: entry.key,
    label: entry.label,
    group: entry.group,
    icon: entry.group === 'markups' ? <Palette aria-hidden="true" /> : <Ruler aria-hidden="true" />,
    count: entry.types.length,
    data: { 'data-types-kind': entry.key },
    add: { label: newLabel(entry), onClick: () => addType(entry) },
  }))
  const typeMenu = (each: AnyType): DialogSidebarItemMenu => {
    const markup = isMarkupType(document, each.id)
    const refusal = markup
      ? null
      : measurementTypeDeleteRefusal(document, each.id, measurementTypeUses(sheetQuery, each.id))
    return {
      label: `Type actions ${each.name}`,
      entries: [
        {
          label: 'Duplicate',
          icon: <Copy />,
          onSelect: () =>
            act(
              onCommand(
                markup
                  ? duplicateMarkupTypeMutation(each.id)
                  : duplicateMeasurementTypeMutation(each.id),
              ),
            ),
        },
        {
          label: 'Rename',
          icon: <TextCursorInput />,
          takesFocus: true,
          onSelect: () => {
            setError(null)
            rename.start(each.id, each.name)
          },
        },
        {
          label: 'Delete',
          icon: <Trash2 />,
          destructive: true,
          ...(refusal ? { reason: refusal } : {}),
          onSelect: () =>
            act(
              onCommand(
                markup ? deleteMarkupTypeMutation(each.id) : deleteMeasurementTypeMutation(each.id),
              ),
            ),
        },
      ],
    }
  }
  const row = (each: AnyType) => {
    const count = uses(each)
    const markup = isMarkupType(document, each.id)
    return (
      <CheckableTypeRow
        key={each.id}
        type={each}
        sample={pdfTypeSample(document, each)}
        end={markup ? markupTypeUsesLabel(count) : measurementTypeUsesLabel(count)}
        menu={typeMenu(each)}
        renaming={rename.row(each.id, 'Type name')}
        checked={selection.ids.has(each.id)}
        anyChecked={anyChecked}
        onCheck={(on, shift) => selection.check(each.id, on, { shift })}
        onOpen={() => open(each)}
      />
    )
  }
  // The checked types: measurement types kept when in use or the last of their kind.
  const checkedMarkups = checkedIds.filter((id) => isMarkupType(document, id))
  const checkedMeasures = checkedIds.filter((id) => !isMarkupType(document, id))
  const deletableMeasures = deletableMeasurementTypeIds(document, checkedMeasures, (id) =>
    measurementTypeUses(sheetQuery, id),
  )
  const deletable = checkedMarkups.length + deletableMeasures.length
  const duplicateChecked = () =>
    act(
      onCommand((candidate, base) => {
        for (const id of checkedIds)
          (isMarkupType(document, id)
            ? duplicateMarkupTypeMutation(id)
            : duplicateMeasurementTypeMutation(id))(candidate, base)
      }),
    )
  const deleteChecked = () => {
    const kept = checkedMeasures.length - deletableMeasures.length
    act(
      onCommand((candidate, base) => {
        for (const id of checkedMarkups) deleteMarkupTypeMutation(id)(candidate, base)
        deleteMeasurementTypesMutation(deletableMeasures)(candidate, base)
      }) ??
        (kept
          ? `${kept} ${kept === 1 ? 'type was' : 'types were'} kept: a type in use or the last type of a kind cannot be deleted.`
          : null),
    )
  }
  // A condition's page: a type of a takeoff kind, or a new one (TD17).
  const conditionCopy =
    conditionCopyOf && type?.id === conditionCopyOf && isTakeoffKind(type.kind)
      ? (type as PdfMeasurementType)
      : null
  const conditionOpen =
    (!!type && isTakeoffKind(type.kind) && !draft) || newCondition !== null || !!conditionCopy
  const drilled = !!type || newCondition !== null || !!draft
  // The page's footer closes the dialog on a direct open, else goes back to the kind's list (TD6).
  const leaveCondition = () => (direct ? onClose() : back())
  // Create on a draft (TD28): the type and the switch of the selection that can take it, one step.
  const draftSelection = draft ? typeSelection(document, markupIds, draft.type.kind) : null
  const createDraft = () => {
    if (!draft || !draftSelection) return
    if (act(onCommand(createTypeMutation(draft.type, draftSelection.ids)))) return
    leaveCondition()
  }
  // The header's actions on an existing type's page (TD26): Duplicate and + of its kind.
  const pageActions = type && !draft && !newCondition && !conditionCopy && current
  const errorLine = error && (
    <p role="alert" className="error px-2 py-1">
      {error}
    </p>
  )
  const root = (
    <div className={cn('flex flex-col gap-3', anyChecked && 'pb-14')}>
      {errorLine}
      {listed.map((entry) => (
        <DialogSidebarTypeList
          key={entry.key}
          {...(searching ? { heading: entry.label } : { 'aria-label': `${entry.label} types` })}
          data={{ 'data-type-category': entry.key }}
        >
          {(entry.types as AnyType[]).map(row)}
        </DialogSidebarTypeList>
      ))}
      {searching && !listed.length && (
        <EmptyTypes
          icon={<Search />}
          title="No matching types"
          description="No type or kind has that name."
        />
      )}
      {!searching && !current && (
        <EmptyTypes
          icon={<Shapes />}
          title="Choose a kind"
          description="Pick a markup or measurement kind on the left to see its types."
        />
      )}
      {!searching && current && !current.types.length && (
        <EmptyTypes
          icon={current.group === 'markups' ? <Palette /> : <Ruler />}
          title={`No ${current.label} ${addsCondition(current) ? 'conditions' : 'types'} yet`}
          description={
            addsCondition(current)
              ? `A condition names what a ${current.label} takeoff measures, with its quantities.`
              : `A type gives ${current.label} ${current.group === 'markups' ? 'markups' : 'measurements'} one named style.`
          }
          action={
            <Button variant="outline" size="sm" onClick={() => addType(current)}>
              <Plus />
              {addsCondition(current) ? 'New condition' : 'New type'}
            </Button>
          }
        />
      )}
    </div>
  )
  return (
    <DialogSidebarPane
      resizeId="pdf-types"
      className="h-[min(70vh,34rem)]"
      drill={drill}
      sidebar={
        <DialogSidebar
          aria-label="Type kinds"
          items={sidebarItems}
          groups={[
            { id: 'markups', label: PDF_TYPES_GROUP_LABELS.markups },
            { id: 'measurements', label: PDF_TYPES_GROUP_LABELS.measurements },
          ]}
          value={key ?? ''}
          onValueChange={choose}
        />
      }
      narrowSidebar={
        <DialogSidebarSelect
          aria-label="Type kind"
          items={sidebarItems}
          value={key ?? ''}
          onValueChange={choose}
        />
      }
      // `Types › Cloud › Red` (TD15); the kinds' names do not repeat across the two groups, so the
      // group is left out of the chain. With nothing selected: `Types` alone.
      rootCrumb={{ label: 'Types', onClick: () => choose('') }}
      crumb={searching && !drilled ? 'Search results' : current?.label}
      actions={
        pageActions ? (
          <>
            <Button
              variant="outline"
              title={`Duplicate ${type.name}`}
              data-type-page-action="duplicate"
              onClick={() => duplicateType(type)}
            >
              <Copy aria-hidden="true" />
              <span className="max-sm:sr-only">Duplicate</span>
            </Button>
            <Button
              title={newLabel(current)}
              aria-label={newLabel(current)}
              data-type-page-action="new"
              onClick={() => addType(current, true)}
            >
              <Plus aria-hidden="true" />
            </Button>
          </>
        ) : (
          !drilled &&
          current && (
            <Button title={newLabel(current)} onClick={() => addType(current)}>
              <Plus aria-hidden="true" />
              <span className="max-sm:sr-only">
                {addsCondition(current) ? 'New condition' : 'New type'}
              </span>
            </Button>
          )
        )
      }
      search={{
        value: query,
        onChange: (value) => {
          setQuery(value)
          if (drilled) back()
        },
        label: 'Search types',
        placeholder: 'Search types…',
      }}
      // A condition's page is full bleed, its footer kept at the pane's foot (TD17).
      // So is a draft's page, its Create / Cancel footer kept at the foot (TD27).
      contentClassName={conditionOpen || draft ? 'p-0' : 'flex flex-col gap-3 py-2 pr-5 pl-3'}
      overlay={
        anyChecked &&
        !drilled && (
          <RowSelectionBar
            label="Selected types"
            count={checkedIds.length}
            onClear={() => selection.set(EMPTY_ROW_SELECTION)}
          >
            <Button variant="ghost" onClick={duplicateChecked}>
              <Copy /> Duplicate
            </Button>
            <Button
              variant="destructive-ghost"
              disabled={!deletable}
              title={
                deletable
                  ? undefined
                  : (measurementTypeDeleteRefusal(
                      document,
                      checkedIds[0],
                      measurementTypeUses(sheetQuery, checkedIds[0]),
                    ) ?? undefined)
              }
              onClick={deleteChecked}
            >
              <Trash2 /> Delete
            </Button>
          </RowSelectionBar>
        )
      }
    >
      <DialogSidebarSubpages
        value={
          newCondition
            ? NEW_CONDITION_PAGE
            : conditionCopy
              ? DUPLICATE_CONDITION_PAGE
              : draft
                ? DRAFT_PAGE
                : type
                  ? type.id
                  : null
        }
        onValueChange={(next) => !next && back()}
      >
        <DialogSidebarSubpage>{root}</DialogSidebarSubpage>
        {draft && draftSelection && (
          <DialogSidebarSubpage
            value={DRAFT_PAGE}
            label={draft.mode === 'new' ? 'New type' : draft.type.name}
          >
            <TypeDraftPage
              key={draft.type.id}
              document={document}
              draft={draft.type}
              onDraftChange={(next) => setDraft((was) => was && { ...was, type: next })}
              note={typeSelectionNote(draftSelection, draft.type.kind, 'type')}
              error={error}
              sheetQuery={sheetQuery}
              {...(realLength ? { realLength } : {})}
              onCreate={createDraft}
              onCancel={leaveCondition}
            />
          </DialogSidebarSubpage>
        )}
        {conditionCopy && (
          <DialogSidebarSubpage
            value={DUPLICATE_CONDITION_PAGE}
            label={duplicateConditionLabel(document, conditionCopy)}
          >
            <ConditionPage
              key={`copy:${conditionCopy.id}`}
              {...conditionPage}
              placement="pane"
              request={{ mode: 'edit', typeId: conditionCopy.id }}
              startDuplicate
              switchMarkupIds={markupIds ?? []}
              document={document}
              run={onCommand}
              onSaved={leaveCondition}
              onCancel={leaveCondition}
            />
          </DialogSidebarSubpage>
        )}
        {newCondition && (
          <DialogSidebarSubpage value={NEW_CONDITION_PAGE} label="New condition">
            <ConditionPage
              key={`new:${newCondition}`}
              {...conditionPage}
              placement="pane"
              request={{ mode: 'new', folderId: null, kind: conditionKindOf(newCondition) }}
              switchMarkupIds={markupIds ?? []}
              document={document}
              run={onCommand}
              onSaved={leaveCondition}
              onCancel={leaveCondition}
            />
          </DialogSidebarSubpage>
        )}
        {type && !newCondition && !conditionCopy && !draft && (
          <DialogSidebarSubpage value={type.id} label={type.name}>
            {isTakeoffKind(type.kind) ? (
              <ConditionPage
                key={type.id}
                {...conditionPage}
                placement="pane"
                request={{ mode: 'edit', typeId: type.id }}
                document={document}
                run={onCommand}
                onSaved={leaveCondition}
                onCancel={leaveCondition}
              />
            ) : isMarkupType(document, type.id) ? (
              <PdfMarkupTypeFields
                key={type.id}
                document={document}
                onCommand={onCommand}
                type={type as PdfMarkupType}
              />
            ) : (
              <PdfMeasurementTypeFields
                key={type.id}
                document={document}
                onCommand={onCommand}
                type={type as PdfMeasurementType}
                sheetQuery={sheetQuery}
                {...(realLength ? { realLength } : {})}
              />
            )}
          </DialogSidebarSubpage>
        )}
      </DialogSidebarSubpages>
    </DialogSidebarPane>
  )
}

/** The crumb of a condition's Duplicate draft: the copy's name, as the page starts it. */
const duplicateConditionLabel = (document: PdfDocument, type: PdfMeasurementType) =>
  measurementTypeCopyName(document, type.kind, type.name)

/**
 * The page of a markup or measurement type not yet made (TD27): the type's fields over the draft
 * (each edit runs on a copy of the document holding it, refusals shown as on a type's page), the
 * note naming what Create does with the selection (TD28) and a Cancel / Create footer at the pane's
 * foot. Nothing reaches the document until Create.
 */
function TypeDraftPage({
  document,
  draft,
  onDraftChange,
  note,
  error,
  sheetQuery,
  realLength,
  onCreate,
  onCancel,
}: {
  document: PdfDocument
  draft: PdfMarkupType | PdfMeasurementType
  onDraftChange: (draft: PdfMarkupType | PdfMeasurementType) => void
  note: string
  error: string | null
  sheetQuery: SheetQuery
  realLength?: DisplayPreferences
  onCreate: () => void
  onCancel: () => void
}) {
  // The latest draft, so two edits in one render both land.
  const latest = useRef(draft)
  latest.current = draft
  const run: PdfRunCommand = (mutate) => {
    const result = editTypeDraft(document, latest.current, mutate)
    if ('error' in result) return result.error
    latest.current = result.draft
    onDraftChange(result.draft)
    return null
  }
  const shown = documentWithDraft(document, draft)
  return (
    <div className="flex min-h-full flex-col" data-type-draft="">
      <div className="flex flex-col gap-3 py-2 pr-5 pl-3">
        <p className="px-1 text-xs text-muted-foreground" data-type-draft-note>
          {note}
        </p>
        {isTypedMarkupKind(draft.kind) ? (
          <PdfMarkupTypeFields document={shown} onCommand={run} type={draft as PdfMarkupType} />
        ) : (
          <PdfMeasurementTypeFields
            document={shown}
            onCommand={run}
            type={draft as PdfMeasurementType}
            sheetQuery={sheetQuery}
            draft
            {...(realLength ? { realLength } : {})}
          />
        )}
      </div>
      <DialogFooter className="sticky bottom-0 z-10 mt-auto shrink-0 border-t bg-background px-4 py-1 sm:flex-col sm:items-stretch">
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button variant="ghost" size="sm" aria-label="Cancel" onClick={onCancel}>
            Cancel <Kbd shortcut="esc" variant="ghost" size="sm" />
          </Button>
          <Button
            data-dialog-submit
            variant="outline"
            size="sm"
            aria-label="Create"
            disabled={!draft.name.trim()}
            onClick={onCreate}
          >
            Create <KbdSubmit variant="outline" size="sm" />
          </Button>
        </div>
      </DialogFooter>
    </div>
  )
}

/** The pane's empty template (TD16): an `EmptySection` with an action under it. */
function EmptyTypes({
  icon,
  title,
  description,
  action,
}: {
  icon: ReactNode
  title: string
  description: string
  action?: ReactNode
}) {
  return (
    <div className="flex flex-col items-center gap-3 px-2 py-1" data-types-empty="">
      <EmptySection className="w-full" icon={icon} title={title} description={description} />
      {action}
    </div>
  )
}

/**
 * A type row (`DialogSidebarTypeRow`) whose checkbox takes its sample's place on hover, and on
 * every row once one is checked; then a click on the row checks it instead of opening it.
 */
function CheckableTypeRow({
  type,
  sample,
  end,
  menu,
  renaming,
  checked,
  anyChecked,
  onCheck,
  onOpen,
}: {
  type: AnyType
  sample: ReactNode
  end: string
  menu: DialogSidebarItemMenu
  renaming: { titleContent: ReactNode; actions: ReactNode } | null
  checked: boolean
  anyChecked: boolean
  onCheck: (on: boolean, shift: boolean) => void
  onOpen: () => void
}) {
  const check = useRowCheckHandlers((on, modifiers) => onCheck(on, modifiers.shift))
  const reveal = anyChecked || checked
  return (
    <div className="group/type-check relative">
      <DialogSidebarTypeRow
        label={type.name}
        className="types-dialog-entry"
        data={{ 'data-type-id': type.id }}
        icon={
          <span
            className={cn(
              'flex size-4 shrink-0 items-center justify-center transition-opacity',
              !renaming &&
                (reveal
                  ? 'opacity-0'
                  : 'group-hover/type-check:opacity-0 [@media(hover:none)]:opacity-0'),
            )}
          >
            {sample}
          </span>
        }
        end={end}
        menu={menu}
        onOpen={reveal ? () => onCheck(!checked, false) : onOpen}
        {...(renaming ? { titleContent: renaming.titleContent, actions: renaming.actions } : {})}
      />
      {!renaming && (
        <div
          className={cn(
            'absolute top-1/2 left-2 flex size-4 -translate-y-1/2 items-center justify-center transition-opacity',
            !reveal &&
              'opacity-0 group-hover/type-check:opacity-100 group-has-[:focus-visible]/type-check:opacity-100 [@media(hover:none)]:opacity-100',
          )}
        >
          <Checkbox checked={checked} aria-label={`Select ${type.name}`} {...check} />
        </div>
      )}
    </div>
  )
}
