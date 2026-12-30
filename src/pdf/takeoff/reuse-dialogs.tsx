/**
 * Reusing conditions: the dialogs behind the Takeoff header menu, the folder menu and the Takeoff
 * menu.
 *
 * - **Import conditions…** and **New from template ▸**: a source (another PDF of the library, an
 *   `.auxx` file, a condition template), a tree of its folders and conditions with checkboxes, and
 *   Skip or Rename for names this PDF already uses; Import is one undo step
 *   (`importConditionsMutation`).
 * - **Save folder as template…** / **Save all as template…**: the Save as template dialog with only
 *   Conditions ticked; Default conditions included (T4).
 * - **Conditions for new PDFs…**: None or a template: the library's default for new PDFs.
 */
import { useEffect, useMemo, useState } from 'react'
import type { LibraryEntry } from '../../persistence/library-entry'
import { Button } from '../../ui/components/button'
import { Checkbox } from '../../ui/components/checkbox'
import { Label } from '../../ui/components/label'
import { RadioGroup, RadioGroupItem } from '../../ui/components/radio-group'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '../../ui/components/select'
import {
  type ConditionClash,
  conditionImportClashes,
  conditionImportSummary,
  importConditionsMutation,
} from '../commands/takeoff-import'
import type { PdfRunCommand } from '../inspector/run-command'
import type { PdfDocument } from '../model/document'
import { CONDITION_KIND_NAMES, conditionKindOf } from '../model/takeoff'
import { conditionSetOf, conditionSetRecords, type PdfConditionSet } from '../model/takeoff-set'
import { takeoffFolderSubtree, takeoffTreeRows } from '../model/takeoff-tree'
import { PdfDialog, PdfDialogActions, PdfDialogBody } from '../settings/dialog-parts'
import { asConditionTemplate } from '../template/model'
import { SaveTemplateDialog } from '../template/save-template-dialog'
import { isStarterTemplateId } from '../template/starters'
import { type PdfTemplateStore, usePdfTemplates } from '../template/store'

/** Which reuse dialog is open. */
export type ConditionReuseRequest =
  | { kind: 'import'; templateId?: string }
  | { kind: 'save-template'; folderId: string | null }
  | { kind: 'new-pdfs' }

type DocumentRead = { document: PdfDocument } | { refusal: string }

/** Where Import conditions… reads other documents from (the session and the platform). */
export interface ConditionImportSources {
  /** The library's entries (PDFs outside Trash are offered). */
  listLibrary(): Promise<readonly LibraryEntry[]>
  readLibrary(id: string): Promise<DocumentRead>
  readAuxx(bytes: Uint8Array): Promise<DocumentRead>
  /** Picks an `.auxx` file; null when cancelled. */
  pickAuxx(): Promise<File | null>
}

export interface ConditionReuseDialogsProps {
  request: ConditionReuseRequest | null
  onClose: () => void
  /** The active tab's document; Conditions for new PDFs… opens without one. */
  document: PdfDocument | null
  run: PdfRunCommand
  /** The library's templates. */
  templates: PdfTemplateStore
  sources: ConditionImportSources
  /** A message after an import or a save (a toast). */
  onDone: (message: string) => void
}

export function ConditionReuseDialogs(props: ConditionReuseDialogsProps) {
  const { request } = props
  if (!request) return null
  if (request.kind === 'new-pdfs') return <NewPdfsDialog {...props} />
  const document = props.document
  if (!document) return null
  if (request.kind === 'import')
    return (
      <ImportDialog
        key={`import:${request.templateId ?? ''}`}
        {...props}
        document={document}
        request={request}
      />
    )
  return (
    <SaveConditionsAsTemplate
      key={`save:${request.folderId}`}
      {...props}
      document={document}
      request={request}
    />
  )
}

/** The library's templates with a Conditions section, as condition templates (TO-4's pickers). */
function useConditionTemplates(store: PdfTemplateStore) {
  const list = usePdfTemplates(store)
  const conditionTemplates = useMemo(
    () => list.templates.flatMap((template) => asConditionTemplate(template) ?? []),
    [list.templates],
  )
  return { conditionTemplates, defaultId: list.defaultId, starters: list.starters }
}

const AUXX_SOURCE = 'auxx'
const sourceKey = {
  library: (id: string) => `library:${id}`,
  template: (id: string) => `template:${id}`,
}

function ImportDialog({
  request,
  onClose,
  document,
  run,
  templates,
  sources,
  onDone,
}: ConditionReuseDialogsProps & {
  document: PdfDocument
  request: { kind: 'import'; templateId?: string }
}) {
  const chest = useConditionTemplates(templates)
  const [entries, setEntries] = useState<readonly LibraryEntry[]>([])
  const [source, setSource] = useState<string>(
    request.templateId ? sourceKey.template(request.templateId) : '',
  )
  const [auxxName, setAuxxName] = useState<string | null>(null)
  const [set, setSet] = useState<PdfConditionSet | null>(null)
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set())
  const [clash, setClash] = useState<ConditionClash>('skip')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let current = true
    void sources.listLibrary().then(
      (list) => {
        if (current)
          setEntries(
            list.filter(
              (entry) => entry.kind === 'pdf' && !entry.trashed && entry.id !== document.documentId,
            ),
          )
      },
      () => {},
    )
    return () => {
      current = false
    }
  }, [sources, document.documentId])

  const take = (next: PdfConditionSet | null, refusal: string | null = null) => {
    setSet(next)
    setError(refusal)
    setChecked(
      new Set(next ? [...next.folders.map((f) => f.id), ...next.conditions.map((c) => c.id)] : []),
    )
  }

  // A template is read at once; a library PDF when chosen.
  useEffect(() => {
    let current = true
    if (source.startsWith('template:')) {
      const template = chest.conditionTemplates.find((t) => sourceKey.template(t.id) === source)
      take(template ?? null, template ? null : 'The template is no longer in the library.')
    } else if (source.startsWith('library:')) {
      const id = source.slice('library:'.length)
      void sources.readLibrary(id).then((read) => {
        if (!current) return
        if ('refusal' in read) take(null, read.refusal)
        else take(conditionSetOf(read.document.records))
      })
    }
    return () => {
      current = false
    }
  }, [source, chest.conditionTemplates, sources])

  const chooseAuxx = async () => {
    const file = await sources.pickAuxx()
    if (!file) return
    const read = await sources.readAuxx(new Uint8Array(await file.arrayBuffer()))
    setSource(AUXX_SOURCE)
    setAuxxName(file.name)
    if ('refusal' in read) take(null, read.refusal)
    else take(conditionSetOf(read.document.records))
  }

  const rows = useMemo(() => (set ? takeoffTreeRows(conditionSetRecords(set)) : []), [set])
  /** A folder's state: every item under it checked, some, or none (an empty folder: itself). */
  const folderState = (id: string): boolean | 'indeterminate' => {
    if (!set) return false
    const subtree = takeoffFolderSubtree(set.folders, id)
    const inside = [
      ...set.folders.filter((f) => f.id !== id && subtree.has(f.id)).map((f) => f.id),
      ...set.conditions.filter((c) => c.folderId && subtree.has(c.folderId)).map((c) => c.id),
    ]
    if (!inside.length) return checked.has(id)
    const count = inside.filter((item) => checked.has(item)).length
    return count === inside.length ? true : count ? 'indeterminate' : false
  }
  const toggle = (id: string, folder: boolean, on: boolean) => {
    if (!set) return
    const next = new Set(checked)
    const ids = folder
      ? (() => {
          const subtree = takeoffFolderSubtree(set.folders, id)
          return [
            ...subtree,
            ...set.conditions.filter((c) => c.folderId && subtree.has(c.folderId)).map((c) => c.id),
          ]
        })()
      : [id]
    for (const item of ids) {
      if (on) next.add(item)
      else next.delete(item)
    }
    setChecked(next)
  }
  const choice = {
    folderIds: new Set(set?.folders.filter((f) => folderState(f.id) === true).map((f) => f.id)),
    conditionIds: new Set(set?.conditions.filter((c) => checked.has(c.id)).map((c) => c.id)),
  }
  const clashes = set ? conditionImportClashes(document.records, set, choice) : 0
  const nothing = !choice.folderIds.size && !choice.conditionIds.size

  const submit = () => {
    if (!set) return
    let summary = ''
    const refusal = run(
      importConditionsMutation(set, choice, clash, {
        onResult: (result) => (summary = conditionImportSummary(result)),
      }),
    )
    if (refusal) {
      setError(refusal)
      return
    }
    onDone(summary)
    onClose()
  }

  const template = request.templateId
    ? chest.conditionTemplates.find((t) => t.id === request.templateId)
    : null
  return (
    <PdfDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={template ? 'New from template' : 'Import conditions'}
      description="Copy families and conditions from another PDF or a template into this PDF. Objects are never copied."
      size="sm"
    >
      <PdfDialogBody>
        <div className="flex flex-col gap-1.5">
          <Label className="text-xs">From</Label>
          <div className="flex items-center gap-2">
            <Select value={source} onValueChange={setSource}>
              <SelectTrigger size="sm" aria-label="Import from" className="min-w-0 flex-1">
                <SelectValue placeholder="Choose a PDF or a template" />
              </SelectTrigger>
              <SelectContent>
                {entries.map((entry) => (
                  <SelectItem key={entry.id} value={sourceKey.library(entry.id)}>
                    {entry.name}
                  </SelectItem>
                ))}
                {chest.conditionTemplates.map((t) => (
                  <SelectItem key={t.id} value={sourceKey.template(t.id)}>
                    Template: {t.name}
                  </SelectItem>
                ))}
                {auxxName && <SelectItem value={AUXX_SOURCE}>{auxxName}</SelectItem>}
              </SelectContent>
            </Select>
            <Button variant="outline" size="sm" onClick={() => void chooseAuxx()}>
              .auxx file…
            </Button>
          </div>
        </div>
        {set && !rows.length && (
          <p className="muted text-xs">This source has no conditions of its own.</p>
        )}
        {rows.length > 0 && (
          <div
            className="flex max-h-72 flex-col gap-0.5 overflow-auto rounded-md border p-1"
            role="tree"
            aria-label="Conditions to import"
          >
            {rows.map((row) => {
              const folder = row.kind === 'folder'
              const state = folder ? folderState(row.id) : checked.has(row.id)
              const label = folder
                ? row.name
                : `${row.name} (${CONDITION_KIND_NAMES[conditionKindOf(row.type.kind)]})`
              return (
                <label
                  key={`${row.kind}:${row.id}`}
                  className="flex items-center gap-2 rounded px-1 py-0.5 text-xs hover:bg-accent"
                  style={{ paddingLeft: `${0.25 + row.depth * 1}rem` }}
                  role="treeitem"
                  aria-selected={state === true}
                  data-import-row={row.name}
                >
                  <Checkbox
                    checked={state}
                    aria-label={`${folder ? 'Family' : 'Condition'} ${row.name}`}
                    onCheckedChange={(value) => toggle(row.id, folder, value === true)}
                  />
                  <span className={folder ? 'font-medium' : undefined}>{label}</span>
                </label>
              )
            })}
          </div>
        )}
        {clashes > 0 && (
          <div className="flex flex-col gap-1.5">
            <p className="text-xs">
              {clashes === 1
                ? 'One chosen condition has a name this PDF already uses.'
                : `${clashes} chosen conditions have names this PDF already uses.`}
            </p>
            <RadioGroup
              value={clash}
              onValueChange={(value) => setClash(value as ConditionClash)}
              className="flex gap-4"
              aria-label="Names already used"
            >
              {(['skip', 'rename'] as const).map((value) => (
                <Label key={value} className="flex items-center gap-1.5 text-xs font-normal">
                  <RadioGroupItem value={value} aria-label={value === 'skip' ? 'Skip' : 'Rename'} />
                  {value === 'skip' ? 'Skip' : 'Rename ("Name (2)")'}
                </Label>
              ))}
            </RadioGroup>
          </div>
        )}
      </PdfDialogBody>
      <PdfDialogActions
        error={error}
        onCancel={onClose}
        submitLabel="Import"
        submitDisabled={!set || nothing}
        onSubmit={submit}
      />
    </PdfDialog>
  )
}

/**
 * Save folder / all as template…: the Save as template dialog with only Conditions ticked; a folder
 * saves that folder only. Names may repeat: nothing is replaced by its name.
 */
function SaveConditionsAsTemplate({
  request,
  onClose,
  document,
  templates,
  onDone,
}: ConditionReuseDialogsProps & {
  document: PdfDocument
  request: { kind: 'save-template'; folderId: string | null }
}) {
  return (
    <SaveTemplateDialog
      request={{ conditionsOnly: true, folderId: request.folderId }}
      document={document}
      templates={templates}
      onClose={onClose}
      onDone={onDone}
    />
  )
}

const NONE = 'none'

function NewPdfsDialog({ onClose, templates }: ConditionReuseDialogsProps) {
  const chest = useConditionTemplates(templates)
  const known = chest.conditionTemplates.some((t) => t.id === chest.defaultId)
  const [value, setValue] = useState(known ? chest.defaultId! : NONE)
  const [error, setError] = useState<string | null>(null)
  const submit = async () => {
    try {
      await templates.setDefault(value === NONE ? null : value)
      onClose()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The choice could not be saved.')
    }
  }
  return (
    <PdfDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="Conditions for new PDFs"
      description="The template every PDF created in the library starts from."
      size="xs"
    >
      <PdfDialogBody>
        <p className="muted text-xs">
          A PDF created in the library (from a file, images or blank pages) starts from the
          template; opened PDFs and imported backups are left as they are. Templates are saved from
          the Takeoff section's menus.
        </p>
        <div className="flex flex-col gap-1.5">
          <Label className="text-xs">Template</Label>
          <Select value={value} onValueChange={setValue}>
            <SelectTrigger size="sm" aria-label="Conditions for new PDFs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>None</SelectItem>
              {chest.conditionTemplates.map((t) => (
                <SelectItem key={t.id} value={t.id}>
                  {t.name}
                </SelectItem>
              ))}
              {chest.starters.length > 0 && (
                <SelectGroup>
                  <SelectLabel>Starters</SelectLabel>
                  {chest.starters.map((t) => (
                    <SelectItem key={t.documentId} value={t.documentId}>
                      {t.name}
                    </SelectItem>
                  ))}
                </SelectGroup>
              )}
            </SelectContent>
          </Select>
          {isStarterTemplateId(value) && (
            <p className="muted text-xs">Saved as a copy in your templates, which you can edit.</p>
          )}
        </div>
      </PdfDialogBody>
      <PdfDialogActions
        error={error}
        onCancel={onClose}
        submitLabel="Save"
        onSubmit={() => void submit()}
      />
    </PdfDialog>
  )
}
