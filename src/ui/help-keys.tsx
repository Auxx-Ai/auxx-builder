/**
 * A help row's keys as key caps (the read-only help dialog and the Keyboard page's **Mouse and tool
 * keys**).
 */
import { Fragment } from 'react'
import { Kbd, KbdGroup } from './components/kbd'

/** `⌘ / Ctrl` in a help row's keys: the platform modifier (one key, not two alternatives). */
const MODIFIER = '⌘/Ctrl'
/**
 * A key (`Z`, `Shift`, `⇧⌘Z`, `Ctrl+-`, `,`), as opposed to a gesture in words (`drag`,
 * `middle-button drag`, `Shift-click`).
 */
const isKey = (word: string) =>
  word === MODIFIER || !(/^[a-z]/.test(word) || /[A-Za-z]-[a-z]/.test(word))

/**
 * A help row's keys (`⌘ / Ctrl Z`, `Space + drag / middle-button drag`, `DI`) as key caps: the
 * alternatives (`/`, `or`) side by side, each run of keys in one group and gestures in words.
 */
export function HelpKeys({ keys }: { keys: string }) {
  const alternatives = keys.replaceAll('⌘ / Ctrl', MODIFIER).split(/ \/ | or /)
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      <span className="sr-only">{keys}</span>
      {alternatives.map((alternative, index) => (
        <Fragment key={`${index}:${alternative}`}>
          {index > 0 && (
            <span aria-hidden className="text-xs text-muted-foreground">
              or
            </span>
          )}
          <span aria-hidden className="flex items-center gap-1">
            {alternative.split(' + ').map((part, at) => {
              const words = part.split(' ')
              return (
                <Fragment key={`${at}:${part}`}>
                  {at > 0 && <span className="text-xs text-muted-foreground">+</span>}
                  {words.every(isKey) ? (
                    <KbdGroup variant="outline" size="sm" className="[&_svg]:size-2.5!">
                      {words.map((word, place) =>
                        word === MODIFIER ? (
                          <Kbd key={`${place}:${word}`} shortcut="meta" />
                        ) : (
                          <Kbd key={`${place}:${word}`}>{word}</Kbd>
                        ),
                      )}
                    </KbdGroup>
                  ) : (
                    <span className="text-xs text-muted-foreground">{part}</span>
                  )}
                </Fragment>
              )
            })}
          </span>
        </Fragment>
      ))}
    </span>
  )
}
