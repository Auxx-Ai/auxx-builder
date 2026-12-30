/**
 * The IPC channels of CL-4, shared by the main process (`cloud-ipc.ts`) and the preload. `invoke`
 * channels answer; `send` channels go from the renderer without an answer.
 */
export const CLOUD_CHANNELS = Object.freeze({
  /** invoke: one request to the API (with the token) or a presigned storage URL. */
  fetch: 'auxx:cloud:fetch',
  /** invoke: sign in through the system browser; answers how it ended. */
  signIn: 'auxx:cloud:sign-in',
  /** send: stop waiting for the browser. */
  cancelSignIn: 'auxx:cloud:cancel-sign-in',
  /** invoke: revoke the session and forget the token. */
  signOut: 'auxx:cloud:sign-out',
  /** event (bool) to every app window: signed in or out in one of them. */
  sessionChanged: 'auxx:cloud:session-changed',
})

/** The API's origin, handed to the preload (`additionalArguments`); absent: no cloud. */
export const API_BASE_ARGUMENT = '--auxx-api-base='
