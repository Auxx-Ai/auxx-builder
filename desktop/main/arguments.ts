/**
 * Values the main process hands to the sandboxed preload through
 * `webPreferences.additionalArguments` (the preload cannot ask `app` itself).
 */
export const APP_VERSION_ARGUMENT = '--auxx-app-version='

// --- Launch requests --- The Windows Jump List's tasks and Recent projects start the app with one
// of these; a running app gets them through `second-instance`, a first launch reads them from
// `process.argv`. They are switches (they start with `-`), so `filePathsFromArgv` never takes them
// for files.

/** A new window on Home (Jump List task New window). */
export const NEW_WINDOW_ARGUMENT = '--new-window'
/** A new window starting a new document: `--new=design`, `--new=pdf`, `--new=estimate`. */
export const NEW_DOCUMENT_ARGUMENT = '--new='
/** A recent project from the Jump List: `--open-project=<library id>`. */
export const OPEN_PROJECT_ARGUMENT = '--open-project='

/** The kinds New design, New PDF and New estimate start. */
export type NewDocumentKind = 'design' | 'pdf' | 'estimate'
export const NEW_DOCUMENT_KINDS: readonly NewDocumentKind[] = ['design', 'pdf', 'estimate']

/** What a launch's arguments ask for besides files (null: nothing, or Open Auxx Builder). */
export type LaunchRequest =
  | { readonly kind: 'new-window' }
  | { readonly kind: 'new-document'; readonly documentKind: NewDocumentKind }
  | { readonly kind: 'open-project'; readonly projectId: string }

const isNewDocumentKind = (value: string): value is NewDocumentKind =>
  (NEW_DOCUMENT_KINDS as readonly string[]).includes(value)

/**
 * The launch request in a command line (the executable first, as `process.argv` and
 * `second-instance` give it): the first argument that names one wins; unknown values are ignored.
 */
export function launchRequestFromArgv(argv: readonly string[]): LaunchRequest | null {
  for (const argument of argv.slice(1)) {
    if (argument === NEW_WINDOW_ARGUMENT) return { kind: 'new-window' }
    if (argument.startsWith(NEW_DOCUMENT_ARGUMENT)) {
      const kind = argument.slice(NEW_DOCUMENT_ARGUMENT.length)
      if (isNewDocumentKind(kind)) return { kind: 'new-document', documentKind: kind }
    }
    if (argument.startsWith(OPEN_PROJECT_ARGUMENT)) {
      const projectId = argument.slice(OPEN_PROJECT_ARGUMENT.length)
      if (projectId) return { kind: 'open-project', projectId }
    }
  }
  return null
}

/** The argument that asks for `request` (the Jump List writes it). */
export function launchArgument(request: LaunchRequest): string {
  switch (request.kind) {
    case 'new-window':
      return NEW_WINDOW_ARGUMENT
    case 'new-document':
      return `${NEW_DOCUMENT_ARGUMENT}${request.documentKind}`
    case 'open-project':
      return `${OPEN_PROJECT_ARGUMENT}${request.projectId}`
  }
}
