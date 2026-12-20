/** The portable build provides local Blob URLs for these files. */
declare const MKI_OBJECT_URLS: Record<string, string> | undefined
export const asset = (path: string) =>
  typeof MKI_OBJECT_URLS === 'undefined' ? path : (MKI_OBJECT_URLS[path] ?? path)
