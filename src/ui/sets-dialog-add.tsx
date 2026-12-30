import { Building2, Calculator } from 'lucide-react'
import { DropdownMenuItem } from './components/dropdown-menu'

/** The Sets dialog's Add rows for designs and estimates, which Auxx PDF as its own app lacks. */
export function AddFromFullApp({
  onPage,
}: {
  onPage: (page: 'add-design' | 'add-estimate') => void
}) {
  return (
    <>
      <DropdownMenuItem data-testid="sets-dialog-add-designs" onSelect={() => onPage('add-design')}>
        <Building2 />
        Designs from library…
      </DropdownMenuItem>
      <DropdownMenuItem
        data-testid="sets-dialog-add-estimates"
        onSelect={() => onPage('add-estimate')}
      >
        <Calculator />
        Estimate from library…
      </DropdownMenuItem>
    </>
  )
}
