/**
 * New guide: the Design library layout, disciplines in the sidebar, their Auxx starters and Empty
 * in the pane, the name above them. The Estimator's File › New › Guide and Settings › Takeoff
 * guides open it; the caller makes the guide (`onCreate`).
 */
import { BookMarked, FilePlus2 } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import {
  GUIDE_DISCIPLINE_LABELS,
  guideDisciplineLabel,
  STARTER_GUIDES,
  type StarterGuide,
} from '../../guides'
import { TreeRow } from '../components/tree-row'
import { TreeRowList } from '../components/tree-row-list'
import { DialogSidebar, DialogSidebarPane, DialogSidebarSelect } from '../dialog-sidebar'
import { DocumentDialog, DocumentDialogActions } from '../document-dialog-parts'
import { FieldInputAdapter } from '../field-input-adapter'
import { FieldPanel, FieldPanelRow } from '../field-panel'
import { estimatorDialogFieldPanel } from '../field-panel-presets'

/** What New guide makes: a guide of a discipline, following a starter or empty. */
export interface NewGuideRequest {
  name: string
  discipline: string
  starter?: StarterGuide
}

const EMPTY = 'empty'

/**
 * New guide (File › New › Guide): the Design library layout, disciplines in the sidebar, the
 * discipline's starters and an empty guide in the pane, the name above them.
 */
export function NewGuideDialog({
  open,
  onOpenChange,
  onCreate,
}: {
  open: boolean
  onOpenChange(open: boolean): void
  onCreate(request: NewGuideRequest): Promise<string | null>
}) {
  const disciplines = useMemo(
    () => [
      ...new Set([
        ...STARTER_GUIDES.map((starter) => starter.discipline),
        ...Object.keys(GUIDE_DISCIPLINE_LABELS),
      ]),
    ],
    [],
  )
  const [discipline, setDiscipline] = useState(disciplines[0]!)
  const starters = STARTER_GUIDES.filter((starter) => starter.discipline === discipline)
  const [choice, setChoice] = useState<string>(starters[0]?.id ?? EMPTY)
  const [name, setName] = useState('')
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (!open) return
    setDiscipline(disciplines[0]!)
    setError(null)
    setQuery('')
  }, [open, disciplines])
  useEffect(() => {
    const first = STARTER_GUIDES.find((starter) => starter.discipline === discipline)
    setChoice(first?.id ?? EMPTY)
    setName(`${guideDisciplineLabel(discipline)} guide`)
  }, [discipline])
  const items = disciplines
    .filter((id) => guideDisciplineLabel(id).toLowerCase().includes(query.trim().toLowerCase()))
    .map((id) => ({
      value: id,
      label: guideDisciplineLabel(id),
      icon: <BookMarked />,
      count: STARTER_GUIDES.filter((starter) => starter.discipline === id).length,
    }))
  const options: { id: string; title: string; secondary: string; description?: string }[] = [
    ...starters.map((starter) => ({
      id: starter.id,
      title: starter.name,
      secondary: `Auxx starter v${starter.version}`,
      description: starter.description,
    })),
    { id: EMPTY, title: 'Empty guide', secondary: 'No starter' },
  ]
  const create = async () => {
    if (!name.trim() || busy) return
    setBusy(true)
    setError(null)
    const starter = starters.find((item) => item.id === choice)
    const refusal = await onCreate({ name: name.trim(), discipline, ...(starter && { starter }) })
    setBusy(false)
    if (refusal) setError(refusal)
    else onOpenChange(false)
  }
  return (
    <DocumentDialog
      open={open}
      onOpenChange={onOpenChange}
      title="New guide"
      description="A company takeoff guide: from an Auxx starter, or empty."
      size="3xl"
      dismissable={!busy}
    >
      <DialogSidebarPane
        resizeId="estimator-new-guide"
        className="h-[min(60vh,26rem)]"
        sidebar={
          <DialogSidebar
            aria-label="Disciplines"
            items={items}
            value={discipline}
            onValueChange={setDiscipline}
          />
        }
        narrowSidebar={
          <DialogSidebarSelect
            aria-label="Disciplines"
            items={items}
            value={discipline}
            onValueChange={setDiscipline}
          />
        }
        header={
          <span className="min-w-0 flex-1 truncate font-medium">
            {guideDisciplineLabel(discipline)}
          </span>
        }
        search={{ value: query, onChange: setQuery, label: 'Search disciplines' }}
      >
        <FieldPanel {...estimatorDialogFieldPanel}>
          <FieldPanelRow title="Name">
            <FieldInputAdapter
              aria-label="Guide name"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </FieldPanelRow>
        </FieldPanel>
        <div role="list" aria-label="Start from" className="mt-2">
          <TreeRowList
            items={options}
            getKey={(option) => option.id}
            renderRow={(option) => (
              <div role="listitem">
                <TreeRow
                  compact
                  icon={option.id === EMPTY ? <FilePlus2 /> : <BookMarked />}
                  label={option.title}
                  secondary={option.secondary}
                  description={option.description}
                  active={choice === option.id}
                  ariaLabel={`Start from ${option.title}`}
                  onRowClick={() => setChoice(option.id)}
                  onDoubleClick={() => {
                    setChoice(option.id)
                    void create()
                  }}
                />
              </div>
            )}
          />
        </div>
      </DialogSidebarPane>
      <DocumentDialogActions
        error={error}
        busy={busy}
        onCancel={() => onOpenChange(false)}
        submitLabel="Create"
        submitDisabled={!name.trim()}
        onSubmit={() => void create()}
      />
    </DocumentDialog>
  )
}
