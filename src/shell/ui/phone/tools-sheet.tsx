/**
 * The Tools sheet (PT3): the lent ribbon's tabs as chips over the open one's groups. Edit in the
 * dock opens the same sheet on the contextual tab; while a mode lends its own row (Walk) the sheet
 * holds that alone.
 */
import { type PointerEventHandler, useEffect, useMemo, useRef } from 'react'
import { ribbonPreferenceStore, useRibbonTab } from '../../../ui/ribbon-preference'
import type { RibbonTabModel } from '../../actions/ribbon-places'
import type { LentRibbon } from '../ribbon/contracts'
import { type RibbonChrome, RibbonChromeContext } from '../ribbon/ribbon-context'
import { tabsWithPressedButton } from '../ribbon/ribbon-layout'
import { PhoneSheet } from './phone-sheet'
import { closePhoneSheet, openPhoneSheet } from './phone-shell-store'
import { ToolsBody, type ToolsReveal } from './tools-body'

/** The tab the sheet shows: the one asked for, else the app's saved one, else where it starts. */
export function toolsSheetTab(
  tabs: LentRibbon['tabs'],
  asked: string | undefined,
  saved: string | undefined,
): string | undefined {
  const has = (id: string | undefined) => tabs.some((tab) => tab.id === id)
  if (has(asked)) return asked
  if (has(saved)) return saved
  return (tabs.find((tab) => tab.opensFirst) ?? tabs.find((tab) => !tab.contextual) ?? tabs[0])?.id
}

export function ToolsSheet({
  open,
  asked,
  ribbon,
  model,
  reveal,
  onDismiss,
  captureFocus,
}: {
  open: boolean
  /** The tab to show (`PhoneSheetState.tab`). */
  asked?: string
  ribbon: LentRibbon
  model: readonly RibbonTabModel[]
  reveal: ToolsReveal | null
  onDismiss: () => void
  captureFocus?: PointerEventHandler<HTMLElement>
}) {
  const store = ribbonPreferenceStore()
  const saved = useRibbonTab(ribbon.app, store)
  const active = toolsSheetTab(ribbon.tabs, asked, saved)
  const tab = model.find((entry) => entry.id === active)
  const marked = useMemo(() => tabsWithPressedButton(model, active), [model, active])
  const chips = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    chips.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'center' })
  }, [open, active])
  const { describe } = ribbon
  // What lent fields read of the ribbon around them.
  const chrome = useMemo<RibbonChrome>(
    () => ({
      mode: 'dense',
      largeRow: false,
      collapsed: false,
      embed: false,
      ...(describe ? { describe } : {}),
      afterRun: closePhoneSheet,
    }),
    [describe],
  )
  const choose = (id: string) => {
    openPhoneSheet('tools', id)
    if (!ribbon.tabs.find((entry) => entry.id === id)?.contextual) store.setTab(ribbon.app, id)
  }
  const exclusive = ribbon.exclusiveRow
  return (
    <RibbonChromeContext.Provider value={chrome}>
      <PhoneSheet
        open={open}
        label={exclusive?.label ?? 'Tools'}
        onDismiss={onDismiss}
        captureFocus={captureFocus}
        header={
          !exclusive && (
            <div
              ref={chips}
              role="tablist"
              aria-label="Tool groups"
              className="tools-chips"
              onKeyDown={(event) => {
                const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
                const index = model.findIndex((entry) => entry.id === active)
                const next = model[(index + step + model.length) % model.length]
                if (!step || !next) return
                event.preventDefault()
                choose(next.id)
                chips.current
                  ?.querySelector<HTMLElement>(`[data-ribbon-tab="${CSS.escape(next.id)}"]`)
                  ?.focus()
              }}
            >
              {model.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  role="tab"
                  aria-selected={entry.id === active}
                  aria-controls="phone-tools-panel"
                  tabIndex={entry.id === active ? 0 : -1}
                  data-ribbon-tab={entry.id}
                  data-contextual={entry.contextual || undefined}
                  onClick={() => choose(entry.id)}
                >
                  {entry.label}
                  {marked.has(entry.id) && <span className="tools-chip-dot" aria-hidden />}
                </button>
              ))}
            </div>
          )
        }
      >
        {exclusive ? (
          <div className="tools-content tools-exclusive" data-ribbon-exclusive={exclusive.id}>
            {exclusive.content}
          </div>
        ) : (
          tab && (
            <div
              key={tab.id}
              id="phone-tools-panel"
              role="tabpanel"
              aria-label={tab.label}
              className="tools-panel-scroll"
            >
              <ToolsBody
                tab={tab}
                content={ribbon.groupContent}
                reveal={reveal}
                onCommand={closePhoneSheet}
              />
            </div>
          )
        )}
      </PhoneSheet>
    </RibbonChromeContext.Provider>
  )
}
