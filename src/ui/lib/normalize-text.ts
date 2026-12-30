/** `text` as typed text is compared: trimmed, lower case, every run of white space one space. */
export const normalizeText = (text: string): string =>
  text.trim().toLowerCase().replace(/\s+/g, ' ')
