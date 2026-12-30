/**
 * Save as template… and Update template…: one dialog with two modes, set by the command that opens
 * it. New template: a name (names may repeat), an optional description and a checkbox per section
 * with what the PDF has of it; Tool Chest sets list this browser's sets one by one. Update a
 * template: the same sections against a chosen template; the ticked sections replace that
 * template's own, after a confirmation that names them, the others stay.
 *
 * Opened from File › Save as template… / Update template…, the library's New template from PDF…
 * and Update from current PDF…, and the Takeoff panel's Save folder / all as template… (only
 * Conditions ticked; a folder saves that folder only, at the top level).
 */
import { useMemo, useState } from 'react'
import { Checkbox } from '../../ui/components/checkbox'
import { Section } from '../../ui/components/section'
import { Textarea } from '../../ui/components/textarea'
import { TreeRow } from '../../ui/components/tree-row'
import { FieldInputAdapter } from '../../ui/field-input-adapter'
import { FieldPanel, FieldPanelRow } from '../../ui/field-panel'
import { SaveInRow, useSaveIn } from '../../ui/save-in-row'
import { useConfirm } from '../../ui/hooks/use-confirm'
import { useCheckRange } from '../../ui/row-selection'
import type { PdfDocument } from '../model/document'
import { PdfDialog, PdfDialogActions, PdfDialogBody } from '../settings/dialog-parts'
import { useToolChest } from '../tool-chest/store'
import type { TemplateSectionName } from './model'
import {
  initialTemplateSections,
  sectionList,
  suggestedTemplateName,
  templateSectionSummaries,
  templateSectionsToSave,
  updateTemplateConfirmation,
} from './save'
import { type PdfTemplateStore, usePdfTemplates } from './store'

/** What opens the dialog. */
export interface TemplateSaveRequest {
  /** New template (default) or Update a template. */
  mode?: 'create' | 'update'
  /** Update: the template chosen first. */
  templateId?: string
  /** The Takeoff panel's shortcuts: only Conditions ticked. */
  conditionsOnly?: boolean
  /** Save folder as template…: that folder only. */
  folderId?: string | null
}

export interface SaveTemplateDialogProps {
  request: TemplateSaveRequest
  /** The PDF the sections are taken from. */
  document: PdfDocument
  templates: PdfTemplateStore
  onClose: () => void
  /** A message after the save (a toast). */
  onDone: (message: string) => void
}

export function SaveTemplateDialog({
  request,
  document,
  templates,
  onClose,
  onDone,
}: SaveTemplateDialogProps) {
  const list = usePdfTemplates(templates)
  const chest = useToolChest()
  const [confirm, ConfirmDialog] = useConfirm()
  const folder = request.folderId
    ? document.records.takeoffFolders.find((f) => f.id === request.folderId)
    : null
  const folderId = folder?.id ?? null
  const summaries = useMemo(
    () => templateSectionSummaries(document, chest.sets, { folderId }),
    [document, chest.sets, folderId],
  )
  const mode = request.mode ?? 'create'
  const [name, setName] = useState(() =>
    suggestedTemplateName(list.templates, folder?.name ?? document.name),
  )
  const [chosenId, setTemplateId] = useState(request.templateId ?? '')
  // The list may still be loading when the dialog opens: the first template once it is read.
  const templateId = chosenId || list.templates[0]?.documentId || ''
  const target = list.templates.find((t) => t.documentId === templateId) ?? null
  const [description, setDescription] = useState<string | null>(null)
  const shownDescription = description ?? (mode === 'update' ? (target?.description ?? '') : '')
  const [ticked, setTicked] = useState<ReadonlySet<TemplateSectionName>>(
    () => new Set(initialTemplateSections(summaries, request.conditionsOnly)),
  )
  const [setIds, setSetIds] = useState<ReadonlySet<string>>(new Set())
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [setsOpen, setSetsOpen] = useState(true)
  const desktopSaveIn = useSaveIn('template', name.trim())
  const saveIn = mode === 'create' ? desktopSaveIn : null

  // Tool Chest sets: the section is ticked while one set is.
  const sections: TemplateSectionName[] = [...ticked].filter((n) => n !== 'toolSets')
  if (setIds.size) sections.push('toolSets')
  const taken = templateSectionsToSave(document, chest.sets, {
    sections,
    toolSetIds: [...setIds],
    folderId,
  })
  // Shift-click ticks the rows between the last one ticked and it: sections, or the sets.
  const checkSections = useCheckRange(
    summaries.filter((summary) => summary.count > 0).map((summary) => summary.name),
  )
  const checkSets = useCheckRange(setsOpen ? chest.sets.map((set) => set.id) : [])
  const toggle = (names: readonly string[], on: boolean) => {
    if (names.includes('toolSets')) setSetIds(new Set(on ? chest.sets.map((set) => set.id) : []))
    const next = new Set(ticked)
    for (const name of names as TemplateSectionName[]) {
      if (name === 'toolSets') continue
      if (on) next.add(name)
      else next.delete(name)
    }
    setTicked(next)
  }
  // The header's checkbox: every section the PDF has something of.
  const offered = summaries.filter((summary) => summary.count > 0).map((summary) => summary.name)
  const included = offered.filter((name) => sections.includes(name)).length
  const toggleAll = (on: boolean) => {
    setTicked(new Set(on ? offered.filter((name) => name !== 'toolSets') : []))
    setSetIds(new Set(on && offered.includes('toolSets') ? chest.sets.map((set) => set.id) : []))
  }
  const toggleSet = (ids: readonly string[], on: boolean) => {
    const next = new Set(setIds)
    for (const id of ids) {
      if (on) next.add(id)
      else next.delete(id)
    }
    setSetIds(next)
  }

  const reason = !sections.length
    ? 'Tick at least one section.'
    : mode === 'create' && !name.trim()
      ? 'The template needs a name.'
      : mode === 'update' && !target
        ? 'Choose a template to update.'
        : null

  const submit = async () => {
    if (reason) return
    setError(null)
    if (mode === 'update' && target) {
      const accepted = await confirm({
        ...updateTemplateConfirmation(target, sections),
        confirmText: 'Update template',
      })
      if (accepted !== true) return
    }
    setSaving(true)
    try {
      if (mode === 'update' && target) {
        await templates.updateSections(target.documentId, taken.sections, {
          description: shownDescription,
        })
        onDone(`Updated ${sectionList(sections)} of the template ${target.name}.`)
      } else {
        const trimmed = shownDescription.trim()
        const created = await templates.create({
          name: name.trim(),
          ...(trimmed ? { description: trimmed } : {}),
          sections: taken.sections,
        })
        // Desktop: its `.auxx` is written in the Save in folder now.
        if (saveIn) await saveIn.create(created.documentId)
        onDone(`Saved the template ${name.trim()}.`)
      }
      onClose()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The template could not be saved.')
      setSaving(false)
    }
  }

  return (
    <>
      <PdfDialog
        open
        onOpenChange={(open) => !open && onClose()}
        title={mode === 'update' ? 'Update template' : 'Save as template'}
        description="Keep this PDF's setup as a template in the library, to start other PDFs from it."
        size="md"
      >
        <PdfDialogBody className="gap-0 p-0">
          <Section title="Template" collapsible={false}>
            <FieldPanel orientation="horizontal" defaultLabelWidth={90} className="px-1.5 py-0.5">
              {mode === 'create' ? (
                <FieldPanelRow title="Name">
                  <FieldInputAdapter
                    aria-label="Template name"
                    autoFocus
                    value={name}
                    disabled={saving}
                    onChange={(event) => setName(event.target.value)}
                    onFocus={(event) => event.target.select()}
                  />
                </FieldPanelRow>
              ) : (
                <FieldPanelRow title="Template">
                  <FieldInputAdapter
                    kind="select"
                    aria-label="Template to update"
                    value={templateId}
                    disabled={saving}
                    onValueChange={(id) => {
                      setTemplateId(id)
                      setDescription(null)
                    }}
                  >
                    {list.templates.map((t) => (
                      <option key={t.documentId} value={t.documentId}>
                        {t.name}
                      </option>
                    ))}
                  </FieldInputAdapter>
                </FieldPanelRow>
              )}
              <FieldPanelRow title="Description">
                <Textarea
                  variant="transparent"
                  className="h-14 shadow-none"
                  aria-label="Description (optional)"
                  placeholder="Optional"
                  value={shownDescription}
                  disabled={saving}
                  onChange={(event) => setDescription(event.target.value)}
                />
              </FieldPanelRow>
              <SaveInRow saveIn={saveIn} disabled={saving} />
            </FieldPanel>
            {mode === 'update' && !list.templates.length && list.loaded && (
              <p className="panel-empty">There are no templates in the library.</p>
            )}
          </Section>
          <Section
            title={mode === 'update' ? 'Sections to replace' : 'Sections'}
            icon={
              <Checkbox
                className="ml-2 block"
                aria-label="Include every section"
                disabled={saving || !offered.length}
                checked={
                  included === 0 ? false : included === offered.length ? true : 'indeterminate'
                }
                onCheckedChange={(value) => toggleAll(value === true)}
              />
            }
            secondary={`${included} of ${offered.length}`}
            collapsible={false}
            className="[&>[data-slot=section]]:border-b-0"
          >
            <div role="list" aria-label="Sections">
              {summaries.map((summary) => {
                const isSets = summary.name === 'toolSets'
                const state = isSets
                  ? setIds.size === 0
                    ? false
                    : setIds.size === chest.sets.length
                      ? true
                      : 'indeterminate'
                  : ticked.has(summary.name)
                const inTemplate = mode === 'update' && target?.sections[summary.name] !== undefined
                const off = saving || summary.count === 0
                const sets = isSets && chest.sets.length > 0
                return (
                  <TreeRow
                    key={summary.name}
                    compact
                    title={`${summary.label}${summary.name === 'conditions' && folder ? ` (family ${folder.name})` : ''}`}
                    secondary={summary.detail}
                    secondaryPlacement="title"
                    trailing={inTemplate && <span className="muted pr-1 text-xs">In template</span>}
                    rowClassName={off ? 'pointer-events-none opacity-50' : undefined}
                    rowProps={{ 'data-template-section': summary.name }}
                    selectable
                    selecting
                    selected={state}
                    active={false}
                    selectionLabel={summary.label}
                    toggleSelectionOnRowClick
                    onSelectChange={(on, modifiers) =>
                      !off && toggle(checkSections.rows(summary.name, on, modifiers), on)
                    }
                    expandable={sets}
                    isOpen={setsOpen}
                    onToggleOpen={() => setSetsOpen(!setsOpen)}
                  >
                    {sets &&
                      chest.sets.map((set) => (
                        <TreeRow
                          key={set.id}
                          compact
                          depth={1}
                          title={set.name}
                          selectable
                          selecting
                          selected={setIds.has(set.id)}
                          active={false}
                          selectionLabel={`Tool set ${set.name}`}
                          toggleSelectionOnRowClick
                          onSelectChange={(on, modifiers) =>
                            !saving && toggleSet(checkSets.rows(set.id, on, modifiers), on)
                          }
                        />
                      ))}
                  </TreeRow>
                )
              })}
            </div>
            {taken.dropped > 0 && (
              <p className="muted mt-2 text-xs" data-template-dropped={taken.dropped}>
                {taken.dropped === 1
                  ? 'One reference to a page, layer, status or condition outside the template is left out.'
                  : `${taken.dropped} references to pages, layers, statuses or conditions outside the template are left out.`}
              </p>
            )}
          </Section>
        </PdfDialogBody>
        <PdfDialogActions
          error={error ?? (sections.length ? null : reason)}
          onCancel={onClose}
          submitLabel={mode === 'update' ? 'Update' : 'Save'}
          submitDisabled={!!reason || saving}
          onSubmit={() => void submit()}
        />
      </PdfDialog>
      {ConfirmDialog()}
    </>
  )
}
