export async function zipFiles(files: Iterable<[string, Blob]>) {
  const { BlobReader, BlobWriter, ZipWriter } = await import('@zip.js/zip.js')
  const zip = new ZipWriter(new BlobWriter('application/zip'), { useWebWorkers: false })
  for (const [name, file] of files) await zip.add(name, new BlobReader(file))
  return zip.close()
}

export function pngSize(bytes: Uint8Array) {
  const signature = [137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]
  if (bytes.length < 45 || !signature.every((value, index) => bytes[index] === value)) throw new Error('Ảnh phải là PNG.')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const width = view.getUint32(16)
  const height = view.getUint32(20)
  if (!width || !height || width * height > 4_000_000) throw new Error('Ảnh vượt giới hạn 4 megapixel.')
}
