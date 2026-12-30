/**
 * The IPC channels of document windows, shared by the main process (`document-windows.ts`) and the
 * preload, which runs sandboxed and so imports nothing of Node: kept apart from the rules in
 * `document-windows-policy.ts`. `invoke` channels answer; `send` channels go from the renderer;
 * `main → renderer` are events.
 */
/** IPC channels between the preload and `document-windows.ts`. */
export const DOCUMENT_WINDOW_CHANNELS = Object.freeze({
  /** send (`DocumentWindowState`): what the window shows now */
  report: 'auxx:windows:report',
  /** send (title) */
  setTitle: 'auxx:windows:set-title',
  /** invoke (`DocumentWindowTarget`) → `DocumentWindowPlacement` */
  open: 'auxx:windows:open',
  /** send: a new window on Home */
  newWindow: 'auxx:windows:new',
  /** send: close the sender's window */
  close: 'auxx:windows:close',
  /** send (windowId) */
  focus: 'auxx:windows:focus',
  /** invoke → `DocumentWindowSummary[]` for the sender */
  list: 'auxx:windows:list',
  /** main → renderer (`DocumentWindowSummary[]`): windows opened, closed or retitled */
  changed: 'auxx:windows:changed',
  /** invoke (path) → `DocumentFileClaim` */
  claimFile: 'auxx:windows:claim-file',
  /** send (path) */
  releaseFile: 'auxx:windows:release-file',
  /** main → renderer (`DocumentWindowTarget`): show this target */
  openTarget: 'auxx:windows:open-target',
  /** send (bool): the renderer listens for `openTarget` (or stops) */
  listenOpenTarget: 'auxx:windows:listen-open-target',
  /** send (bool): "Open the last document at startup", the gate of restoring windows */
  restoreAtStartup: 'auxx:windows:restore-at-startup',
  /** send (`DocumentWindowRecentReport`): the recent projects, for the native menus */
  reportRecent: 'auxx:windows:report-recent',
})

/** The argument that names a window's id to its preload (`--auxx-window-id=w3`). */
export const WINDOW_ID_ARGUMENT = '--auxx-window-id='
