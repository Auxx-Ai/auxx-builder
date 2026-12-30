import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { markup as parseHtml, textOf } from '../../../test-support/markup'
import type {
  WorkspaceOperations,
  WorkspaceState,
  WorkspaceSurfaceIdentity,
} from '../../workspace/contracts'
import { TooltipProvider } from '../../../ui/components/tooltip'
import { WorkspaceLayout, type WorkspaceLayoutProps } from './workspace-layout'

const state: WorkspaceState = {
  documentId: 'doc',
  preset: 'single',
  ratios: [0.5, 0.5, 0.5],
  tiles: [{ id: 'tile', presentationIds: ['a'], displayedPresentationId: 'a' }],
  presentations: { a: { id: 'a', target: { kind: 'view', viewId: 'plan' }, camera: null } },
  activePresentationId: 'a',
  maximizedTileId: null,
}

/** The layout under the provider the app root gives its tooltips. */
const markup = (props: WorkspaceLayoutProps) =>
  renderToStaticMarkup(createElement(TooltipProvider, null, createElement(WorkspaceLayout, props)))

const layout = (
  renderTileBand?: (identity: WorkspaceSurfaceIdentity) => ReactNode,
  renderActions?: () => ReactNode,
  tileBandEdge?: 'top' | 'bottom',
) =>
  markup({
    state,
    operations: { activate: vi.fn() } as unknown as WorkspaceOperations,
    viewName: () => 'Plan',
    renderPresentation: () => createElement('canvas'),
    ...(renderTileBand ? { renderTileBand } : {}),
    ...(tileBandEdge ? { tileBandEdge } : {}),
    ...(renderActions ? { renderActions } : {}),
  })

/** The one tile band: its edge and what it draws. */
const band = (html: string) => {
  const [node, ...more] = parseHtml(html)
    .all({ attrs: { 'data-edge': true } })
    .filter((each) => /\bworkspace-tile-band\b/.test(each.attrs.class ?? ''))
  expect(more).toEqual([])
  return { edge: node?.attrs['data-edge'], content: node && textOf(node) }
}

describe('tile band (SHB-3)', () => {
  it('takes no row without a band', () => {
    expect(layout()).not.toContain('workspace-tile-band')
    expect(layout(() => null)).not.toContain('workspace-tile-band')
  })

  it('draws a top band between the header and the surface', () => {
    const html = layout(() => createElement('b', null, 'bar'))
    expect(band(html)).toEqual({ edge: 'top', content: 'bar' })
    expect(html).not.toContain('data-edge="bottom"')
    expect(html.indexOf('</header>')).toBeLessThan(html.indexOf('workspace-tile-band'))
    expect(html.indexOf('workspace-tile-band')).toBeLessThan(html.indexOf('workspace-tile-surface'))
  })

  it('keeps the one slot at the bottom edge, so a move remounts nothing (CSS `order` places it)', () => {
    const html = layout(() => createElement('b', null, 'bar'), undefined, 'bottom')
    expect(band(html)).toEqual({ edge: 'bottom', content: 'bar' })
    expect(html).not.toContain('data-edge="top"')
    expect(html.indexOf('workspace-tile-band')).toBeLessThan(html.indexOf('workspace-tile-surface'))
  })

  it('leaves the action bar on the surface, under a top band (SHB2)', () => {
    const html = layout(
      (identity) => identity.presentationId,
      () => 'action',
    )
    expect(html.indexOf('workspace-tile-band')).toBeLessThan(html.indexOf('workspace-tile-actions'))
    expect(html.indexOf('workspace-tile-surface')).toBeLessThan(
      html.indexOf('workspace-tile-actions'),
    )
  })
})

describe('the tile `x` and expand (tile close, TC5, TC8, TC17)', () => {
  const buttonTag = (html: string, label: string) =>
    new RegExp(`<button[^>]*aria-label="${label}"[^>]*>`).exec(html)?.[0] ?? ''
  const twoTiles: WorkspaceState = {
    ...state,
    preset: 'side-by-side',
    tiles: [...state.tiles, { id: 'other', presentationIds: ['b'], displayedPresentationId: 'b' }],
    presentations: {
      ...state.presentations,
      b: { id: 'b', target: { kind: 'view', viewId: 'plan' }, camera: null },
    },
  }
  const render = (
    shown: WorkspaceState,
    onCloseLast?: () => void,
    closeRefusal?: WorkspaceOperations['closeRefusal'],
  ) =>
    markup({
      state: shown,
      operations: { activate: vi.fn(), closeRefusal } as unknown as WorkspaceOperations,
      viewName: () => 'Plan',
      renderPresentation: () => createElement('canvas'),
      onCloseLast,
    })

  it('draws Close tile after expand; with one tile expand is disabled and the `x` is not', () => {
    const html = render(state, vi.fn())
    expect(html.indexOf('aria-label="Maximize tile"')).toBeLessThan(
      html.indexOf('aria-label="Close tile"'),
    )
    expect(buttonTag(html, 'Maximize tile')).toContain(' disabled=""')
    expect(buttonTag(html, 'Close tile')).not.toContain(' disabled=""')
    expect(buttonTag(html, 'Close Plan tab')).not.toContain(' disabled=""')
  })

  it('enables expand with two tiles', () => {
    expect(buttonTag(render(twoTiles, vi.fn()), 'Maximize tile')).not.toContain(' disabled=""')
  })

  it('disables the last tile`s `x` and its only tab`s without a host close (the embed)', () => {
    const html = render(state)
    expect(buttonTag(html, 'Close tile')).toContain(' disabled=""')
    expect(buttonTag(html, 'Close Plan tab')).toContain(' disabled=""')
    expect(html).toContain('title="This workspace keeps its last tile."')
    // Beside another tile it closes, also there.
    expect(buttonTag(render(twoTiles), 'Close tile')).not.toContain(' disabled=""')
  })

  it('disables the `x` where the app refuses the tile`s tabs', () => {
    const html = render(state, vi.fn(), () => 'Finish the family before closing its view.')
    expect(buttonTag(html, 'Close tile')).toContain(' disabled=""')
    expect(html).toContain('title="Finish the family before closing its view."')
  })
})
