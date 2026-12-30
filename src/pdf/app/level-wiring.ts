/**
 * The PDF app's level navigation: the scene toolbar's Levels group built from the drawing index of
 * the project's PDFs (`readLevelNavigation`), ⌥↑ / ⌥↓ (`level-up`, `level-down` in `./actions.ts`),
 * clickable match lines, and the navigator lent to the agent's `goto_view`.
 *
 * Every jump goes through `jump`, the links' own (`usePdfLinks().jump`): the place left is pushed on
 * Back's stack and the target shown as a followed link's is, opening or switching to another member
 * PDF's tab. The menus follow the page and the committed camera; a jump reads the live one.
 *
 * A page is named by its real document (`pageDocument`, the store's `pageDocumentOf`): on a
 * project's sheets tab a sheet file's (`sf-<sha256>`), as the index names it, never the tab's id.
 */
import { watchRememberedLevelPage } from './remembered-level-page'
import { useEffect, useMemo, useRef, useState } from 'react'
import { PDF_PAGE_VIEW } from '../../config/pdf-policy'
import { pdfLiveCameras } from '../workspace/camera-store'
import type { Point2 } from '../../geometry/vec2'
import { sheetToSheetLinks } from '../../persistence/set-findings'
import { aspectName, type AspectDef, GENERAL_ASPECT } from '../drawing-index/aspects'
import {
  disciplineLabel,
  isCurrentView,
  type JumpRequest,
  jumpTarget,
  type LevelNavigation,
  levelsMenu,
  matchLineAt,
  type NavLevel,
  type NavPlace,
  rangeShort,
  readLevelNavigation,
  viewLabel,
} from '../drawing-index/level-navigation'
import { indexReadingText } from '../drawing-index/index-readiness'
import { elevationText, type ListedLevel } from '../drawing-index/level-list'
import { type LevelJumpPlace, lendLevelNavigator } from '../drawing-index/level-navigator'
import type { DrawingIndexData } from '../drawing-index/use-drawing-index'
import type { PdfLinkPlace } from '../links/use-pdf-links'
import type { PdfPageStore } from '../workspace/page-store'
import { liveOverlayStore } from '../overlay/live-overlay-store'
import type { PdfLevelsGroupProps, PdfLevelsMenuGroup } from './levels-toolbar'
import type { OtherViewGroup, OtherViewItem, OtherViewsMenu } from './other-view-picker'
import { levelStepReason } from './level-step-reason'

/** How near a click must be to a match line to follow it, CSS px. */
export const MATCH_LINE_PICK_PX = 6

export interface PdfLevelsHost {
  data: DrawingIndexData
  /**
   * The active tab is of a project: a member PDF of the open project, a project's sheets tab, or
   * a PDF whose project's index is read (else levels have no list to read).
   */
  inProject: boolean
  activeId: string | null
  /** Quiet camera changes update the displayed navigation only when its meaning changes. */
  presentationId?: string | null
  pageStore?: PdfPageStore
  /** Page-owned controls refresh themselves after camera motion rests. */
  localViewport?: boolean
  pageId: string | null
  /** The real document of a page of the active tab (`pageDocumentOf`); null: not its page. */
  pageDocument(pageId: string): string | null
  /** The committed camera's centre on the page, page mm (the menus follow it). */
  centerMm: Point2 | null
  aspects: readonly AspectDef[]
  /** The active tab's place now (the live camera), or null. */
  livePlace(): NavPlace | null
  /** The links' jump: Back's stack, then the place shown. */
  jump(place: PdfLinkPlace): void
  /** Tells a refusal (a toast). */
  refused(message: string): void
  /** Narrows where a level, discipline or aspect jump lands (Stitch view); absent: no narrowing. */
  narrowJump?(): JumpRequest['narrow'] | null
}

export interface PdfLevels {
  group: PdfLevelsGroupProps
  /** Toolbar projection for the page currently shown in a presentation. */
  groupFor(pageId: string | null): PdfLevelsGroupProps
  /**
   * The Overlay menu's Other view…: every view at a level but the one here, by level (highest
   * first); choosing one overlays it on this view. Null with no view at a level here.
   */
  otherViews: OtherViewsMenu | null
  otherViewsFor(pageId: string | null): OtherViewsMenu | null
  /** The view shown and the level it is at (a typical floor's remembered level, LG19), or null. */
  focus: NavLevel | null
  /** Resolve the current page's view without relying on the last app render. */
  focusNow(): NavLevel | null
  /** The level a jump chose, remembered while its view is shown, or null. */
  jumpedTo: NavLevel | null
  /** The level list and fits read once (shared with the live overlays); null outside a project. */
  nav: LevelNavigation | null
  /** Why ⌥↓ / ⌥↑ cannot step now, or null. */
  stepReason(direction: 'down' | 'up'): string | null
  step(direction: 'down' | 'up'): void
  /** A click at `point` on a page of the active PDF: follows a match line there; true when taken. */
  pagePoint(pageId: string, point: Point2, mmPerPixel: number): boolean
}

const linkPlaceOf = (place: LevelJumpPlace): PdfLinkPlace =>
  'boxMm' in place
    ? { documentId: place.documentId, pageId: place.pageId, view: null, region: place.boxMm }
    : {
        documentId: place.documentId,
        pageId: place.pageId,
        view: { centerMm: { ...place.centerMm }, zoom: place.zoom },
      }

/** A level's elevation for `discipline` (its own, else the first known), mm; null when none. */
const elevationOf = (level: ListedLevel, discipline: string | null): number | null =>
  (level.elevations.find((each) => each.discipline === discipline) ?? level.elevations[0])
    ?.elevationMm ?? null

export function projectLevelGroup({
  pageId,
  host,
  nav,
  remembered,
  run,
}: {
  pageId: string | null
  host: PdfLevelsHost
  nav: LevelNavigation | null
  remembered: NavLevel | null
  run(request: JumpRequest): void
}): PdfLevelsGroupProps {
  const { activeId, data, inProject, aspects } = host
  const documentId = activeId && pageId ? host.pageDocument(pageId) : null
  const livePlace = host.livePlace()
  const liveCenter = livePlace?.pageId === pageId ? livePlace.centerMm : null
  const menu =
    nav && documentId && pageId ? levelsMenu(nav, documentId, pageId, liveCenter, remembered) : null
  const reading =
    data.reading && !(pageId && data.job?.finished[pageId]) ? indexReadingText(data.reading) : null
  const off = (reason: string): PdfLevelsGroupProps => ({
    disabledReason: reason,
    level: null,
    discipline: null,
    aspect: null,
    down: null,
    up: null,
  })
  if (!inProject) return off('Open the PDF in a project to step through its levels')
  if (!nav)
    return off(
      reading ??
        (data.loading
          ? indexReadingText(null)
          : 'Nothing is indexed yet: analyze the drawings (Drawing index)'),
    )
  if (!nav.list.levels.length)
    return off(reading ?? 'No levels read yet: analyze the drawings (Drawing index)')
  if (!menu || menu.reason || !menu.level || !menu.current)
    return off(reading ?? menu?.reason ?? 'This page has no plan view at a level of the project')
  const { level, current } = menu
  const discipline = disciplineLabel(menu.discipline)
  // Levels only (LG18): their views are the Discipline picker's.
  const levelGroups: PdfLevelsMenuGroup[] = [
    {
      label: 'Levels',
      items: menu.levels.map(({ level: each, views }) => {
        const elevation = elevationOf(each, menu.discipline)
        const typical = views.find((view) => view.range)
        return {
          id: `level:${each.id}`,
          label: each.name,
          ...(typical
            ? {
                note: `${typical.sheetNumber ?? typical.documentName} typ. ${rangeShort(typical)}`,
              }
            : {}),
          ...(elevation !== null ? { detail: elevationText(elevation) } : {}),
          keywords: [...each.aliases, ...(elevation !== null ? [elevationText(elevation)] : [])],
          current: each.id === level.id,
          ...(views.length || each.id === level.id
            ? {}
            : { disabledReason: `No ${discipline.toLowerCase()} view` }),
          run: () => run({ level: each.id }),
        }
      }),
    },
  ]
  const disciplineGroups: PdfLevelsMenuGroup[] = menu.disciplines.map((each) => {
    const label = disciplineLabel(each.discipline)
    const views = each.views.map((view) => ({
      id: `view:${view.key}`,
      label: viewLabel(view, aspects),
      keywords: [view.sheetNumber ?? '', view.view.title ?? '', label].filter(Boolean),
      current: view.key === current.key,
      run: () => run({ view: view.key }),
    }))
    return {
      label,
      // Several views: the one covering this grid spot first, then each of them.
      items:
        views.length > 1
          ? [
              {
                id: `discipline:${each.discipline ?? ''}`,
                label: `${label} here`,
                detail: 'Covering this spot',
                run: () => run({ discipline: each.discipline }),
              },
              ...views,
            ]
          : views,
    }
  })
  const aspectGroups: PdfLevelsMenuGroup[] =
    menu.aspects.length > 1
      ? [
          {
            label: 'Aspect',
            items: menu.aspects.map((aspect) => ({
              id: `aspect:${aspect}`,
              label: aspectName(aspect, aspects),
              current: aspect === menu.aspect,
              run: () => run({ aspect }),
            })),
          },
        ]
      : []
  // The step's target named with the drawing it opens.
  const stepTarget = (direction: 'down' | 'up', name: string) => {
    if (!liveCenter || !documentId || !pageId) return name
    const place = { documentId, pageId, centerMm: liveCenter, zoom: 1 }
    const narrow = host.narrowJump?.() ?? null
    const asked = narrow ? { level: direction, narrow } : { level: direction }
    const target = jumpTarget(nav, place, asked, remembered, menu)
    return 'refusal' in target || !target.view.sheetNumber
      ? name
      : `${name} · ${target.view.sheetNumber}`
  }
  const step = (direction: 'down' | 'up') => {
    const target = direction === 'down' ? menu.below : menu.above
    return {
      target: target ? stepTarget(direction, target.name) : null,
      ...(target
        ? {}
        : {
            disabledReason: `No level ${direction === 'down' ? 'below' : 'above'} ${level.name} has a ${discipline.toLowerCase()} view`,
          }),
      run: () => run({ level: direction }),
    }
  }
  return {
    level: {
      label: current.range ? `${level.name} (typ. ${rangeShort(current)})` : level.name,
      groups: levelGroups,
    },
    discipline: { label: discipline, groups: disciplineGroups },
    aspect: aspectGroups.length
      ? { label: aspectName(menu.aspect ?? GENERAL_ASPECT, aspects), groups: aspectGroups }
      : null,
    down: step('down'),
    up: step('up'),
  }
}

export function usePdfLevels(host: PdfLevelsHost): PdfLevels {
  const latest = useRef(host)
  latest.current = host
  const { data, inProject, activeId, pageId, centerMm, aspects } = host
  const liveCenter = host.livePlace()?.centerMm ?? centerMm
  /** The page in view's real document. */
  const documentId = activeId && pageId ? host.pageDocument(pageId) : null
  const set = data.set
  // The whole project's index (`navigation`), never the panel's scope: ↑/↓ reach every level.
  const indexes = data.navigation ?? data.documents
  // From the worker the Drawing index and the settings page share (LR17), where it can run.
  const workerLevels = data.levels
  const nav = useMemo<LevelNavigation | null>(
    () =>
      inProject && indexes.length
        ? workerLevels !== undefined
          ? workerLevels && {
              list: workerLevels.list,
              fits: workerLevels.fits,
              links: sheetToSheetLinks(set?.sheetLinks) ?? [],
              register: set?.sheets,
              indexes,
            }
          : readLevelNavigation(indexes, {
              findings: data.findings,
              register: set?.sheets,
              members: set?.members,
              aspects,
              levels: set?.levels,
              rejectedLevels: set?.rejectedLevels,
              levelShifts: set?.levelShifts,
              grid: set?.grid,
              links: sheetToSheetLinks(set?.sheetLinks),
            })
        : null,
    [
      inProject,
      workerLevels,
      indexes,
      data.findings,
      set?.sheets,
      set?.members,
      set?.levels,
      set?.rejectedLevels,
      set?.levelShifts,
      set?.grid,
      set?.sheetLinks,
      aspects,
    ],
  )
  const navRef = useRef(nav)
  navRef.current = nav

  // The level the shown view is at (LG19): a typical floor opened at LEVEL 27 stays there while shown.
  const [at, setAt] = useState<NavLevel | null>(null)
  const atRef = useRef(at)
  atRef.current = at
  /** The remembered level's view was shown since the jump (see the effect below). */
  const seen = useRef(false)

  /** Runs a jump from the live place; the refusal is told. */
  const run = useRef((request: JumpRequest, from?: NavPlace) => {
    const navigation = navRef.current
    const place = from ?? latest.current.livePlace()
    if (!navigation || !place) return
    const narrow = latest.current.narrowJump?.() ?? null
    const asked = narrow ? { ...request, narrow } : request
    const target = jumpTarget(navigation, place, asked, atRef.current)
    if ('refusal' in target) {
      latest.current.refused(target.refusal)
      return
    }
    const next = target.levelId ? { viewKey: target.view.key, levelId: target.levelId } : null
    atRef.current = next
    seen.current = false
    setAt(next)
    latest.current.jump(linkPlaceOf(target.place))
  }).current

  // The navigator of `goto_view`.
  useEffect(
    () =>
      lendLevelNavigator({
        place: () => latest.current.livePlace(),
        pageDocument: (page) =>
          latest.current.activeId ? latest.current.pageDocument(page) : null,
        jump: (place) => latest.current.jump(linkPlaceOf(place)),
        // `copy_markups { toLevels }`: the list and fits read here.
        navigation: () => navRef.current,
      }),
    [],
  )

  const menu = useMemo(
    () =>
      nav && documentId && pageId ? levelsMenu(nav, documentId, pageId, liveCenter, at) : null,
    [nav, documentId, pageId, liveCenter?.x, liveCenter?.y, at],
  )

  const groupFor = (pageId: string | null) =>
    projectLevelGroup({ pageId, host: latest.current, nav, remembered: atRef.current, run })

  const group = useMemo(
    () => groupFor(pageId),
    [
      inProject,
      nav,
      data.loading,
      data.reading,
      data.job,
      menu,
      aspects,
      run,
      documentId,
      pageId,
      liveCenter?.x,
      liveCenter?.y,
      at,
    ],
  )

  // Saving a camera no longer renders PdfApp. Keep the level/view and the named ↑/↓ targets
  // accurate after a pan, without rendering the app when those displayed values stayed put.
  // Actions continue to use livePlace at the instant they run.
  const [, refreshViewport] = useState(0)
  const viewport = useRef({ host, nav, at, key: '' })
  viewport.current = {
    host,
    nav,
    at,
    key: JSON.stringify([
      menu?.current?.key,
      menu?.level?.id,
      group.down?.target,
      group.up?.target,
    ]),
  }
  const presentationId = host.presentationId ?? null
  useEffect(() => {
    if (!presentationId || !nav || (host.localViewport && !at)) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const moved = () => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        const current = viewport.current
        const place = current.host.livePlace()
        if (!current.nav || !place) return
        const nextMenu = levelsMenu(
          current.nav,
          place.documentId,
          place.pageId,
          place.centerMm,
          current.at,
        )
        const targetText = (direction: 'down' | 'up') => {
          const level = direction === 'down' ? nextMenu.below : nextMenu.above
          if (!level) return null
          const narrow = current.host.narrowJump?.() ?? null
          const request = narrow ? { level: direction, narrow } : { level: direction }
          const target = jumpTarget(current.nav!, place, request, current.at, nextMenu)
          return 'refusal' in target || !target.view.sheetNumber
            ? level.name
            : `${level.name} · ${target.view.sheetNumber}`
        }
        const key = JSON.stringify([
          nextMenu.current?.key,
          nextMenu.level?.id,
          targetText('down'),
          targetText('up'),
        ])
        if (key !== current.key) refreshViewport((n) => n + 1)
      }, PDF_PAGE_VIEW.viewRestMs)
    }
    const stop = pdfLiveCameras.subscribe(presentationId, moved)
    return () => {
      stop()
      clearTimeout(timer)
    }
  }, [presentationId, nav, host.localViewport, at])

  const otherViewsFor = (currentPage: string | null): OtherViewsMenu | null => {
    const place = latest.current.livePlace()
    const document = currentPage ? latest.current.pageDocument(currentPage) : null
    const hereMenu =
      nav && currentPage && document
        ? levelsMenu(
            nav,
            document,
            currentPage,
            place?.pageId === currentPage ? place.centerMm : null,
            atRef.current,
          )
        : null
    const here = hereMenu?.current ?? null
    if (!nav || !here) return null
    const target = { documentId: here.documentId, viewId: here.view.entryId }
    // A typical floor once, under its highest level.
    const listed = new Set<string>()
    const groups = [...nav.list.levels].reverse().flatMap((each): OtherViewGroup[] => {
      const items = each.views
        .filter(
          (view) => view.key !== here.key && isCurrentView(nav, view) && !listed.has(view.key),
        )
        .map((view): OtherViewItem => {
          const custom = {
            target,
            sources: [{ documentId: view.documentId, viewId: view.view.entryId }],
          }
          return {
            id: `overlay:${view.key}`,
            label: viewLabel(view, aspects),
            detail: disciplineLabel(view.discipline),
            keywords: [each.name, ...each.aliases, view.view.title ?? ''].filter(Boolean),
            view,
            custom,
            run: () => liveOverlayStore().choose(custom),
          }
        })
      for (const item of items) listed.add(item.view.key)
      return items.length ? [{ label: each.name, items }] : []
    })
    return groups.length
      ? {
          label: 'Other view',
          groups,
          target,
          currentLevel: hereMenu?.level?.name ?? null,
          nav,
          aspects,
          project: latest.current.data.set ?? null,
        }
      : null
  }
  const otherViews = useMemo(() => otherViewsFor(pageId), [nav, menu?.current?.key, aspects])

  // A command can run after scrolling changed pages without rendering the app. Re-evaluate its
  // availability against the live place; never reuse the previously rendered toolbar's group.
  const stepReason = (direction: 'down' | 'up'): string | null => {
    const current = latest.current
    const navigation = navRef.current
    const place = current.livePlace()
    const nextMenu =
      navigation && place
        ? levelsMenu(navigation, place.documentId, place.pageId, place.centerMm, atRef.current)
        : null
    const nextReading =
      current.data.reading && !(place?.pageId && current.data.job?.finished[place.pageId])
        ? indexReadingText(current.data.reading)
        : null
    return levelStepReason({
      inProject: current.inProject,
      hasNavigation: !!navigation,
      hasLevels: !!navigation?.list.levels.length,
      loading: current.data.loading,
      reading: nextReading,
      menu: nextMenu,
      direction,
    })
  }

  // Leaving the view the level was remembered for (a tab, a link) forgets it: opened again any
  // other way, a typical floor starts at its lowest level. Only once the view was shown, as the
  // jump's page arrives after the jump.
  const shownKey = menu?.current?.key ?? null
  useEffect(() => {
    const remembered = atRef.current
    if (!remembered) return
    if (shownKey === remembered.viewKey) seen.current = true
    else if (seen.current) {
      seen.current = false
      atRef.current = null
      setAt(null)
    }
  }, [shownKey])
  // A page may change independently of the app shell. Keep the same remembered-level
  // authority in sync, rendering the owner only if the remembered level actually clears.
  useEffect(() => {
    const { pageStore, presentationId } = host
    if (!pageStore || !presentationId) return
    return watchRememberedLevelPage({
      store: pageStore,
      presentationId,
      rememberedView: () => atRef.current?.viewKey ?? null,
      currentView: () => {
        const remembered = atRef.current
        const place = latest.current.livePlace()
        const navigation = navRef.current
        if (!remembered || !place || !navigation) return null
        return (
          levelsMenu(navigation, place.documentId, place.pageId, place.centerMm, remembered).current
            ?.key ?? ''
        )
      },
      wasShown: () => seen.current,
      markShown: () => {
        seen.current = true
      },
      forget: () => {
        seen.current = false
        atRef.current = null
        setAt(null)
      },
    })
  }, [host.pageStore, host.presentationId])

  const focus = useMemo<NavLevel | null>(
    () =>
      menu?.current && menu.level ? { viewKey: menu.current.key, levelId: menu.level.id } : null,
    [menu],
  )
  const focusNow = (): NavLevel | null => {
    const place = latest.current.livePlace()
    const navigation = navRef.current
    if (!place || !navigation) return null
    const current = levelsMenu(
      navigation,
      place.documentId,
      place.pageId,
      place.centerMm,
      atRef.current,
    )
    return current.current && current.level
      ? { viewKey: current.current.key, levelId: current.level.id }
      : null
  }

  return {
    group,
    groupFor,
    otherViews,
    otherViewsFor,
    focus,
    focusNow,
    jumpedTo: at,
    nav,
    stepReason,
    step: (direction) => {
      const reason = stepReason(direction)
      if (reason) latest.current.refused(reason)
      else run({ level: direction })
    },
    pagePoint: (page, point, mmPerPixel) => {
      const navigation = navRef.current
      const documentId = latest.current.activeId ? latest.current.pageDocument(page) : null
      if (!navigation || !documentId) return false
      const line = matchLineAt(navigation, documentId, page, point, MATCH_LINE_PICK_PX * mmPerPixel)
      if (!line?.sheet) return false
      const live = latest.current.livePlace()
      run(
        { sheet: line.sheet, atMm: point },
        { documentId, pageId: page, centerMm: point, zoom: live?.zoom ?? 1 },
      )
      return true
    },
  }
}
