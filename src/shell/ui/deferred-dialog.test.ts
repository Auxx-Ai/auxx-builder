import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { deferredDialog } from './deferred-dialog'

vi.mock('../../ui/components/sonner', () => ({ toast: { error: vi.fn() } }))

/** What React needs of a container for components that draw nothing. */
function container() {
  const listen = { addEventListener() {}, removeEventListener() {} }
  const doc = { nodeType: 9, nodeName: '#document', activeElement: null, ...listen }
  const win = { ...globalThis, ...listen, document: doc, HTMLIFrameElement: class {} }
  Object.assign(doc, { defaultView: win })
  vi.stubGlobal('window', win)
  vi.stubGlobal('document', doc)
  const element = { nodeType: 1, nodeName: 'DIV', tagName: 'DIV', ownerDocument: doc, ...listen }
  return element as unknown as HTMLElement
}

it('closes on a failed load, asks again when reopened, and stays mounted once loaded', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const shown: boolean[] = []
  const Body = ({ open }: { open: boolean; onOpenChange: (open: boolean) => void }) => {
    shown.push(open)
    return null
  }
  const load = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(Body)
  const Dialog = deferredDialog<Parameters<typeof Body>[0]>(load)
  const root = createRoot(container())
  const onOpenChange = vi.fn()
  const show = (open: boolean) =>
    act(async () => root.render(createElement(Dialog, { open, onOpenChange })))
  await show(false)
  expect(load).not.toHaveBeenCalled()
  await show(true)
  expect(onOpenChange).toHaveBeenCalledWith(false)
  await show(false)
  await show(true)
  expect(shown.at(-1)).toBe(true)
  await show(false)
  expect(shown.at(-1)).toBe(false)
  expect(load).toHaveBeenCalledTimes(2)
  await act(async () => root.unmount())
})
