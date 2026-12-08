import PackageWorker from './apkg.worker?worker'
import type { PackageRequest, PackageResult } from './apkg.worker'

export async function packageJob(job: PackageRequest) {
  const worker = new PackageWorker()
  let timer: number | undefined
  try {
    return await new Promise<Exclude<PackageResult, { error: string }>>((resolve, reject) => {
      timer = window.setTimeout(() => reject(new Error('Xử lý APKG vượt 15 giây.')), 15_000)
      worker.onmessage = ({ data }: MessageEvent<PackageResult>) => {
        if ('error' in data) reject(new Error(data.error))
        else resolve(data)
      }
      worker.onerror = () => reject(new Error('Không khởi động được trình xử lý APKG.'))
      worker.postMessage(job)
    })
  } finally {
    window.clearTimeout(timer)
    worker.terminate()
  }
}
