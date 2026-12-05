const clips = [
  { id: 'sample-ja', language: 'ja-JP', label: 'Tín hiệu mẫu Nhật', sha256: '677814b09cc584986f1e6a2342a37ee833f39f24726fb89f84f8d310711fd892' },
  { id: 'sample-vi', language: 'vi-VN', label: 'Tín hiệu mẫu Việt', sha256: '17c40be3de6d1a9464d2d404b092ad1f37f21f0e3f6c908b649ff75887aec56c' },
]

export const offlineAudio = {
  schemaVersion: 1, id: 'offline-sample-v1', title: 'Playlist thử nghiệm Nhật → Việt',
  clips: clips.map((clip) => ({ ...clip, bytes: 64_044 })),
}

export function audioBytes(id: string) {
  const index = clips.findIndex((clip) => clip.id === id)
  if (index < 0) return undefined
  const samples = 32_000
  const bytes = new Uint8Array(44 + samples * 2)
  const view = new DataView(bytes.buffer)
  const label = (offset: number, value: string) => bytes.set(new TextEncoder().encode(value), offset)
  label(0, 'RIFF')
  view.setUint32(4, bytes.length - 8, true)
  label(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, 8_000, true)
  view.setUint32(28, 16_000, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  label(36, 'data')
  view.setUint32(40, samples * 2, true)
  const halfPeriod = index === 0 ? 9 : 13
  for (let i = 0; i < samples; i++) {
    const cycle = i % 8_000
    const volume = Math.round(Math.max(0, Math.min(cycle, 4_000 - cycle, 80)) * 35)
    view.setInt16(44 + i * 2, Math.floor(i / halfPeriod) % 2 ? -volume : volume, true)
  }
  return bytes
}
