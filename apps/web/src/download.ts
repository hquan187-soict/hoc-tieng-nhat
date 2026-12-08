export function download(filename: string, body: BlobPart, type: string) {
  const uri = URL.createObjectURL(new Blob([body], { type }))
  const link = document.createElement('a')
  link.href = uri
  link.download = filename
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(uri), 1_000)
}
