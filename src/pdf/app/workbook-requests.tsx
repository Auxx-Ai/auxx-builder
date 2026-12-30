/**
 * What the takeoff workbook asks of the PDF app: the app's own dialogs, opened from the workbook
 * and its Inspector, since `src/takeoff` holds none.
 *
 * - **New family**. A name, then Edit family's dialog for its setup, as the Conditions panel does.
 *   Nothing is made before OK there: Cancel at either step makes no family and moves no condition.
 *   OK makes the family, sets it up and moves in the conditions the open PDF holds (the project's
 *   among them, which the sync carries up) as one undo step of that PDF. A PDF's own condition of
 *   another file moves after it, one step of that file's history, as Move does. Once moved they are
 *   in a family, so off Unsorted (WE23), whatever the family sets.
 * - **Apply a template.** Set up's picker of books and starters, wherever the project is (WB71).
 */
import { useEffect, useRef, useState } from 'react'
import { PDF_ONLY } from '../../config/app-edition'
import { projectOfSheetsTab } from '../../shell/project-sheets-route'
import { requestTakeoffSetUp } from '../../shell/takeoff-setup-request'
import { takeoffPorts } from '../../takeoff/contract/ports'
import type { TakeoffUndoTarget } from '../../takeoff/contract/write-port'
import type { TakeoffFamilyMoved } from '../../takeoff/markup-writes-slot'
import { movedText } from '../../takeoff/unsorted'
import { isWorkbookPorts } from '../../takeoff/workbook-ports'
import {
  onWorkbookConditionRequest,
  type WorkbookConditionRequest,
} from '../../takeoff/workbook-selection'
import { toast } from '../../ui/components/sonner'
import { SetNameDialog } from '../../ui/set-name-dialog'
import {
  duplicateConditionMutation,
  type FamilyMoveReport,
  newFamilyWithConditionsMutation,
} from '../commands/takeoff'
import type { PdfRunCommand } from '../inspector'
import type { PdfDocument } from '../model/document'
import type { PdfConditionFamily } from '../model/takeoff'
import { AddFamilyToBookDialog } from '../takeoff/add-family-to-book-dialog'
import { appMeasureTypeMemory } from '../tools/measure/dimension/measure-type-memory'
import type { ConditionDialogRequest } from '../takeoff/condition-dialog'

type NewFamily = Extract<WorkbookConditionRequest, { kind: 'new-family' }>

/** New family's step, in the open PDF's history and the workbook's Undo. */
export const NEW_FAMILY_LABEL = 'New family'
const moveLabel = 'Move to new family'

/** A step on the open PDF under `label`: the refusal, else null. */
export type PdfRunLabelled = (mutate: Parameters<PdfRunCommand>[0], label: string) => string | null

type Moved = Pick<TakeoffFamilyMoved, 'moved' | 'undo'> & { refused: { message: string }[] }

/** The conditions of `request` the open PDF does not hold, moved by their files' own steps. */
async function moveTheRest(
  request: NewFamily,
  familyId: string,
  rest: NewFamily['conditions'],
): Promise<Moved> {
  if (!rest.length) return { moved: [], refused: [], undo: [] }
  const refused = (message: string): Moved => ({ moved: [], refused: [{ message }], undo: [] })
  const ports = await takeoffPorts()
  if (!isWorkbookPorts(ports)) return refused('Open the project’s drawings first.')
  const outcome = await ports.writes.moveToFamily({
    projectId: request.projectId,
    familyId,
    label: moveLabel,
    // A condition the project holds goes by its id; a PDF's own, by this scope.
    conditions: rest.map(({ scopeId, conditionId }) => ({
      scope: { id: scopeId, kind: 'document' as const },
      conditionId,
    })),
  })
  return 'code' in outcome ? refused(outcome.message) : outcome
}

export function WorkbookRequests({
  document,
  documentId,
  run,
  runLabelled,
  openDialog,
}: {
  document: PdfDocument | null
  /** The open PDF's tab, whose history holds New family's step. */
  documentId: string | null
  run: PdfRunCommand
  runLabelled: PdfRunLabelled
  openDialog: (request: ConditionDialogRequest) => void
}) {
  const [naming, setNaming] = useState<NewFamily | null>(null)
  const [toBook, setToBook] = useState<{ projectId: string; familyId: string } | null>(null)
  const latest = useRef({ run, runLabelled, openDialog, document, documentId })
  latest.current = { run, runLabelled, openDialog, document, documentId }

  useEffect(
    () =>
      onWorkbookConditionRequest((request) => {
        const say = (refusal: string | null) => refusal && toast.error(refusal)
        switch (request.kind) {
          case 'new':
            return latest.current.openDialog({ mode: 'new', folderId: request.familyId ?? null })
          case 'duplicate': {
            const { document: current, run: runNow } = latest.current
            let added = ''
            const refusal = runNow(
              duplicateConditionMutation(request.conditionId, { onAdded: (id) => (added = id) }),
            )
            say(refusal)
            const kind = current?.records.measurementTypes.find(
              (type) => type.id === request.conditionId,
            )?.kind
            // The copy is the one its tool opens on (`measure-type-memory.ts`).
            if (!refusal && current && kind && added)
              appMeasureTypeMemory.write(current.documentId, kind, added)
            return
          }
          case 'edit-family':
            return latest.current.openDialog({ mode: 'family', folderId: request.familyId })
          case 'add-to-book':
            return setToBook(request)
          case 'new-family':
            return setNaming(request)
          case 'apply-template':
            return void requestTakeoffSetUp({ projectId: request.projectId, another: true })
        }
      }),
    [],
  )

  /** OK of the family's dialog: the family made, set up and filled; the refusal, else null. */
  const save = (request: NewFamily, name: string, family: PdfConditionFamily): string | null => {
    const { document: open, documentId: openId } = latest.current
    const held = new Set(open?.records.measurementTypes.map((type) => type.id) ?? [])
    const here = request.conditions.filter(({ conditionId }) => held.has(conditionId))
    const rest = request.conditions.filter(({ conditionId }) => !held.has(conditionId))
    let familyId: string | null = null
    let moved: FamilyMoveReport[] = []
    const refusal = latest.current.runLabelled(
      newFamilyWithConditionsMutation(
        name,
        family,
        here.map(({ conditionId }) => conditionId),
        {
          onAdded: (id) => {
            familyId = id
          },
          onMoved: (list) => {
            moved = list
          },
        },
      ),
      NEW_FAMILY_LABEL,
    )
    if (refusal) return refusal
    if (!familyId) return 'The family could not be made.'
    const made: string = familyId
    // A project's Sheets tab is no file: Edit › Undo there holds the step.
    const undo: TakeoffUndoTarget[] =
      openId && !projectOfSheetsTab(openId)
        ? [{ kind: 'file', documentId: openId, label: NEW_FAMILY_LABEL, lifetime: 'until-reload' }]
        : []
    void moveTheRest(request, made, rest).then((others) => {
      const all = [...moved, ...others.moved]
      const text = movedText(all, others.refused, name) || `Made ${name}.`
      if (request.onDone) return request.onDone([...undo, ...others.undo], text)
      if (others.refused[0]) toast.error(others.refused[0].message)
      toast.success(all.length ? `Moved to ${name}.` : `Made ${name}.`)
    })
    return null
  }

  const next = (request: NewFamily, name: string) => {
    setNaming(null)
    // The id is the page's key only: nothing is made before OK.
    openDialog({
      mode: 'family',
      folderId: `new-family:${globalThis.crypto.randomUUID()}`,
      create: { name, save: (family) => save(request, name, family) },
    })
  }

  return (
    <>
      {naming && (
        <SetNameDialog
          title="New family"
          description={
            PDF_ONLY
              ? 'A family for this project. Nothing is made until OK.'
              : 'A family for this project only. Next, give it what prices it, or leave that for later. Nothing is made until OK. It can go to the book later.'
          }
          label="Family name"
          initial=""
          submitLabel="Next"
          onSubmit={(name) => next(naming, name)}
          onCancel={() => setNaming(null)}
        />
      )}
      {toBook && (
        <AddFamilyToBookDialog
          folderId={toBook.familyId}
          projectId={toBook.projectId}
          onClose={() => setToBook(null)}
        />
      )}
    </>
  )
}
