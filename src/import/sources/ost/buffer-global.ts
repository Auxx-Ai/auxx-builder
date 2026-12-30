/**
 * `mdb-reader`'s browser build uses the Node `Buffer` global. In the browser (the import worker)
 * this installs the `buffer` package's implementation, already in the dependency tree, before
 * `mdb-reader` loads (`mdb.ts` imports this module first); in Node the built-in one stays.
 */
import { Buffer } from 'buffer'

const scope = globalThis as { Buffer?: unknown }
scope.Buffer ??= Buffer
