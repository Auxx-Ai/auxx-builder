/**
 * Adjustable limits of the color popover's palettes: at most `maxPalettes` palettes per place (the
 * document, or the user's own) and `maxColorsPerPalette` colors in one palette. Names are cut at
 * `maxNameLength` characters.
 */
export const COLOR_PICKER = Object.freeze({
  maxPalettes: 50,
  maxColorsPerPalette: 100,
  maxNameLength: 80,
})
