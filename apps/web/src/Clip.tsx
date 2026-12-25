import { useEffect, useRef, useState } from 'react'
import type { OwnerSession } from './auth'
import { recordingBlob } from './catalog'
import type { Catalog } from './catalog'
import type { Level } from './curriculum-model'
import { Icon } from './art'
import { currentSentence } from './Postcard'
import { Ruby } from './Ruby'

/** One play button for a recorded clip. The lines appear only when `transcript` allows it. */
export function Clip({ owner, release, id, title, transcript }: {
  owner?: OwnerSession; release?: Catalog; id: string; title: string; transcript: boolean
}) {
  const player = useRef<HTMLAudioElement>(null)
  const [src, setSrc] = useState('')
  const [failed, setFailed] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const track = release?.lessons.find((row) => row.id === id)
  const level = (track?.level ?? 'N5') as Level
  const now = playing ? currentSentence(track?.segments ?? [], time) : undefined
  useEffect(() => {
    const controller = new AbortController()
    let url = ''
    if (owner && release) recordingBlob(owner, release, id, controller.signal).then((blob) => {
      if (!controller.signal.aborted) setSrc(url = URL.createObjectURL(blob))
    }, () => { if (!controller.signal.aborted) setFailed(true) })
    return () => { controller.abort(); if (url) URL.revokeObjectURL(url) }
  }, [owner, release, id])
  return <div className="clip">
    <audio ref={player} src={src || undefined} preload="auto" onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
      onTimeUpdate={(event) => setTime(event.currentTarget.currentTime)} onError={() => { if (src) setFailed(true) }} />
    <div className="clip-play"><button type="button" aria-label={playing ? 'Dừng bài nghe' : 'Phát bài nghe'} disabled={!src} onClick={() => {
      if (playing) player.current!.pause()
      else player.current!.play().catch(() => setFailed(true))
    }}><Icon name={playing ? 'pause' : 'play'} /></button>
      <div><b>{title}</b><small role="status">{failed ? 'Chưa tải được âm thanh.' : src ? 'Nghe lại bao nhiêu lần cũng được.' : 'Đang tải âm thanh…'}</small></div></div>
    {transcript && track && <div className="clip-lines">{track.segments?.length
      ? track.segments.map((part) => <p key={part.start} aria-current={part === now ? 'true' : undefined}><Ruby text={part.ruby ?? [part]} level={level} /></p>)
      : <p lang="ja">{track.content}</p>}</div>}
  </div>
}
