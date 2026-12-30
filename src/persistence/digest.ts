/** Content fingerprints: the SHA-256 that names an asset, a sheet file or an archive member. */

const HEX = Array.from({ length: 256 }, (_, byte) => byte.toString(16).padStart(2, '0'))

/** The SHA-256 of `data` (bytes or a file) in lowercase hex. */
export async function sha256HexOf(data: Uint8Array | ArrayBuffer | Blob): Promise<string> {
  const bytes = data instanceof Blob ? await data.arrayBuffer() : data
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes as BufferSource)
  let hex = ''
  for (const byte of new Uint8Array(digest)) hex += HEX[byte]
  return hex
}
