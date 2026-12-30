/**
 * Move to family (a dialog since `WB-R1`, so nothing under it moves). Choose the condition, whole
 * or chosen rows, and the family; each bid's $ effect is read and shown before Move is offered. A
 * chosen row that is part of a markup offers to cut it at the zone edge. One Move is one undo step
 * per history, and the workbook's Undo walks it.
 */
import { useEffect, useMemo, useState } from 'react'
import { PDF_ONLY } from '../config/app-edition'
import { Checkbox } from '../ui/components/checkbox'
import { Input } from '../ui/components/input'
import { Notice } from '../ui/components/notice'
import { PressedButtons } from '../ui/components/pressed-buttons'
import { SearchMenu, SearchMenuSelectTrigger } from '../ui/components/search-menu'
import {
  DocumentDialog,
  DocumentDialogActions,
  DocumentDialogBody,
} from '../ui/document-dialog-parts'
import { FamilyPicker } from '../ui/family-picker'
import { FieldPanel, FieldPanelRow } from '../ui/field-panel'
import type { TakeoffRow } from './contract/row'
import { familyPickerFamilies } from './family-label'
import type { TakeoffUndoTarget } from './contract/write-port'
import {
  bidEffectCells,
  isPartOfMarkup,
  moveDoneText,
  type TakeoffMoveEffects,
  type TakeoffMoveRequest,
} from './move-family'
import type { TakeoffFamilyChoice } from './reader'
import type { TakeoffElementSetup } from './row-model'
import type { TakeoffWorkbookPorts } from './workbook-ports'

const LABEL = 'Move to family'

export function MoveFamilyPanel({
  ports,
  projectId,
  conditions,
  rows,
  firstConditionId,
  firstFamilyId,
  onDone,
  onClose,
}: {
  ports: TakeoffWorkbookPorts
  projectId: string
  conditions: TakeoffElementSetup['conditions']
  rows: readonly TakeoffRow[]
  /** The condition of the selected row. */
  firstConditionId?: string
  /** The family already picked, from the Inspector's dropdown. */
  firstFamilyId?: string
  onDone(undo: readonly TakeoffUndoTarget[], text: string): void
  onClose(): void
}) {
  const shown = useMemo(() => {
    const byId = new Map(conditions.map((entry) => [entry.id, entry]))
    return [...byId.values()].filter((entry) => !entry.seeded)
  }, [conditions])
  const [conditionId, setConditionId] = useState(
    shown.find((entry) => entry.id === firstConditionId)?.id ?? shown[0]?.id ?? '',
  )
  const [whole, setWhole] = useState(true)
  const [chosen, setChosen] = useState<ReadonlySet<string>>(() => new Set())
  const [families, setFamilies] = useState<readonly TakeoffFamilyChoice[]>([])
  const [familyId, setFamilyId] = useState<string | null>(firstFamilyId ?? null)
  const [cut, setCut] = useState(true)
  const condition = shown.find((entry) => entry.id === conditionId)
  // A name no other condition of the kind has: one of that name in the family takes the rows.
  const [name, setName] = useState('')
  const [read, setRead] = useState<TakeoffMoveEffects | string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let current = true
    void ports.reader.familyChoices(projectId).then((answer) => {
      if (current && !('refusal' in answer)) setFamilies(answer)
    })
    return () => {
      current = false
    }
  }, [ports, projectId])
  const ofCondition = rows.filter((row) => row.condition.id === conditionId)
  const picked = ofCondition.filter((row) => chosen.has(row.id))
  const family = families.find((entry) => entry.id === familyId)
  const parts = picked.filter(isPartOfMarkup).length
  const newName = name.trim() || (family && condition ? `${condition.name}, ${family.name}` : '')
  const request = useMemo((): TakeoffMoveRequest | null => {
    if (!family || !condition) return null
    if (whole)
      return {
        projectId,
        familyId: family.id,
        label: LABEL,
        conditions: [{ scope: condition.scope, conditionId: condition.id }],
      }
    if (!picked.length || !newName) return null
    return {
      projectId,
      familyId: family.id,
      label: LABEL,
      conditions: [],
      rows: picked.map((row) => ({
        row: { id: row.id, source: row.source },
        conditionId: condition.id,
      })),
      conditionName: newName,
      cut,
    }
    // `picked` is new on each render; `chosen` says when it changes.
  }, [family, condition, whole, chosen, newName, cut, projectId, rows])
  // The effect comes first: Move is offered only for the request it was read for.
  useEffect(() => {
    setRead(null)
    if (!request) return
    let current = true
    void ports.writes.moveEffects(request).then((answer) => {
      if (current) setRead('code' in answer ? answer.message : answer)
    })
    return () => {
      current = false
    }
  }, [ports, request])
  const move = async () => {
    if (!request || !family) return
    setBusy(true)
    const outcome = await ports.writes.moveAcross(request)
    setBusy(false)
    if ('code' in outcome) return onDone([], outcome.message)
    onDone(
      outcome.undo,
      moveDoneText({
        conditions: outcome.moved.length,
        rows: outcome.rows ?? 0,
        family: family.name,
        refused: outcome.refused,
      }),
    )
    onClose()
  }
  const effects = read && typeof read !== 'string' ? read.effects : null
  const choose = (id: string) => {
    setConditionId(id)
    setChosen(new Set())
    setName('')
  }
  return (
    <DocumentDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={LABEL}
      description={`Moves a condition or chosen rows to another family${PDF_ONLY ? '' : ", showing each bid's effect first"}.`}
      size="lg"
    >
      <DocumentDialogBody>
        <div className="flex flex-col gap-3" data-testid="takeoff-move-family">
          <FieldPanel>
            <FieldPanelRow title="Condition">
              <SearchMenu
                label="Condition"
                noun="conditions"
                options={shown.map((entry) => ({
                  id: entry.id,
                  name: entry.name,
                  checked: entry.id === conditionId,
                }))}
                onPick={choose}
                trigger={
                  <SearchMenuSelectTrigger
                    label="Condition"
                    value={condition?.name ?? 'Choose'}
                    className="w-full"
                  />
                }
              />
            </FieldPanelRow>
            <FieldPanelRow title="What moves">
              <PressedButtons
                label="What moves"
                value={whole ? 'whole' : 'rows'}
                onValueChange={(value) => setWhole(value === 'whole')}
                options={[
                  {
                    value: 'whole',
                    label: `Whole condition, ${ofCondition.length} ${ofCondition.length === 1 ? 'row' : 'rows'}`,
                  },
                  { value: 'rows', label: 'Chosen rows' },
                ]}
              />
            </FieldPanelRow>
            <FieldPanelRow title="To family">
              <FamilyPicker
                aria-label="Family"
                look="bar"
                className="w-full"
                families={familyPickerFamilies(families)}
                value={familyId ?? ''}
                placeholder="Choose a family"
                onValueChange={setFamilyId}
              />
            </FieldPanelRow>
            {!whole && (
              <FieldPanelRow title="New condition">
                <Input
                  aria-label="New condition"
                  placeholder={newName}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
              </FieldPanelRow>
            )}
          </FieldPanel>
          {!whole && (
            <ul className="flex flex-col gap-1">
              {ofCondition.map((row) => (
                <li key={row.id}>
                  <label className="flex items-center gap-2 text-sm">
                    <Checkbox
                      aria-label={row.label}
                      checked={chosen.has(row.id)}
                      onCheckedChange={(on) =>
                        setChosen((before) => {
                          const next = new Set(before)
                          if (on) next.add(row.id)
                          else next.delete(row.id)
                          return next
                        })
                      }
                    />
                    <span className="min-w-0 truncate">{row.label}</span>
                  </label>
                </li>
              ))}
            </ul>
          )}
          {!whole && parts > 0 && (
            <label
              className="flex items-center gap-2 text-sm"
              data-testid="takeoff-move-family-cut"
            >
              <Checkbox aria-label="Cut" checked={cut} onCheckedChange={(on) => setCut(!!on)} />
              <span>
                {parts === 1
                  ? 'This row is part of a markup: '
                  : `${parts} rows are parts of markups: `}
                cut at the zone edge. Off, the whole markup moves.
              </span>
            </label>
          )}
          {typeof read === 'string' && <Notice layout="box">{read}</Notice>}
          {!PDF_ONLY && request && !read && (
            <p className="text-sm text-muted-foreground">Reading what each bid does…</p>
          )}
          {!PDF_ONLY && effects && !effects.length && (
            <p className="text-sm text-muted-foreground">No bid reads this project yet.</p>
          )}
          {effects && effects.length > 0 && (
            <table className="w-full text-sm" data-testid="takeoff-move-family-effects">
              <thead>
                <tr className="text-left text-muted-foreground">
                  <th className="font-normal">Bid</th>
                  <th className="text-right font-normal">Now</th>
                  <th className="text-right font-normal">After</th>
                  <th className="text-right font-normal">Effect</th>
                  <th className="pl-2 font-normal" />
                </tr>
              </thead>
              <tbody>
                {effects.map((effect) => {
                  const cells = bidEffectCells(effect)
                  return (
                    <tr key={effect.bidId} className="tabular-nums">
                      <td>{effect.name}</td>
                      <td className="text-right">{cells.now}</td>
                      <td className="text-right">{cells.after}</td>
                      <td className="text-right font-medium">{cells.effect}</td>
                      <td className="pl-2 text-muted-foreground">{cells.note}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
          <p className="text-sm text-muted-foreground">
            Measurements stay. Old input values are kept in case it moves back. One undo step.
          </p>
        </div>
      </DocumentDialogBody>
      <DocumentDialogActions
        onCancel={onClose}
        submitLabel="Move"
        onSubmit={() => void move()}
        submitDisabled={busy || !effects}
        busy={busy}
      />
    </DocumentDialog>
  )
}
