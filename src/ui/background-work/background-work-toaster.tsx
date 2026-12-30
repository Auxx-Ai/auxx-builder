/**
 * The shell's `Toaster`, lifted above the background work card only while the card sits in the
 * bottom-right toast area (FLT20), by a live offset from its measured box, moving on the surface's
 * curve. Elsewhere, Sonner's default place. Tile windows' toasters are not this one (FLT24).
 */
import { type CSSProperties } from 'react'
import { TOASTER_STYLE, Toaster } from '../components/sonner'
import { FLOATING_MOTION } from '../floating/motion'
import { useBackgroundToastLift } from './use-background-work'

const LIFTING_STYLE = { ...TOASTER_STYLE, transition: `bottom ${FLOATING_MOTION}` } as CSSProperties

export function BackgroundWorkToaster() {
  const lift = useBackgroundToastLift()
  return (
    <Toaster
      style={LIFTING_STYLE}
      {...(lift === null ? {} : { offset: { bottom: lift }, mobileOffset: { bottom: lift } })}
    />
  )
}
