/**
 * The PDF app's canvas bar on a phone and a tablet: one row of 44 px buttons with what reading and
 * drawing need, the page control first. Everything else of the desktop's bar is behind it with its
 * name: in the phone's View sheet, behind a tablet's Display button.
 */
import { ChevronLeft, ChevronRight, Fullscreen } from 'lucide-react'
import type { ReactNode } from 'react'
import type { ToolbarItem } from '../../shell/actions/registry'
import { closePhoneSheet } from '../../shell/ui/phone/phone-shell-store'
import { PhoneViewExtra } from '../../shell/ui/phone/phone-view-extra'
import { canvasToolbarIcon } from '../../ui/canvas-toolbar-icons'
import type { ColourIconId } from '../../ui/colour-icons/action-icon'
import { IconButton } from '../../ui/components/icon-button'
import { DisplayPopover } from '../../ui/display-controls'
import { RecordPicker } from '../../ui/record-picker'
import type { PdfPage } from '../model/document'
import { pageIndexOf } from './format'
import './pdf-touch-toolbar.css'

export interface PdfTouchPages {
  pages: readonly Pick<PdfPage, 'id' | 'label'>[]
  pageId: string | null
  onStep(step: 'previous' | 'next'): void
  onGoToPage(pageId: string): void
}

type Items = readonly ToolbarItem<ColourIconId>[]

/** On the bar; the other buttons are display controls. */
const ON_BAR: ReadonlySet<string> = new Set(['select', 'pan', 'select-text', 'fit-page'])
const ON_PHONE_BAR: ReadonlySet<string> = new Set(['select'])

/** Selection options has the desktop Fit page's look; the two stand side by side here. */
const iconOf = (item: Items[number]) =>
  item.id === 'fit-page' ? Fullscreen : canvasToolbarIcon(item.id, item.icon)
/** A tile's name where the action's is too long for it. */
const TILE_NAMES: Partial<Record<string, string>> = {
  'rotate-view-counterclockwise': 'Rotate left',
  'rotate-view-clockwise': 'Rotate right',
}

/** They change what the canvas shows a step at a time: the phone's sheet stays open for the next. */
const STEPS: ReadonlySet<string> = new Set([
  'zoom-in',
  'zoom-out',
  'rotate-view-counterclockwise',
  'rotate-view-clockwise',
])

const named = (items: Items, group: string) =>
  items.filter((item) => !item.tab && item.group === group)

export function PdfTouchToolbar({
  phone,
  items,
  pageControl,
  threeD,
  selectionOptions,
  snap,
  levels,
}: {
  phone: boolean
  items: Items
  /** Absent on a board. */
  pageControl?: PdfTouchPages
  /** The PDF's pages are shown: 3D view follows them. */
  threeD: boolean
  selectionOptions?: ReactNode
  snap?: ReactNode
  levels?: ReactNode
}) {
  const bar = phone ? ON_PHONE_BAR : ON_BAR
  const all = [
    ...named(items, 'navigation'),
    ...(threeD ? items.filter((item) => item.id === 'takeoff-3d') : []),
    ...named(items, 'camera'),
  ]
  const display = (
    <div className="pdf-touch-display">
      <div className="pdf-touch-display-grid">
        {all
          .filter((item) => !bar.has(item.id))
          .map((item) => (
            <TileButton key={item.id} item={item} />
          ))}
      </div>
      {levels && <div className="pdf-touch-display-levels">{levels}</div>}
    </div>
  )
  const onBar = (ids: readonly string[]) =>
    ids.flatMap((id) => {
      const item = all.find((entry) => entry.id === id)
      return item && bar.has(id) ? [<BarButton key={id} item={item} />] : []
    })
  return (
    <>
      <nav
        className="scene-toolbar touch-scene-toolbar pdf-touch-toolbar"
        aria-label="Navigation and history"
      >
        {pageControl && pageControl.pages.length > 1 && <PageControl {...pageControl} />}
        <div className="toolbar-group">
          {onBar(['select', 'pan', 'select-text'])}
          {selectionOptions}
        </div>
        {!phone && (
          <div className="toolbar-group" role="group" aria-label="Camera">
            {onBar(['fit-page'])}
          </div>
        )}
        {snap}
        {!phone && <DisplayPopover>{display}</DisplayPopover>}
      </nav>
      {phone && <PhoneViewExtra>{display}</PhoneViewExtra>}
    </>
  )
}

function BarButton({ item }: { item: Items[number] }) {
  const Icon = iconOf(item)
  return (
    <IconButton
      wrap={item.disabled}
      data-toolbar-item={item.id}
      variant="ghost"
      size="icon-xs"
      label={item.label}
      tooltip={item.title}
      disabledReason={item.disabledReason}
      aria-pressed={item.pressed}
      disabled={item.disabled}
      onClick={() => item.run()}
    >
      {Icon && <Icon />}
    </IconButton>
  )
}

function TileButton({ item }: { item: Items[number] }) {
  const Icon = iconOf(item)
  return (
    <button
      type="button"
      data-toolbar-item={item.id}
      aria-pressed={item.pressed}
      disabled={item.disabled}
      aria-label={item.label}
      title={item.disabled ? item.disabledReason : undefined}
      onClick={() => {
        if (!STEPS.has(item.id)) closePhoneSheet()
        item.run()
      }}
    >
      {Icon && <Icon />}
      <span>{TILE_NAMES[item.id] ?? item.label}</span>
    </button>
  )
}

/** ‹ 3 / 24 ›: the arrows turn the page, the number opens the list of pages. */
function PageControl({ pages, pageId, onStep, onGoToPage }: PdfTouchPages) {
  const index = pageIndexOf(pages, pageId)
  return (
    <div className="toolbar-group pdf-touch-pages" role="group" aria-label="Page">
      <IconButton
        variant="ghost"
        size="icon-xs"
        label="Previous page"
        disabled={index === null || index <= 0}
        onClick={() => onStep('previous')}
      >
        <ChevronLeft />
      </IconButton>
      <RecordPicker
        aria-label="Go to page"
        searchPlaceholder="Search pages…"
        emptyText="No page matches"
        side="top"
        contentClassName="w-64 max-w-[calc(100vw-16px)]"
        leaveFocusOnChoose
        value={pageId ?? ''}
        onValueChange={onGoToPage}
        groups={[]}
        getMenuGroups={() => [
          {
            id: 'pages',
            options: pages.map((page, at) => {
              const number = String(at + 1)
              const own = page.label && page.label !== number
              return {
                value: page.id,
                title: own ? page.label : `Page ${number}`,
                ...(own ? { trailing: number, keywords: [number] } : {}),
              }
            }),
          },
        ]}
        trigger={
          <button type="button" aria-label="Go to page" data-testid="touch-page">
            <strong>{index === null ? '–' : index + 1}</strong>
            <span> / {pages.length}</span>
          </button>
        }
      />
      <IconButton
        variant="ghost"
        size="icon-xs"
        label="Next page"
        disabled={index === null || index >= pages.length - 1}
        onClick={() => onStep('next')}
      >
        <ChevronRight />
      </IconButton>
    </div>
  )
}
