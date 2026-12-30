import { fullAppText } from '../config/app-edition'

/** What the workbook's foot says while no cell is selected. */
export function SelectionHint({ element }: { element: boolean }) {
  return (
    <span className="text-muted-foreground">
      {element
        ? 'Select a cell to see where its value comes from.'
        : `Rows, sizes and corrections belong to the project.${fullAppText(' Roles and pricing belong to each bid.')}`}
    </span>
  )
}
