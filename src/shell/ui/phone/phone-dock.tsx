/**
 * The phone's dock (phone and tablet layout, PT2): Browse (the left panel), Tools (the ribbon as a
 * sheet), Edit (the contextual tab, while there is one), Properties (the right panel) and View. At
 * the bottom, or a rail at the right edge with the phone on its side. It reads what every app
 * already lends its frame (the ribbon, the menus, the layout), so it is one dock for the three apps
 * and the embed. One sheet or panel is open at a time.
 *
 * While it shows, the root element carries `data-phone-dock`, which gives `--phone-dock-height` and
 * `--phone-dock-width` their size (`phone.css`; 0 elsewhere): the canvas column, the side panels'
 * sheets and the floating bars end there.
 */
import { Eye, ListTree, LogOut, PencilRuler, Shapes, SlidersHorizontal } from 'lucide-react'
import {
  type PointerEventHandler,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import type { ShellLayout } from '../../shell-slots'
import type { LentRibbon } from '../ribbon/contracts'
import { useRibbonModel } from '../ribbon/ribbon'
import { useRibbonReveal } from '../ribbon/ribbon-reveal'
import { closePhoneSheet, openPhoneSheet, usePhoneSheet } from './phone-shell-store'
import { ToolsSheet } from './tools-sheet'
import type { ToolsReveal } from './tools-body'
import { ViewSheet } from './view-sheet'
import './phone.css'

export interface PhoneDockProps {
  ribbon: LentRibbon | undefined
  /** The side panels and their setters; a panel without a setter has no button. */
  layout: ShellLayout | undefined
  /** The status bar's element, drawn in the View sheet. */
  status: ReactNode
  /** The people in the document (`AppBarTitle.people`). */
  people?: ReactNode
  captureFocus?: PointerEventHandler<HTMLElement>
}

/** The dock's contextual button always reads this: its labels stay short and never move. */
const EDIT_LABEL = 'Edit'
/** Its accessible name says what it edits: "Modify | Wall" is "Edit wall", "Place Wall" stays. */
function contextualDockName(label: string): string {
  const [verb, subject] = label.split('|').map((part) => part.trim())
  return subject && verb === 'Modify'
    ? `${EDIT_LABEL} ${subject.charAt(0).toLowerCase()}${subject.slice(1)}`
    : label
}

export function PhoneDock({ ribbon, layout, status, people, captureFocus }: PhoneDockProps) {
  const sheet = usePhoneSheet()
  const { model } = useRibbonModel(ribbon)
  const dock = useRef<HTMLElement>(null)
  const leftOpen = !!layout?.leftOpen
  const rightOpen = !!layout?.rightOpen
  const latest = useRef(layout)
  latest.current = layout

  useLayoutEffect(() => {
    const root = document.documentElement
    root.dataset.phoneDock = ''
    return () => {
      delete root.dataset.phoneDock
      closePhoneSheet()
    }
  }, [])
  const app = ribbon?.app
  useEffect(() => closePhoneSheet, [app])

  // One at a time, however each was opened (the dock, a command, a selection).
  useEffect(() => {
    if (!leftOpen) return
    closePhoneSheet()
    latest.current?.setRightOpen?.(false)
  }, [leftOpen])
  useEffect(() => {
    if (!rightOpen) return
    closePhoneSheet()
    latest.current?.setLeftOpen?.(false)
  }, [rightOpen])
  const closePanels = () => {
    if (leftOpen) layout?.setLeftOpen?.(false)
    if (rightOpen) layout?.setRightOpen?.(false)
  }

  // Search's Reveal opens the sheet on the entry's tab.
  const request = useRibbonReveal(app)
  const seen = useRef(0)
  const [reveal, setReveal] = useState<ToolsReveal | null>(null)
  useEffect(() => {
    if (!request || request.serial === seen.current || request.target.kind !== 'ribbon') return
    seen.current = request.serial
    latest.current?.setLeftOpen?.(false)
    latest.current?.setRightOpen?.(false)
    setReveal({ group: request.target.group, serial: request.serial })
    openPhoneSheet('tools', request.target.tab)
  }, [request])

  const contextual = useMemo(() => model.filter((tab) => tab.contextual), [model])
  const edited = contextual.at(-1)
  const exclusive = ribbon?.exclusiveRow
  const toolsOpen = sheet?.kind === 'tools'
  const onContextual = toolsOpen && contextual.some((tab) => tab.id === sheet.tab)
  // The contextual tab the sheet stood on went (the selection was cleared): the sheet goes with it.
  const wasContextual = useRef(false)
  useEffect(() => {
    if (wasContextual.current && toolsOpen && !onContextual && sheet.tab) {
      const known = ribbon?.tabs.some((tab) => tab.id === sheet.tab)
      if (!known) closePhoneSheet()
    }
    wasContextual.current = onContextual
  })
  const wasExclusive = useRef(!!exclusive)
  useEffect(() => {
    if (wasExclusive.current !== !!exclusive) closePhoneSheet()
    wasExclusive.current = !!exclusive
  }, [exclusive])

  const toggleSheet = (open: boolean, show: () => void) => {
    if (open) return closePhoneSheet()
    closePanels()
    show()
  }
  const editLabel = exclusive?.label ?? edited?.label
  const editOpen = toolsOpen && (!!exclusive || onContextual)
  const viewOpen = sheet?.kind === 'view'
  /** Dismissed by the person: the focus goes back to the button that opened the sheet. */
  const dismiss = () => {
    dock.current
      ?.querySelector<HTMLElement>('[data-sheet-button][aria-expanded="true"]')
      ?.focus({ preventScroll: true })
    closePhoneSheet()
  }
  return (
    <>
      {ribbon && (
        <ToolsSheet
          open={toolsOpen}
          asked={sheet?.tab}
          ribbon={ribbon}
          model={model}
          reveal={reveal}
          onDismiss={dismiss}
          captureFocus={captureFocus}
        />
      )}
      <ViewSheet
        open={viewOpen}
        onDismiss={dismiss}
        captureFocus={captureFocus}
        docks={
          (ribbon?.docksStart || ribbon?.docksEnd || people) && (
            <>
              {ribbon?.docksStart}
              {ribbon?.docksEnd}
              {people}
            </>
          )
        }
        status={status}
      />
      <nav
        ref={dock}
        className="phone-dock"
        aria-label="Editor"
        data-phone-dock-bar=""
        onPointerDownCapture={captureFocus}
      >
        {exclusive?.exit && (
          <DockButton
            label={exclusive.exit.label}
            icon={<LogOut />}
            open={false}
            onClick={exclusive.exit.run}
          />
        )}
        {/* A mode row (Walk) hides both side panels, so nothing here opens them. */}
        {!exclusive && (
          <DockButton
            label="Browse"
            icon={<ListTree />}
            open={leftOpen}
            disabled={!layout?.setLeftOpen}
            onClick={() => {
              closePhoneSheet()
              layout?.setLeftOpen?.(!leftOpen)
            }}
          />
        )}
        {!exclusive && (
          <DockButton
            label="Tools"
            icon={<Shapes />}
            sheet
            open={toolsOpen && !onContextual}
            disabled={!ribbon}
            onClick={() =>
              // From Edit the sheet stays open and goes to the app's own tab.
              toggleSheet(toolsOpen && !onContextual, () => openPhoneSheet('tools'))
            }
          />
        )}
        {editLabel && (
          <DockButton
            label={exclusive ? editLabel : EDIT_LABEL}
            name={exclusive ? undefined : contextualDockName(editLabel)}
            icon={<PencilRuler />}
            sheet
            contextual
            open={editOpen}
            onClick={() => toggleSheet(editOpen, () => openPhoneSheet('tools', edited?.id))}
          />
        )}
        {!exclusive && (
          <DockButton
            label="Properties"
            icon={<SlidersHorizontal />}
            open={rightOpen}
            disabled={!layout?.setRightOpen}
            onClick={() => {
              closePhoneSheet()
              layout?.setRightOpen?.(!rightOpen)
            }}
          />
        )}
        <DockButton
          label="View"
          icon={<Eye />}
          sheet
          open={viewOpen}
          disabled={!layout}
          onClick={() => toggleSheet(viewOpen, () => openPhoneSheet('view'))}
        />
      </nav>
    </>
  )
}

function DockButton({
  label,
  name,
  icon,
  open,
  sheet,
  contextual,
  disabled,
  onClick,
}: {
  label: string
  /** The accessible name, where it says more than the label. */
  name?: string
  icon: ReactNode
  open: boolean
  /** Opens one of the dock's own sheets (the focus returns here). */
  sheet?: boolean
  contextual?: boolean
  disabled?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      className="phone-dock-button"
      aria-label={name}
      aria-expanded={open}
      data-sheet-button={sheet ? '' : undefined}
      data-contextual={contextual || undefined}
      disabled={disabled}
      onClick={onClick}
    >
      <span className="phone-dock-icon">{icon}</span>
      <span className="phone-dock-label">{label}</span>
    </button>
  )
}
