import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { APP_KEEP_ALIVE } from '../config/app-switching-policy'
import {
  PortalContainerProvider,
  usePortalContainer,
  withPortalContainer,
} from '../ui/components/portal-container'
import {
  AppVisibilityProvider,
  type KeptApp,
  nextKeptAppRelease,
  releaseKeptApps,
  showKeptApp,
  useAppShown,
  useAppVisibility,
} from './app-visibility'
import {
  closedIds,
  noteDocumentTabsClosed,
  onCloseAppRequest,
  onDocumentTabsClosed,
  requestCloseApp,
} from './document-tabs-closed'

const shown = (kind: KeptApp['kind']): KeptApp => ({ kind, hiddenAt: null })

describe('apps kept alive (ASW-6)', () => {
  it('shows the app of the route and hides the one shown before', () => {
    const first = showKeptApp([], 'pdf', 1, 2)
    expect(first).toEqual([shown('pdf')])
    const second = showKeptApp(first, 'design', 5, 2)
    expect(second).toEqual([{ kind: 'pdf', hiddenAt: 5 }, shown('design')])
    // Back to the PDF app: the same instance is shown again, the design app hidden.
    const third = showKeptApp(second, 'pdf', 9, 2)
    expect(third).toEqual([{ kind: 'design', hiddenAt: 9 }, shown('pdf')])
  })

  it('keeps the list when the app shown does not change', () => {
    const kept = showKeptApp(showKeptApp([], 'pdf', 1, 2), 'design', 2, 2)
    expect(showKeptApp(kept, 'design', 3, 2)).toBe(kept)
  })

  it('keeps at most the hidden apps the limit allows, the one hidden longest dropped first', () => {
    let kept = showKeptApp([], 'design', 1, 1)
    kept = showKeptApp(kept, 'pdf', 2, 1)
    kept = showKeptApp(kept, 'estimator', 3, 1)
    expect(kept).toEqual([{ kind: 'pdf', hiddenAt: 3 }, shown('estimator')])
    // No hidden app at all (a target without the other apps).
    expect(showKeptApp(kept, 'design', 4, 0)).toEqual([shown('design')])
    // S3: two hidden apps, so all three of today's apps stay.
    let all = showKeptApp([], 'design', 1, APP_KEEP_ALIVE.maxHidden)
    all = showKeptApp(all, 'pdf', 2, APP_KEEP_ALIVE.maxHidden)
    all = showKeptApp(all, 'estimator', 3, APP_KEEP_ALIVE.maxHidden)
    expect(all.map((app) => app.kind)).toEqual(['design', 'pdf', 'estimator'])
  })

  it('releases a hidden design app after its time, never the app shown', () => {
    const releases = { design: APP_KEEP_ALIVE.designReleaseAfterMs }
    const kept: KeptApp[] = [
      { kind: 'design', hiddenAt: 1000 },
      { kind: 'pdf', hiddenAt: 0 },
    ]
    expect(nextKeptAppRelease(kept, releases)).toBe(1000 + APP_KEEP_ALIVE.designReleaseAfterMs)
    expect(releaseKeptApps(kept, 1000 + APP_KEEP_ALIVE.designReleaseAfterMs - 1, releases)).toBe(
      kept,
    )
    expect(releaseKeptApps(kept, 1000 + APP_KEEP_ALIVE.designReleaseAfterMs, releases)).toEqual([
      { kind: 'pdf', hiddenAt: 0 },
    ])
    expect(nextKeptAppRelease([shown('design')], releases)).toBeNull()
    expect(releaseKeptApps([shown('design')], Number.MAX_SAFE_INTEGER, releases)).toEqual([
      shown('design'),
    ])
  })

  it('tells an app whether it is shown; outside the router every app is', () => {
    function Probe() {
      const visibility = useAppVisibility()
      return createElement('i', {}, `${visibility.kind}:${useAppShown()}`)
    }
    expect(renderToStaticMarkup(createElement(Probe))).toBe('<i>null:true</i>')
    expect(
      renderToStaticMarkup(
        createElement(AppVisibilityProvider, {
          value: { kind: 'pdf', shown: false },
          children: createElement(Probe),
        }),
      ),
    ).toBe('<i>pdf:false</i>')
  })

  it('portals into the body outside a slot', () => {
    function Probe() {
      return createElement('i', {}, String(usePortalContainer() === undefined))
    }
    expect(renderToStaticMarkup(createElement(Probe))).toBe('<i>true</i>')
  })

  it('renders no overlay portal while its app is hidden', () => {
    const Portal = withPortalContainer((props: { container?: Element | null; children?: string }) =>
      createElement('b', {}, props.children),
    )
    const render = (hidden: boolean) =>
      renderToStaticMarkup(
        createElement(PortalContainerProvider, {
          value: { container: null, hidden },
          children: createElement(Portal, { children: 'menu' }),
        }),
      )
    expect(render(false)).toBe('<b>menu</b>')
    expect(render(true)).toBe('')
  })
})

describe('document-tabs-closed', () => {
  describe('document tabs closed (PRM-9)', () => {
    it('names what left between two lists', () => {
      expect(closedIds(['a', 'b', 'c'], ['c', 'a'])).toEqual(['b'])
      expect(closedIds([], ['a'])).toEqual([])
      expect(closedIds(['a'], [])).toEqual(['a'])
    })

    it('tells the listeners, and nothing for an empty list', () => {
      const heard: string[][] = []
      const off = onDocumentTabsClosed((closed) => heard.push(closed.map((ref) => ref.id)))
      noteDocumentTabsClosed([])
      noteDocumentTabsClosed([{ kind: 'pdf', id: 'a' }])
      off()
      noteDocumentTabsClosed([{ kind: 'pdf', id: 'b' }])
      expect(heard).toEqual([['a']])
    })

    it('asks the shell by app: true when it took the close, false with none or outside a project', () => {
      expect(requestCloseApp('pdf')).toBe(false)
      let inProject = true
      const asked: string[] = []
      const off = onCloseAppRequest((app) => {
        asked.push(app)
        return inProject
      })
      expect(requestCloseApp('pdf')).toBe(true)
      inProject = false
      expect(requestCloseApp('estimator')).toBe(false)
      off()
      expect(requestCloseApp('design')).toBe(false)
      expect(asked).toEqual(['pdf', 'estimator'])
    })
  })
})
