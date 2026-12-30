import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { Platform } from './platform'
import { PlatformProvider, usePlatform } from './platform-context'

function Target() {
  return createElement('span', null, usePlatform().target)
}

describe('platform context', () => {
  it('gives the provided platform', () => {
    const platform = { target: 'shopify' } as Platform
    expect(
      renderToStaticMarkup(createElement(PlatformProvider, { platform }, createElement(Target))),
    ).toBe('<span>shopify</span>')
  })

  it('refuses to run without a provider', () => {
    expect(() => renderToStaticMarkup(createElement(Target))).toThrow(/PlatformProvider/)
  })
})
