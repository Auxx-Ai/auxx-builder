import { useLayoutEffect, useMemo } from 'react'
import { useThree } from '@react-three/fiber'
import { CanvasTexture, LinearFilter, SRGBColorSpace } from 'three'
import { type ResolvedViewBackground, resolveViewBackground } from '../config/view-background'
import { usePreference } from '../shell/preferences/hooks'
import type { PreferenceApp } from '../shell/preferences/types'
import { useDarkMode } from '../ui/lib/theme'

/**
 * The view background of `app` in the current app theme (preference `general.viewBackground`,
 * `src/config/view-background.ts`), following changes to either.
 */
export function useViewBackground(app: PreferenceApp): ResolvedViewBackground {
  const preference = usePreference('general.viewBackground', app)
  const appDark = useDarkMode()
  return useMemo(() => resolveViewBackground(preference, appDark), [preference, appDark])
}

/**
 * Whether a model view's scene draws on the view background: on screen and not Walk or a sheet
 * (Walk keeps its studio room, sheets and off-screen pictures paper white).
 */
export const drawsViewBackground = (props: {
  walk?: unknown
  sheet?: unknown
  exportMode?: boolean
  offscreen?: boolean
}) => !props.walk && !props.sheet && !props.exportMode && !props.offscreen

/**
 * The palette darkness a model view's scene draws with: the view background's where it draws on
 * one, else the app theme's.
 */
export function useSceneDark(props: Parameters<typeof drawsViewBackground>[0]): boolean {
  const background = useViewBackground('builder')
  const appDark = useDarkMode()
  return drawsViewBackground(props) ? background.dark : appDark
}

/**
 * The background as `scene.background`: a screen-filling vertical gradient (a two-pixel-wide
 * texture), cleared when unmounted. A solid background is a gradient of one colour.
 */
export function GradientBackground({ top, bottom }: { top: string; bottom: string }) {
  const scene = useThree((state) => state.scene)
  const invalidate = useThree((state) => state.invalidate)
  const texture = useMemo(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 2
    canvas.height = 256
    const context = canvas.getContext('2d')
    if (context) {
      const gradient = context.createLinearGradient(0, 0, 0, canvas.height)
      gradient.addColorStop(0, top)
      gradient.addColorStop(1, bottom)
      context.fillStyle = gradient
      context.fillRect(0, 0, canvas.width, canvas.height)
    }
    const map = new CanvasTexture(canvas)
    map.colorSpace = SRGBColorSpace
    map.magFilter = LinearFilter
    map.minFilter = LinearFilter
    map.generateMipmaps = false
    return map
  }, [top, bottom])
  useLayoutEffect(() => {
    scene.background = texture
    invalidate()
    return () => {
      if (scene.background === texture) scene.background = null
      texture.dispose()
      invalidate()
    }
  }, [scene, texture, invalidate])
  return null
}
