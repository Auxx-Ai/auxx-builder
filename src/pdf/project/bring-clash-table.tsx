/**
 * The clash list of Bring into project, shared by the Conditions dialog
 * (`takeoff/bring-into-project-dialog.tsx`) and File › Add to project (`mode-ui.tsx`): each clash's
 * name, kind and choice.
 */
import type { Dispatch, SetStateAction } from 'react'
import {
  DATA_TABLE_TEXT_CLASS,
  DataTable,
  DataTableCell,
  DataTableLastCell,
  DataTableRow,
} from '../../ui/data-table'
import { SelectCell } from '../../ui/data-table-cells'
import { TEMPLATE_CLASH_CHOICE_LABELS, type TemplateClashChoice } from '../template/apply'
import type { BringClash } from './takeoff-setup'

const KIND_LABELS: Readonly<Record<BringClash['kind'], string>> = {
  condition: 'Condition',
  field: 'Field',
  section: 'Setup',
}

/** A clash row's choice as Bring into project names it (a field's Replace merges; a section shares). */
export function clashChoiceLabel(clash: BringClash, choice: TemplateClashChoice): string {
  if (clash.kind === 'field' && choice === 'replace') return 'Merge'
  if (clash.kind === 'section')
    return clash.shared
      ? choice === 'replace'
        ? 'Use this PDF’s'
        : 'Keep the project’s'
      : choice === 'replace'
        ? 'Share'
        : 'Don’t share'
  return TEMPLATE_CLASH_CHOICE_LABELS[choice]
}

interface BringClashTableProps {
  clashes: readonly BringClash[]
  /** The choice of each clash by key (absent: Keep existing, `skip`). */
  choices: ReadonlyMap<string, TemplateClashChoice>
  setChoices: Dispatch<SetStateAction<ReadonlyMap<string, TemplateClashChoice>>>
  /** Where the table keeps its column widths. */
  storageKey: string
  /** The scroll area's height class. */
  scrollClassName: string
}

/** The clashes as a table, one choice per row. */
export function BringClashTable(props: BringClashTableProps) {
  const { choices, setChoices } = props
  return (
    <DataTable
      label="Clashes"
      storageKey={props.storageKey}
      scrollClassName={props.scrollClassName}
      columns={[
        { key: 'name', heading: 'Name', width: 200 },
        { key: 'kind', heading: 'Kind', width: 110 },
      ]}
      last={{ heading: 'Choice', minWidth: 150 }}
    >
      <tbody>
        {props.clashes.map((clash) => (
          <DataTableRow key={clash.key} data-bring-clash={clash.key}>
            <DataTableCell>
              <span className={DATA_TABLE_TEXT_CLASS}>
                <span className="truncate">{clash.name}</span>
              </span>
            </DataTableCell>
            <DataTableCell>
              <span className={DATA_TABLE_TEXT_CLASS}>{KIND_LABELS[clash.kind]}</span>
            </DataTableCell>
            <DataTableLastCell>
              <SelectCell
                label={`Choice for ${clash.name}`}
                value={choices.get(clash.key) ?? 'skip'}
                onValueChange={(value) =>
                  setChoices((current) =>
                    new Map(current).set(clash.key, value as TemplateClashChoice),
                  )
                }
              >
                {clash.choices.map((choice) => (
                  <option key={choice} value={choice}>
                    {clashChoiceLabel(clash, choice)}
                  </option>
                ))}
              </SelectCell>
            </DataTableLastCell>
          </DataTableRow>
        ))}
      </tbody>
    </DataTable>
  )
}
