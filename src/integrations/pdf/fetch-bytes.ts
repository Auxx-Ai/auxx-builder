/** A bundled asset's bytes (a font, a decoder, PDFium's WASM), fetched by its URL. */

/** The body of `url`; throws `message` when the answer is not a success. */
export async function fetchBytes(url: string, message: string): Promise<ArrayBuffer> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(message)
  return response.arrayBuffer()
}
