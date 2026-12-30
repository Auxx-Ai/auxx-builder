/** The formats an image type may hold (the shared ingest's raster formats; TIFF is refused). */
export const IMAGE_FORMATS = ['png', 'jpeg', 'gif', 'webp', 'bmp'] as const
export type ImageFormat = (typeof IMAGE_FORMATS)[number]
