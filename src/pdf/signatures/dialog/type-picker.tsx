/**
 * Type: the text and a row of handwriting fonts, each shown as that text in that font. A preview is
 * drawn from the glyph outlines (`typedArt`), the very art a typed mark saves, not with a web font,
 * so what is picked is what is placed.
 *
 * The fonts are loaded by `useSignatureFonts`, only once a Type tab is shown (never when the
 * dialog opens): the page owns that hook, as a typed mark that is not on show may have to follow a
 * changed name.
 */
import { useEffect, useMemo, useState } from 'react'
import { Button } from '../../../ui/components/button'
import { Input } from '../../../ui/components/input'
import { Label } from '../../../ui/components/label'
import { Spinner } from '../../../ui/components/spinner'
import { cn } from '../../../ui/lib/utils'
import { loadSignatureFont, SIGNATURE_FONTS } from '../make/fonts'
import { missingCharacters, type SignatureFont, signatureLine, typedArt } from '../make/type'
import { SignatureMarkPreview } from '../mark-preview'
import { SIGNATURE_PAPER } from './parts'

/** The handwriting fonts as far as they are loaded. */
export interface SignatureFontsState {
  /** The opened fonts by id. */
  fonts: Readonly<Record<string, SignatureFont>>
  /** Why a font could not be loaded, by id. */
  failed: Readonly<Record<string, string>>
  /** Loads the failed fonts again. */
  retry(): void
}

const FONT_FAILED = 'The signature font could not be loaded.'

/**
 * The handwriting fonts, loaded once `enabled` is first true (a Type tab is shown). A font that
 * fails says why and can be tried again; the others still load.
 */
export function useSignatureFonts(
  enabled: boolean,
  load: (id: string) => Promise<SignatureFont> = loadSignatureFont,
): SignatureFontsState {
  const [fonts, setFonts] = useState<Record<string, SignatureFont>>({})
  const [failed, setFailed] = useState<Record<string, string>>({})
  const [attempt, setAttempt] = useState(0)
  // `attempt` is a dependency on purpose: Try again runs the effect once more.
  useEffect(() => {
    if (!enabled) return
    let stopped = false
    for (const { id } of SIGNATURE_FONTS)
      load(id).then(
        (font) => {
          if (!stopped) setFonts((loaded) => (loaded[id] ? loaded : { ...loaded, [id]: font }))
        },
        (error: unknown) => {
          const message = error instanceof Error && error.message ? error.message : FONT_FAILED
          if (!stopped) setFailed((all) => ({ ...all, [id]: message }))
        },
      )
    return () => {
      stopped = true
    }
  }, [enabled, load, attempt])
  return {
    fonts,
    failed,
    retry() {
      setFailed({})
      setAttempt((n) => n + 1)
    },
  }
}

export function SignatureTypePicker({
  text,
  fontId,
  color,
  state,
  onText,
  onFont,
}: {
  /** The text as typed (the name, or its initials, until it is changed). */
  text: string
  fontId: string
  /** The ink color, `#rrggbb`. */
  color: string
  state: SignatureFontsState
  onText: (text: string) => void
  onFont: (fontId: string) => void
}) {
  const line = signatureLine(text)
  const chosen = state.fonts[fontId]
  const missing = useMemo(
    () => (chosen && line ? missingCharacters(chosen, line) : []),
    [chosen, line],
  )
  const failures = [...new Set(Object.values(state.failed))]
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="signature-type-text" className="text-xs">
          Text
        </Label>
        <Input
          id="signature-type-text"
          data-testid="signature-type-text"
          autoComplete="off"
          spellCheck={false}
          value={text}
          onChange={(event) => onText(event.target.value)}
        />
      </div>
      <div role="group" aria-label="Font" className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {SIGNATURE_FONTS.map((font) => (
          <FontChoice
            key={font.id}
            label={font.label}
            fontId={font.id}
            font={state.fonts[font.id] ?? null}
            failed={font.id in state.failed}
            line={line}
            color={color}
            selected={font.id === fontId}
            onPick={() => onFont(font.id)}
          />
        ))}
      </div>
      {failures.length > 0 && (
        <div role="alert" className="flex flex-wrap items-center gap-2">
          <p className="error">{failures.join(' ')}</p>
          <Button variant="outline" size="xs" onClick={state.retry}>
            Try again
          </Button>
        </div>
      )}
      {missing.length > 0 && (
        <p role="status" data-testid="signature-type-missing" className="error">
          This font has no {missing.length === 1 ? 'character' : 'characters'} for{' '}
          {missing.join(' ')}, so {missing.length === 1 ? 'it is' : 'they are'} left out. Choose
          Draw or Image for a name the fonts cannot write.
        </p>
      )}
      {!line && <p className="muted">Type the text of the mark.</p>}
    </div>
  )
}

/** One font: the text in it, as a button that picks it. */
function FontChoice({
  label,
  fontId,
  font,
  failed,
  line,
  color,
  selected,
  onPick,
}: {
  label: string
  fontId: string
  font: SignatureFont | null
  failed: boolean
  line: string
  color: string
  selected: boolean
  onPick: () => void
}) {
  const art = useMemo(() => (font && line ? typedArt(font, line) : null), [font, line])
  return (
    <button
      type="button"
      data-testid={`signature-font-${fontId}`}
      aria-label={label}
      aria-pressed={selected}
      onClick={onPick}
      className={cn(
        'flex flex-col gap-1 rounded-lg border p-2 text-left hover:bg-accent focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-ring',
        selected && 'border-info',
      )}
    >
      <span className={cn('flex h-14 w-full items-center justify-center p-1.5', SIGNATURE_PAPER)}>
        {art ? (
          <SignatureMarkPreview
            mark={{ kind: 'typed', art, fontId, text: line }}
            color={color}
            className="size-full"
          />
        ) : font || failed ? null : (
          <Spinner className="text-neutral-400" aria-label={`Loading ${label}`} />
        )}
      </span>
      <span className="text-xs text-primary-600">{label}</span>
    </button>
  )
}
