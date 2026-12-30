/** The frames a text can draw around itself. */
export const TEXT_FRAMES = ['box', 'circle', 'pill'] as const
export type TextFrame = (typeof TEXT_FRAMES)[number]
/**
 * A frame as drawn: a saved one, or the hexagon of a demolition tag, which a demolition tag's note
 * draws and no record saves (`textStyleErrors` refuses it).
 */
export type DrawnTextFrame = TextFrame | 'hexagon'
