/**
 * The Scope dropdown of a takeoff dialog (reused by `TFI-3`): the top entry, This sheet and
 * Selected sheets…, which opens the sheet picker over the dialog. `useTakeoffScopeReach` reads what
 * the active tab reaches; see `takeoff-scope.ts` for what that is.
 *
 * ```tsx
 * const { reach, source } = useTakeoffScopeReach(currentPageId, pageIdsWithoutATab)
 * const [scope, setScope] = useState(TAKEOFF_SCOPE_ALL)
 * <TakeoffScopeControl value={scope} onChange={setScope} reach={reach} source={source} />
 * ```
 */
import { ChevronDown } from 'lucide-react'
import { useContext, useMemo, useRef, useState } from 'react'
import { Button } from '../../ui/components/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '../../ui/components/dropdown-menu'
import { PagesPopover, PdfPagePickerSourceContext } from '../app/page-picker'
import type { PdfPagesSource } from '../app/ports'
import { sheetPickerSourceOf } from '../sheet-picker'
import {
  type TakeoffScope,
  takeoffScopeLabel,
  takeoffScopePages,
  type TakeoffScopeReach,
  takeoffScopeReach,
} from './takeoff-scope'

/**
 * What the active tab reaches, read once per dialog opening. `fallbackPageIds`: the pages when no
 * tab lends its pages (then there is no Selected sheets…).
 */
export function useTakeoffScopeReach(
  currentPageId: string | null,
  fallbackPageIds: readonly string[],
): { reach: TakeoffScopeReach; source: PdfPagesSource | null } {
  const source = useContext(PdfPagePickerSourceContext)
  const fallback = useRef(fallbackPageIds).current
  const document = source?.document
  const projectSheets = source?.projectSheets
  const reach = useMemo(() => {
    if (!document) return takeoffScopeReach({ pageIds: fallback, currentPageId })
    const listed = projectSheets
      ? sheetPickerSourceOf({ document, projectSheets }).entries.map((entry) => entry.pageId)
      : null
    return takeoffScopeReach({
      pageIds: document.pages.map((page) => page.id),
      currentPageId,
      ...(listed ? { listedPageIds: listed } : {}),
    })
  }, [document, projectSheets, fallback, currentPageId])
  return { reach, source }
}

export interface TakeoffScopeControlProps {
  value: TakeoffScope
  onChange: (scope: TakeoffScope) => void
  reach: TakeoffScopeReach
  /** The tab's pages for the sheet picker; null: no Selected sheets…. */
  source: PdfPagesSource | null
  disabled?: boolean
}

export function TakeoffScopeControl({
  value,
  onChange,
  reach,
  source,
  disabled,
}: TakeoffScopeControlProps) {
  const [picking, setPicking] = useState(false)
  const anchor = useRef<HTMLButtonElement>(null)
  const start = takeoffScopePages(value, reach)
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            ref={anchor}
            size="xs"
            variant="outline"
            disabled={!!disabled}
            data-testid="takeoff-scope"
          >
            {`Scope: ${takeoffScopeLabel(value, reach)}`}
            <ChevronDown />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuRadioGroup value={value.kind}>
            <DropdownMenuRadioItem value="all" onSelect={() => onChange({ kind: 'all' })}>
              {reach.allLabel}
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem
              value="current"
              disabled={!reach.currentPageId}
              onSelect={() => onChange({ kind: 'current' })}
            >
              {`This ${reach.noun}`}
            </DropdownMenuRadioItem>
            {source && (
              <DropdownMenuRadioItem value="picked" onSelect={() => setPicking(true)}>
                {`Selected ${reach.noun}s…`}
              </DropdownMenuRadioItem>
            )}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      {picking && source && (
        <PagesPopover
          source={source}
          startPageIds={value.kind === 'all' ? [] : start}
          anchor={anchor}
          onApply={(pageIds) => {
            setPicking(false)
            if (pageIds.length) onChange({ kind: 'picked', pageIds })
          }}
          onClose={() => setPicking(false)}
        />
      )}
    </>
  )
}
