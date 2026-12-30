/**
 * The sheets tab id of a project (`sheets.<pid>`), as the shell's `projectSheetsDocumentId` makes
 * it (`src/shell/project-sheets-route.ts`), without the shell's routes: the agent's index and set
 * tools (SR18) load this, and so do the headless bindings, which may load no user interface. A
 * tab's project is asked of its store (`SheetStore.projectId`), never read back from the id.
 */
const PREFIX = 'sheets.'

/** The sheets tab id of project `projectId`, as the shell's `projectSheetsDocumentId`. */
export const tabIdOfProject = (projectId: string): string => `${PREFIX}${projectId}`
