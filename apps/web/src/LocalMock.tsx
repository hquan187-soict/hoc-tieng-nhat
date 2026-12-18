import { useEffect, useState } from 'react'
import type { OwnerSession } from './auth'
import type { MockRelease } from './jlpt'
import { JLPTScreen } from './JLPTScreen'
import type { Workspace } from './workspace'

export default function LocalMock({ owner, workspace }: { owner: OwnerSession; workspace: Workspace }) {
  const [release, setRelease] = useState<MockRelease | null>()
  useEffect(() => {
    const controller = new AbortController()
    fetch('/__local/p14-demo', {
      headers: { Authorization: 'Bearer ' + owner.accessToken },
      signal: controller.signal, redirect: 'error', cache: 'no-store',
    }).then(async response => {
      if (!response.ok) throw new Error()
      const data: MockRelease = await response.json()
      const set = data.sets[0]
      if (data.sets.length !== 1 || set.id !== 'demo' || set.items.length !== 3) throw new Error()
      const original = data.version === 7 && set.revision === 'r2'
      const tone = data.version === 9 && set.revision === 'r4' && set.items[2].skill === 'listening' &&
        set.items[2].recording?.startsWith('data:audio/wav;base64,')
      if (!original && !tone) throw new Error()
      if (!controller.signal.aborted) setRelease(data)
    }).catch(() => { if (!controller.signal.aborted) setRelease(null) })
    return () => controller.abort()
  }, [owner])
  if (!release) return <p>{release === null ? 'Không mở được đề giả.' : 'Đang mở đề giả…'}</p>
  return <><p>Đề giả · Chỉ kiểm tra trên máy</p><JLPTScreen workspace={workspace} release={release} draftKey={JSON.stringify([owner.ownerId, release.version, release.sets[0].id, release.sets[0].revision])} /></>
}
