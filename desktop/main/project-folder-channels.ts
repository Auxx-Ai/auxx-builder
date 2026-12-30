/**
 * The IPC channels of project folders, shared by the main process (`project-folders.ts`) and the
 * preload. `invoke` channels answer; `changed` is an event from main to every window.
 */
export const PROJECT_FOLDER_CHANNELS = Object.freeze({
  bind: 'auxx:project-folders:bind',
  setExisting: 'auxx:project-folders:set-existing',
  update: 'auxx:project-folders:update',
  unbind: 'auxx:project-folders:unbind',
  list: 'auxx:project-folders:list',
  files: 'auxx:project-folders:files',
  scanNow: 'auxx:project-folders:scan-now',
  ignore: 'auxx:project-folders:ignore',
  setKnownSources: 'auxx:project-folders:set-known-sources',
  read: 'auxx:project-folders:read',
  connect: 'auxx:project-folders:connect',
  reveal: 'auxx:project-folders:reveal',
  resolveHint: 'auxx:project-folders:resolve-hint',
  /** event: a project's folders or files changed (the project id). */
  changed: 'auxx:project-folders:changed',
})
