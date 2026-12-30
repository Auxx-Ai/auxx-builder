/**
 * What `mdb-reader`'s browser build takes from its `environment` module, without the Node
 * polyfills it brings (`browserify-aes` and `create-hash` pull in streams, `events` and `process`,
 * which do not run in a browser or worker). Only encrypted databases need the ciphers and hashes,
 * and only attachment columns need inflating; OST databases have neither, and an encrypted one is
 * refused with this error. `vite.config.ts` resolves `mdb-reader/lib/browser/environment` here,
 * for the app and its workers; Node (Vitest) reads `mdb-reader`'s own Node build.
 */
const unsupported = (what: string) => (): never => {
  throw new Error(`${what} are not read in the browser.`)
}

export const createDecipheriv = unsupported('Encrypted databases')
export const createHash = unsupported('Encrypted databases')
export const environment = { inflate: unsupported('Attachment columns') }
