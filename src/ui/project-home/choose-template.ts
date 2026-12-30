/**
 * The Next step card's Choose a template: the one Set up (WB71), so the card and the Summary open
 * the same thing. With no template it is the picker of books and starters, and with one the
 * template as a tile of the project, so the step needs no book named first.
 */
import { requestTakeoffSetUp } from '../../shell/takeoff-setup-request'

/** Opens the way to a template for project `projectId`; false where nothing can (the embed). */
export const chooseProjectTemplate = (projectId: string): boolean =>
  requestTakeoffSetUp({ projectId })
