/**
 * The phone's top row (phone and tablet layout, PT1), in place of the ribbon: the workspace menu's
 * tile, the document's name with its save dot, Undo and Redo, Search and the settings tile. 48 px,
 * and 40 px with the phone on its side. The ribbon itself is the dock's Tools sheet.
 */
import { Search } from 'lucide-react'
import type { ReactNode } from 'react'
import { raiseKeyboardInTap } from '../../../ui/lib/coarse-pointer'
import { type RibbonChrome, RibbonChromeContext } from '../ribbon/ribbon-context'
import './phone.css'

const CHROME: RibbonChrome = { mode: 'dense', largeRow: false, collapsed: true, embed: false }

export function PhoneHeader({
  workspaceTile,
  settingsTile,
  name,
  history,
  onSearch,
  end,
}: {
  workspaceTile: ReactNode
  settingsTile?: ReactNode
  /** The document's crumb; takes the room that is left. */
  name?: ReactNode
  history?: ReactNode
  onSearch?: () => void
  /** The embed's expand control. */
  end?: ReactNode
}) {
  return (
    <RibbonChromeContext.Provider value={CHROME}>
      <div className="phone-header-row">
        {workspaceTile}
        <div className="phone-header-name">{name}</div>
        {history}
        {onSearch && (
          <button
            type="button"
            className="phone-header-button"
            aria-label="Search commands"
            data-ribbon-search=""
            onClick={(event) => {
              raiseKeyboardInTap(event.currentTarget.ownerDocument)
              onSearch()
            }}
          >
            <Search />
          </button>
        )}
        {end}
        {settingsTile}
      </div>
    </RibbonChromeContext.Provider>
  )
}
