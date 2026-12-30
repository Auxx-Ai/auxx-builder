/**
 * New sizes…: the folder menu's dialog that adds many conditions to a family at once. Paste a list
 * ("B1 24×30, B2 18×36", cells copied from a spreadsheet) into the rows, or type rows in the grid:
 * a name and the sides the kind needs (`familySizeSides`). Create adds them all, priced by the
 * family, each in a color of its own, as one undo step (`addFamilySizesMutation`).
 */
import { Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { PDF_ONLY } from '../../config/app-edition'
import { Button } from '../../ui/components/button'
import { IconButton } from '../../ui/components/icon-button'
import { Input } from '../../ui/components/input'
import { Label } from '../../ui/components/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../ui/components/select'
import { Textarea } from '../../ui/components/textarea'
import type { DisplayPreferences } from '../../units/display'
import {
  addFamilySizesMutation,
  type FamilySize,
  familySizeSides,
  parseSizeList,
  parseSizeText,
  type SizeUnit,
} from '../commands/family-sizes'
import type { PdfRunCommand } from '../inspector/run-command'
import type { PdfDocument } from '../model/document'
import { CONDITION_KIND_NAMES, conditionKindOf, type PdfTakeoffKind } from '../model/takeoff'
import { familyConditionKind } from '../model/takeoff-tree'
import { PdfDialog, PdfDialogActions, PdfDialogBody } from '../settings/dialog-parts'

const KINDS: readonly PdfTakeoffKind[] = [
  'measure-polylength',
  'measure-area',
  'measure-perimeter',
  'measure-count',
]

interface Row {
  key: number
  name: string
  sides: string[]
}

export interface NewSizesDialogProps {
  folderId: string
  document: PdfDocument
  run: PdfRunCommand
  onClose: () => void
  /** Units of real lengths; bare numbers read in millimetres when metric. */
  realLength: DisplayPreferences
}

/** What a condition of the family is drawn as (`familyConditionKind`), else Linear. */
function familyKindOf(document: PdfDocument, folderId: string): PdfTakeoffKind {
  return familyConditionKind(document.records, folderId) ?? 'measure-polylength'
}

const mmText = (mm: number, unit: SizeUnit) =>
  unit === 'mm' ? String(Math.round(mm * 10) / 10) : `${Math.round((mm / 25.4) * 100) / 100}"`

export function NewSizesDialog({
  folderId,
  document,
  run,
  onClose,
  realLength,
}: NewSizesDialogProps) {
  const unit: SizeUnit = realLength.displayUnits === 'metric' ? 'mm' : null
  const folder = document.records.takeoffFolders.find((entry) => entry.id === folderId)
  const [kind, setKind] = useState<PdfTakeoffKind>(() => familyKindOf(document, folderId))
  const [list, setList] = useState('')
  const [rows, setRows] = useState<Row[]>([{ key: 0, name: '', sides: [] }])
  const [nextKey, setNextKey] = useState(1)
  const [error, setError] = useState<string | null>(null)
  const sides = familySizeSides(kind)
  if (!folder) return null

  const setRow = (key: number, change: (row: Row) => Row) =>
    setRows((current) => current.map((row) => (row.key === key ? change(row) : row)))
  const addRows = (sizes: readonly FamilySize[]) => {
    const kept = rows.filter((row) => row.name.trim() || row.sides.some((side) => side.trim()))
    const added = sizes.map((size, i) => ({
      key: nextKey + i,
      name: size.name,
      sides: size.sides.map((mm) => mmText(mm, unit)),
    }))
    setNextKey(nextKey + sizes.length + 1)
    setRows([...kept, ...added, { key: nextKey + sizes.length, name: '', sides: [] }])
  }
  const addFromList = () => {
    const parsed = parseSizeList(list, unit)
    setError(parsed.errors.length ? `Not read: ${parsed.errors.join('; ')}` : null)
    if (parsed.sizes.length) addRows(parsed.sizes)
    if (!parsed.errors.length) setList('')
  }
  const named = rows.filter((row) => row.name.trim())
  const submit = () => {
    const sizes: FamilySize[] = []
    for (const row of named) {
      const read = row.sides.slice(0, sides.length).map((text) => parseSizeText(text, unit))
      if (read.some((side) => side === null)) {
        setError(`The size of ${row.name.trim()} cannot be read.`)
        return
      }
      sizes.push({ name: row.name.trim(), sides: (read as number[][]).flat() })
    }
    const refusal = run(addFamilySizesMutation(folderId, kind, sizes))
    setError(refusal)
    if (!refusal) onClose()
  }

  return (
    <PdfDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="New sizes"
      description={`Add conditions to the family ${folder.name}: each takes ${PDF_ONLY ? '' : 'its pricing and '}a color of its own.`}
      size="sm"
    >
      <PdfDialogBody>
        <div className="flex flex-col gap-3" data-new-sizes="">
          <div className="flex items-center gap-2">
            <Label className="w-16 text-xs">Kind</Label>
            <Select value={kind} onValueChange={(value) => setKind(value as PdfTakeoffKind)}>
              <SelectTrigger size="sm" aria-label="Kind" className="min-w-0 flex-1">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {KINDS.map((value) => (
                  <SelectItem key={value} value={value}>
                    {CONDITION_KIND_NAMES[conditionKindOf(value)]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label className="text-xs" htmlFor="new-sizes-list">
              Paste a list
            </Label>
            <Textarea
              id="new-sizes-list"
              rows={3}
              value={list}
              placeholder={unit === 'mm' ? 'B1 600x750, B2 450x900' : 'B1 24x30, B2 18x36'}
              onChange={(event) => setList(event.target.value)}
            />
            <div>
              <Button size="sm" variant="outline" disabled={!list.trim()} onClick={addFromList}>
                Add to rows
              </Button>
            </div>
          </div>
          <table className="w-full text-xs" aria-label="Sizes">
            <thead>
              <tr className="text-left text-muted-foreground">
                <th className="pb-1 font-normal">Name</th>
                {sides.map((side) => (
                  <th key={side} className="pb-1 pl-1 font-normal">
                    {side}
                  </th>
                ))}
                <th className="w-7" />
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <tr key={row.key} data-size-row="">
                  <td className="py-0.5">
                    <Input
                      size="sm"
                      aria-label={`Name ${index + 1}`}
                      value={row.name}
                      onChange={(event) =>
                        setRow(row.key, (current) => ({ ...current, name: event.target.value }))
                      }
                    />
                  </td>
                  {sides.map((side, at) => (
                    <td key={side} className="py-0.5 pl-1">
                      <Input
                        size="sm"
                        aria-label={`${side} ${index + 1}`}
                        value={row.sides[at] ?? ''}
                        onChange={(event) =>
                          setRow(row.key, (current) => {
                            const next = [...current.sides]
                            next[at] = event.target.value
                            return { ...current, sides: next }
                          })
                        }
                      />
                    </td>
                  ))}
                  <td className="py-0.5 pl-1">
                    <IconButton
                      size="icon-sm"
                      variant="ghost"
                      label="Remove row"
                      disabled={rows.length === 1}
                      onClick={() =>
                        setRows((current) => current.filter((entry) => entry.key !== row.key))
                      }
                    >
                      <Trash2 />
                    </IconButton>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setRows([...rows, { key: nextKey, name: '', sides: [] }])
                setNextKey(nextKey + 1)
              }}
            >
              <Plus />
              Add row
            </Button>
          </div>
        </div>
      </PdfDialogBody>
      <PdfDialogActions
        error={error}
        onCancel={onClose}
        submitLabel={named.length > 1 ? `Create ${named.length} conditions` : 'Create condition'}
        submitDisabled={!named.length}
        onSubmit={submit}
      />
    </PdfDialog>
  )
}
