import { readApkg, writeApkg } from './apkg'
import type { Deck, PackageContent } from './personal-deck'

export type PackageRequest = { file: Blob; mayExport: boolean } | { deck: Deck }
export type PackageResult = { content: PackageContent } | { package: Blob } | { error: string }

self.onmessage = async ({ data }: MessageEvent<PackageRequest>) => {
  try {
    const result: PackageResult = 'file' in data
      ? { content: await readApkg(data.file, data.mayExport) } : { package: await writeApkg(data.deck) }
    self.postMessage(result)
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : 'Không xử lý được APKG.' } satisfies PackageResult)
  }
}
