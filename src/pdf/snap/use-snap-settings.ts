/**
 * The PDF app's snap preferences (`./settings.ts`) in a component, apart from them so they load
 * without React. Live: a change in Preferences, another tab or, signed in, another device reaches
 * them; only a change writes them.
 */
import { type Dispatch, type SetStateAction, useCallback, useMemo, useRef } from 'react'
import type { SnapSettings } from '../../editor/snap/settings'
import { setPreference } from '../../shell/preferences'
import { usePreference } from '../../shell/preferences/hooks'
import {
  DEFAULT_PDF_LINEWORK_SNAP_OPTIONS,
  type PdfLineworkSnapOptions,
  pdfSnapPreferenceFromText,
  pdfSnapPreferenceText,
  sameLineworkOptions,
} from './settings'

/** The PDF app's snap settings and their setter (`useState`'s shape). */
export function usePdfSnapSettings(): [SnapSettings, Dispatch<SetStateAction<SnapSettings>>] {
  const text = usePreference('snapping.pdfModes', 'pdf')
  const settings = useMemo(() => pdfSnapPreferenceFromText(text), [text])
  const latest = useRef(settings)
  latest.current = settings
  const set = useCallback((next: SetStateAction<SnapSettings>) => {
    const value = typeof next === 'function' ? next(latest.current) : next
    latest.current = value
    setPreference('snapping.pdfModes', pdfSnapPreferenceText(value), 'pdf')
  }, [])
  return [settings, set]
}

/** The PDF app's linework snap options and their setter (`useState`'s shape). */
export function usePdfLineworkSnapOptions(): [
  PdfLineworkSnapOptions,
  Dispatch<SetStateAction<PdfLineworkSnapOptions>>,
] {
  const joinDashed = usePreference('snapping.joinDashed', 'pdf')
  const snapHatching = usePreference('snapping.snapHatching', 'pdf')
  const snapToAnnotation = usePreference('snapping.snapToAnnotation', 'pdf')
  const options = useMemo(() => {
    const read = { joinDashed, snapHatching, snapToAnnotation }
    return sameLineworkOptions(read, DEFAULT_PDF_LINEWORK_SNAP_OPTIONS)
      ? DEFAULT_PDF_LINEWORK_SNAP_OPTIONS
      : read
  }, [joinDashed, snapHatching, snapToAnnotation])
  const latest = useRef(options)
  latest.current = options
  const set = useCallback((next: SetStateAction<PdfLineworkSnapOptions>) => {
    const value = typeof next === 'function' ? next(latest.current) : next
    latest.current = value
    setPreference('snapping.joinDashed', value.joinDashed, 'pdf')
    setPreference('snapping.snapHatching', value.snapHatching, 'pdf')
    setPreference('snapping.snapToAnnotation', value.snapToAnnotation, 'pdf')
  }, [])
  return [options, set]
}

/**
 * The snap menu's Guide lines switch: whether the guide lines are snapped to (on by default), and
 * its setter.
 */
export function usePdfGuideLineSnap(): [boolean, (on: boolean) => void] {
  const on = usePreference('snapping.snapGuideLines', 'pdf')
  const set = useCallback((next: boolean) => {
    setPreference('snapping.snapGuideLines', next, 'pdf')
  }, [])
  return [on, set]
}
