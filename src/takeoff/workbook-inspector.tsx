/**
 * The workbook's Inspector: what `useWorkbookInspection` holds, in the PDF app's Inspector through
 * its `board` slot. A condition with its family, a family's setup, a work item. No Priced by row
 * and no tab's assemblies: what prices a row is its work items'.
 *
 * A template family is edited here as a draft of the book's template, on the book's own editor
 * (`FamilySetupPane`), and goes to the book as one change from the foot: saved by an editor, sent
 * as a change request by anyone else (ED8). The project follows what is saved at once, and the
 * message says what moved; an Issued bid keeps it in its Source changes (WB73). A family with no
 * book behind it is the project's: the app's dialog edits it, and Add to the book takes it across
 * (WB23).
 */
import { type ReactNode, useCallback, useEffect, useMemo, useState } from 'react'
import { PDF_ONLY } from '../config/app-edition'
import { Button } from '../ui/components/button'
import { Notice } from '../ui/components/notice'
import { OverrideDot } from '../ui/components/override-dot'
import { toast } from '../ui/components/sonner'
import { FamilyPicker } from '../ui/family-picker'
import { FieldPanelRow } from '../ui/field-panel'
import { InspectorSection } from '../ui/inspector-section'
import type { EstimateBookEditing } from '../shell/estimate-link'
import { formatLength, parseLength } from '../units/length'
import { bookFollowText } from './bid-reach'
import type { TakeoffBookTemplate } from './contract/template'
import { familyChain, familyChangeBetween, type TemplateEdit } from './contract/template-edits'
import type { TemplateBookTable } from './contract/work-item-edits'
import { familyPickerFamilies } from './family-label'
import { FamilySetupPane } from './family-setup-pane'
import type { TakeoffConditionFacts, TakeoffFamilyChoice, TakeoffFamilyFacts } from './reader'
import { openTakeoffTemplate } from './contract/template-link'
import {
  requestWorkbookCondition,
  requestWorkbookMove,
  requestWorkbookSizes,
  setWorkbookInspection,
  useWorkbookInspection,
  type WorkbookInspection,
} from './workbook-selection'
import { type TakeoffWorkbookPorts } from './workbook-ports'
import { useWorkbookPorts } from './use-workbook-ports'
import { WorkItemPanel } from './work-item-panel'

/** The `board` slot's shape (`BoardInspectorView`), which `src/takeoff` does not import. */
export interface WorkbookInspectorView {
  title: string
  headerContent?: ReactNode
  content: ReactNode
}

const NEW_FAMILY = '__new-family'

/** `read`'s answer for `key`, asked again when the takeoff moves; a refusal comes as text. */
function useRead<T>(
  ports: TakeoffWorkbookPorts | null,
  projectId: string,
  key: string,
  read: (ports: TakeoffWorkbookPorts) => Promise<T | { refusal: string }>,
) {
  const [answer, setAnswer] = useState<{ key: string; value: T | string } | null>(null)
  useEffect(() => {
    if (!ports) return
    let current = true
    const ask = () =>
      void read(ports).then((value) => {
        if (!current) return
        const refused =
          value && typeof value === 'object' && 'refusal' in value ? value.refusal : null
        setAnswer({ key, value: refused ?? (value as T) })
      })
    const stop = ports.reader.subscribe(projectId, ask)
    ask()
    return () => {
      current = false
      stop()
    }
  }, [ports, projectId, key])
  return answer?.key === key ? answer.value : null
}

const Read = ({ children }: { children: ReactNode }) => (
  <output className="block truncate">{children}</output>
)

const Refused = ({ text }: { text: string }) => (
  <div className="p-3">
    <Notice layout="box">{text}</Notice>
  </div>
)

/** A length saved in mm reads as a length; the rest as typed; none, where it comes from. */
const inputText = ({ kind, value, from }: TakeoffConditionFacts['inputs'][number]) =>
  value === undefined
    ? from
    : kind === 'length' && typeof value === 'number'
      ? showLength(value)
      : String(value)

/** WB77, WB80: what a condition lacks, and what its name reads, nothing counted until confirmed. */
function BlankSizes({
  facts,
  conditions,
  family,
}: {
  facts: TakeoffConditionFacts
  conditions: { scopeId: string; conditionId: string }
  /** The family's conditions whose names read a size, this one among them. */
  family: readonly { scopeId: string; conditionId: string }[]
}) {
  const { blankSizes, nameSizes } = facts
  if (!blankSizes.length) return null
  const accept = (list: readonly { scopeId: string; conditionId: string }[]) =>
    requestWorkbookSizes({ conditions: list, action: { kind: 'accept-name' } })
  return (
    <InspectorSection title="Needs attention" collapsible={false} fieldPanel={false}>
      <div className="flex flex-col gap-2 px-3 text-sm" data-workbook-blank-sizes="">
        <Notice layout="box">{`No ${blankSizes.join(', ')}, so no volume.`}</Notice>
        {nameSizes ? (
          <>
            <p data-workbook-name-size={nameSizes.text}>
              {`The name reads ${nameSizes.text}: ${nameSizes.sizes
                .map(({ name, mm }) => `${name} ${showLength(mm)}`)
                .join(', ')}. Nothing counts until it is confirmed.`}
            </p>
            <div className="flex flex-wrap gap-1">
              <Button size="xs" variant="default" onClick={() => accept([conditions])}>
                Use this size
              </Button>
              {family.length > 1 ? (
                <Button size="xs" onClick={() => accept(family)}>
                  {`Use the names' sizes for ${family.length} conditions`}
                </Button>
              ) : null}
            </div>
          </>
        ) : null}
      </div>
    </InspectorSection>
  )
}

function ConditionView({
  ports,
  held,
}: {
  ports: TakeoffWorkbookPorts
  held: Extract<WorkbookInspection, { kind: 'condition' }>
}) {
  const { projectId, scopeId, conditionId } = held
  const facts = useRead<TakeoffConditionFacts>(ports, projectId, `${scopeId}:${conditionId}`, (p) =>
    p.reader.conditionFacts(projectId, scopeId, conditionId),
  )
  const choices = useRead<readonly TakeoffFamilyChoice[]>(ports, projectId, 'choices', (p) =>
    p.reader.familyChoices(projectId),
  )
  const familyId = typeof facts === 'object' ? facts?.family?.id : undefined
  const familyFacts = useRead<TakeoffFamilyFacts | null>(
    ports,
    projectId,
    `family:${familyId ?? ''}`,
    (p) => (familyId ? p.reader.familyFacts(projectId, familyId) : Promise.resolve(null)),
  )
  if (typeof facts === 'string') return <Refused text={facts} />
  if (!facts) return null
  const families = typeof choices === 'string' || !choices ? [] : choices
  const pick = (id: string) => {
    if (id === NEW_FAMILY)
      requestWorkbookCondition({
        kind: 'new-family',
        projectId,
        conditions: [{ scopeId, conditionId }],
      })
    else if (id !== facts.family?.id) requestWorkbookMove({ scopeId, conditionId, familyId: id })
  }
  return (
    <div data-workbook-inspector="condition">
      <InspectorSection title={facts.name} collapsible={false}>
        <FieldPanelRow title="Objects">
          <Read>{facts.objects}</Read>
        </FieldPanelRow>
        <FieldPanelRow title="Family">
          {facts.seeded ? (
            <Read>A Default stays out of families</Read>
          ) : (
            <FamilyPicker
              aria-label="Family"
              look="bar"
              className="w-full"
              families={familyPickerFamilies(families)}
              value={facts.family?.id ?? ''}
              placeholder={facts.family?.name ?? 'No family'}
              onValueChange={pick}
              actions={[
                { label: 'New family, this project only…', onSelect: () => pick(NEW_FAMILY) },
              ]}
            />
          )}
        </FieldPanelRow>
      </InspectorSection>
      <BlankSizes
        facts={facts}
        conditions={{ scopeId, conditionId }}
        family={familyFacts && typeof familyFacts === 'object' ? familyFacts.nameSizes : []}
      />
      {facts.inputs.length ? (
        <InspectorSection title="Inputs" collapsible={false}>
          {facts.inputs.map((input) => (
            <FieldPanelRow key={input.id} title={input.name} description={input.from}>
              <div className="flex min-w-0 items-center gap-1">
                {input.overFamily ? (
                  <OverrideDot
                    state="all"
                    label={input.name}
                    from="family"
                    onReset={() =>
                      requestWorkbookSizes({
                        conditions: [{ scopeId, conditionId }],
                        action: { kind: 'reset', fieldId: input.id },
                      })
                    }
                  />
                ) : null}
                <Read>{inputText(input)}</Read>
              </div>
            </FieldPanelRow>
          ))}
        </InspectorSection>
      ) : null}
      <div className="flex flex-wrap gap-1 p-3">
        {!facts.seeded && (
          <Button size="xs" onClick={() => requestWorkbookMove({ scopeId, conditionId })}>
            Move to family…
          </Button>
        )}
        {facts.family && (
          <Button
            size="xs"
            data-workbook-edit-family=""
            onClick={() =>
              setWorkbookInspection({
                kind: 'family',
                projectId,
                familyId: facts.family!.id,
                name: facts.family!.name,
              })
            }
          >
            Edit family
          </Button>
        )}
      </div>
    </div>
  )
}

const areaUnit = { unit: 'ft²', mm2: 92903.04 }
const showLength = (mm: number) => formatLength(mm, 'imperial', { imperialDenominator: 16 })
const readLength = (text: string) => {
  const parsed = parseLength(text, 'ft')
  return parsed.ok ? parsed.millimeters : null
}

/**
 * A work item's Split lines by naming a set the family does not use: its lines would all be (No
 * value).
 */
function LinesByNotUsed({ names }: { names: readonly string[] }) {
  return (
    <p
      className="text-xs text-[var(--severity-warning-fg)]"
      data-workbook-lines-by-not-used=""
    >{`A work item splits its lines by ${names.join(', ')}, which this family does not use.`}</p>
  )
}

/** A template family as a draft of its book's template, with the foot's Save. */
function TemplateFamilyView({
  ports,
  projectId,
  link,
}: {
  ports: TakeoffWorkbookPorts
  projectId: string
  link: NonNullable<TakeoffFamilyFacts['link']>
}) {
  const { bookId, templateId } = link
  const [book, setBook] = useState<TakeoffBookTemplate | null>(null)
  const [editing, setEditing] = useState<EstimateBookEditing | null>(null)
  const [draft, setDraft] = useState<TakeoffBookTemplate['template'] | null>(null)
  const [refusal, setRefusal] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => {
    void Promise.all([ports.book.template(bookId), ports.book.editing(bookId)]).then(
      ([template, access]) => {
        setBook(template)
        setEditing(access)
        setDraft(template?.template ?? null)
      },
    )
  }, [ports, bookId])
  useEffect(load, [load])
  const before = book ? familyChain(book.template, templateId).at(-1) : undefined
  const family = draft ? familyChain(draft, templateId).at(-1) : undefined
  const change = useMemo(
    () => (before && family ? familyChangeBetween(before, family) : null),
    [before, family],
  )
  if (!book || !draft) return null
  if (!family || !before) return <Refused text="This family is no longer in the book's template." />
  const commit = (edit: TemplateEdit) => {
    try {
      setDraft(edit(draft))
      setRefusal(null)
      return null
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error)
      setRefusal(text)
      return text
    }
  }
  const save = async () => {
    if (!change) return
    setBusy(true)
    const outcome = await ports.book.changeFamily(projectId, bookId, change)
    setBusy(false)
    if ('refusal' in outcome) return setRefusal(outcome.refusal)
    if (outcome.status === 'requested')
      toast.success(
        `Change request sent to the editors of ${outcome.bookName}. The book is unchanged.`,
      )
    else
      (outcome.follow?.refusal ? toast.warning : toast.success)(
        `Saved to ${outcome.bookName}. ${bookFollowText(outcome.follow)}`,
      )
    ports.reader.booksMoved(projectId)
    load()
  }
  // A family holds no pricing, so no Lines by here (a work item's Split lines by is the work item
  // panel's).
  const requests = !!editing?.requestsOnly
  return (
    <>
      <FamilySetupPane
        template={draft}
        family={family}
        commit={(edit) => commit(edit)}
        formatLength={showLength}
        parseLength={readLength}
        areaUnit={areaUnit}
      />
      <div
        className="sticky bottom-0 flex flex-col gap-1 border-t bg-background p-3 text-xs"
        data-workbook-book-foot=""
      >
        <p className="text-muted-foreground">
          {`${book.bookName}, company-wide. This project follows what is saved; a Frozen estimate keeps it in Source changes.`}
        </p>
        {refusal ? <p className="text-destructive">{refusal}</p> : null}
        <div className="flex gap-1">
          <Button
            size="xs"
            variant="default"
            disabled={!change || busy}
            data-workbook-book-save=""
            onClick={() => void save()}
          >
            {requests ? 'Send change request' : 'Save to the book'}
          </Button>
          {change ? (
            <Button
              size="xs"
              variant="ghost"
              onClick={() => {
                setDraft(book.template)
                setRefusal(null)
              }}
            >
              Discard
            </Button>
          ) : null}
        </div>
      </div>
    </>
  )
}

function FamilyView({
  ports,
  held,
}: {
  ports: TakeoffWorkbookPorts
  held: Extract<WorkbookInspection, { kind: 'family' }>
}) {
  const { projectId, familyId } = held
  const facts = useRead<TakeoffFamilyFacts>(ports, projectId, familyId, (p) =>
    p.reader.familyFacts(projectId, familyId),
  )
  if (typeof facts === 'string') return <Refused text={facts} />
  if (!facts) return null
  return (
    <div data-workbook-inspector="family">
      <InspectorSection title={facts.name} collapsible={false}>
        <FieldPanelRow title="Conditions">
          <Read>{facts.conditions}</Read>
        </FieldPanelRow>
      </InspectorSection>
      {facts.linesByNotUsed?.length ? (
        <div className="px-3 text-sm">
          <LinesByNotUsed names={facts.linesByNotUsed} />
        </div>
      ) : null}
      {facts.nameSizes.length ? (
        <InspectorSection title="Sizes in names" collapsible={false} fieldPanel={false}>
          <div className="flex flex-col gap-2 px-3 text-sm" data-workbook-family-name-sizes="">
            <ul className="flex flex-col gap-1">
              {facts.nameSizes.map(({ conditionId, name, text }) => (
                <li key={conditionId} className="min-w-0 truncate">
                  {`${name}: ${text}`}
                </li>
              ))}
            </ul>
            <p className="text-xs text-muted-foreground">Nothing counts until it is confirmed.</p>
            <div>
              <Button
                size="xs"
                variant="default"
                onClick={() =>
                  requestWorkbookSizes({
                    conditions: facts.nameSizes,
                    action: { kind: 'accept-name' },
                  })
                }
              >
                {`Use the names' sizes for ${facts.nameSizes.length} ${facts.nameSizes.length === 1 ? 'condition' : 'conditions'}`}
              </Button>
            </div>
          </div>
        </InspectorSection>
      ) : null}
      {facts.tab ? (
        <p className="p-3 text-xs text-muted-foreground">
          A tab of the template: its families hold the setup.
        </p>
      ) : facts.link ? (
        <TemplateFamilyView
          key={facts.link.templateId}
          ports={ports}
          projectId={projectId}
          link={facts.link}
        />
      ) : (
        <div className="flex flex-col gap-1 p-3 text-xs" data-workbook-book-foot="">
          {!PDF_ONLY && (
            <p className="text-muted-foreground">Project only: changes stay on this project.</p>
          )}
          <div className="flex gap-1">
            <Button
              size="xs"
              onClick={() => requestWorkbookCondition({ kind: 'edit-family', projectId, familyId })}
            >
              Edit family…
            </Button>
            {facts.setUp && !PDF_ONLY ? (
              <Button
                size="xs"
                data-workbook-add-to-book=""
                onClick={() =>
                  requestWorkbookCondition({ kind: 'add-to-book', projectId, familyId })
                }
              >
                Add to the book…
              </Button>
            ) : null}
          </div>
        </div>
      )}
    </div>
  )
}

/**
 * workbook-to-estimate.md, `WE-1c`: a work item of the book's template, in the panel the cost book's
 * Takeoff template tab shows too. Each change is one edit of the book (WB71): saved by an editor,
 * then accepted for this project in one step of its history (WE44: the fields the edit touched, with
 * the families' changes WB73 follows; `TakeoffBookPort.editTemplate`), while other projects on the
 * book are offered it (F15); or sent as a change request (ED8), which changes nothing yet, on the
 * book or the project. The book's own edit has no undo from the workbook; the project's accept is
 * undone as any accept is (Project settings › Cost books), which leaves the change offered again.
 */
function WorkItemView({
  ports,
  held,
}: {
  ports: TakeoffWorkbookPorts
  held: Extract<WorkbookInspection, { kind: 'workItem' }>
}) {
  const { projectId, bookId, groupId } = held
  const [book, setBook] = useState<TakeoffBookTemplate | null | undefined>(undefined)
  const [editing, setEditing] = useState<EstimateBookEditing | null>(null)
  // WE44: the last save reached the book but this project did not take it.
  const [followNotice, setFollowNotice] = useState<string | null>(null)
  const load = useCallback(() => {
    void Promise.all([
      ports.book.template(bookId).catch(() => null),
      ports.book.editing(bookId).catch(() => null),
    ]).then(([template, access]) => {
      setBook(template)
      setEditing(access)
    })
  }, [ports, bookId])
  useEffect(load, [load])
  if (book === undefined) return null
  const group = book?.template.groups.find((entry) => entry.id === groupId)
  if (!book || !group) return <Refused text="This tab is no longer in the book's template." />
  const commit = async (edit: TemplateEdit, label: string) => {
    const answer = await ports.book
      .editTemplate(projectId, bookId, edit, `${group.name}: ${label}`)
      .catch((error: unknown) => ({
        refusal: error instanceof Error ? error.message : 'That cost book could not be saved.',
      }))
    if ('refusal' in answer) return answer.refusal
    if (answer.status === 'requested')
      toast.success(
        `Sent to the editors of ${answer.bookName} as a request. The book is unchanged.`,
      )
    setFollowNotice(answer.status === 'changed' ? followFailedText(answer) : null)
    ports.reader.booksMoved(projectId)
    load()
    return null
  }
  // A table of the book saved from the panel, as the panel's other edits land.
  const saveTable = ports.book.saveTable
    ? async (table: TemplateBookTable, label: string, edit?: TemplateEdit) => {
        const answer = await ports.book.saveTable!(
          projectId,
          bookId,
          table,
          edit,
          `${group.name}: ${label}`,
        ).catch((error: unknown) => ({
          refusal: error instanceof Error ? error.message : 'That cost book could not be saved.',
        }))
        if ('refusal' in answer) return answer.refusal
        if (answer.status === 'requested')
          toast.success(
            `Sent to the editors of ${answer.bookName} as a request. The book is unchanged.`,
          )
        setFollowNotice(answer.status === 'changed' ? followFailedText(answer) : null)
        ports.reader.booksMoved(projectId)
        load()
        return null
      }
    : undefined
  return (
    <div data-workbook-inspector="work-item">
      <WorkItemPanel
        template={book.template}
        group={group}
        fieldId={held.fieldId}
        records={editing?.records ?? []}
        tables={editing?.tables ?? []}
        rows={held.rows ?? []}
        readOnly={editing ? null : 'That cost book could not be read.'}
        commit={commit}
        {...(saveTable && editing ? { saveTable } : {})}
        onAdded={(fieldId, name) => setWorkbookInspection({ ...held, fieldId, name, rows: [] })}
        onCancel={() => setWorkbookInspection(null)}
        onOpenCostBook={() => openTakeoffTemplate(bookId)}
        followNotice={followNotice}
      />
    </div>
  )
}

/**
 * WE44: what the work item panel says when a save reached the book and this project's follow did
 * not take it; null when it did.
 */
export function followFailedText(answer: {
  bookName: string
  follow?: { refusal?: string } | undefined
}): string | null {
  const reason = answer.follow?.refusal
  if (!reason) return null
  const said = /[.!?]$/.test(reason.trim()) ? reason.trim() : `${reason.trim()}.`
  return `Saved to ${answer.bookName}, but this project has not taken the change: ${said} Accept it in Project settings › Cost books.`
}

const TITLES: Record<WorkbookInspection['kind'], string> = {
  condition: 'Condition',
  family: 'Family',
  workItem: 'Work item',
}

function WorkbookInspectorBody({ held }: { held: WorkbookInspection | null }) {
  const ports = useWorkbookPorts()
  if (!held || !ports)
    return (
      <p className="p-3 text-sm text-muted-foreground">Select a row, a family or a condition.</p>
    )
  if (held.kind === 'condition') return <ConditionView ports={ports} held={held} />
  if (held.kind === 'family') return <FamilyView key={held.familyId} ports={ports} held={held} />
  return <WorkItemView key={`${held.bookId}:${held.fieldId ?? 'new'}`} ports={ports} held={held} />
}

/** What the Inspector shows while the workbook is the active tile. */
export function useWorkbookInspectorView(): WorkbookInspectorView {
  const held = useWorkbookInspection()
  return {
    title: held ? TITLES[held.kind] : 'Takeoff',
    content: <WorkbookInspectorBody held={held} />,
  }
}
