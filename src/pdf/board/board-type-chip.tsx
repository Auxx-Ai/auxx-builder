/**
 * The board's type and subject in its header: a chip ("Pour · Pour 3") opening a popover where the
 * type is changed (a starting recipe: changing it changes nothing on the board, only where the
 * References panel looks) and the subject's name is edited (a level's, a zone's or a region's; an
 * element keeps its mark). Each change is one undo step.
 */
import { useEffect, useState } from 'react'
import { BOARD_TYPES, type BoardSubject, type BoardType } from '../../board/model'
import { Button } from '../../ui/components/button'
import { Popover, PopoverContent, PopoverTrigger } from '../../ui/components/popover'
import { FieldInputAdapter } from '../../ui/field-input-adapter'
import { type GalleryOption, GalleryGrid } from '../../ui/gallery-picker'
import { galleryPicture } from '../../ui/gallery-pictures'
import { BOARD_TYPE_DESCRIPTIONS, BOARD_TYPE_LABELS, boardSubjectLabel } from './board-recipes'

/**
 * The board types as gallery tiles (Tier 1): a picture of each layout and the label; the type's
 * description stays under the grid, as it is a sentence, not a second line. Shared with the New
 * board dialog.
 */
export const BOARD_TYPE_GALLERY: readonly GalleryOption<BoardType>[] = BOARD_TYPES.map((type) => ({
  value: type,
  title: BOARD_TYPE_LABELS[type],
  picture: galleryPicture(`board-type/${type}`),
}))

export function BoardTypeChip(props: {
  type: BoardType
  subject: BoardSubject | undefined
  onType(type: BoardType): void
  onSubjectName(name: string): void
}) {
  const subject = boardSubjectLabel(props.subject)
  const [name, setName] = useState(subject ?? '')
  useEffect(() => setName(subject ?? ''), [subject])
  const renamable = !!props.subject && props.subject.kind !== 'element'
  const commit = () => {
    if (name.trim() && name.trim() !== subject) props.onSubjectName(name.trim())
    else setName(subject ?? '')
  }
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="xs"
          className="max-w-56 text-muted-foreground"
          data-board-type-chip={props.type}
          title="Board type and subject"
        >
          <span className="truncate">
            {BOARD_TYPE_LABELS[props.type]}
            {subject ? ` · ${subject}` : ''}
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="flex w-80 flex-col gap-2 p-3">
        <p className="font-medium text-sm">Board type</p>
        <GalleryGrid<BoardType>
          aria-label="Board type"
          options={BOARD_TYPE_GALLERY.map((option) => ({
            ...option,
            itemProps: { 'data-board-type-option': option.value },
          }))}
          columns={2}
          value={props.type}
          onChoose={(value) => value !== props.type && props.onType(value)}
        />
        <p className="text-muted-foreground text-xs">{BOARD_TYPE_DESCRIPTIONS[props.type]}</p>
        {props.subject && (
          <>
            <p className="mt-1 font-medium text-sm">Subject</p>
            {renamable ? (
              <FieldInputAdapter
                aria-label="Subject"
                value={name}
                onChange={(event) => setName(event.target.value)}
                onBlur={commit}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') commit()
                }}
              />
            ) : (
              <p className="text-sm">
                {subject}
                {props.subject.kind === 'element' ? ' (the element’s mark)' : ''}
              </p>
            )}
          </>
        )}
      </PopoverContent>
    </Popover>
  )
}
