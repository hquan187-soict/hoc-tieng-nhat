import { useEffect, useRef, useState } from 'react'
import { Icon } from './art'
import { Japanese, type JapaneseSegment } from './Japanese'

export type Segment = { text: string; start: number; end: number; ruby?: JapaneseSegment[] }

export function currentSentence(parts: Segment[], time: number) {
  return parts.find(part => time >= part.start && time < part.end)
}

function clock(t: number) {
  return Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0')
}

function useSwitch(key: string) {
  const [value, set] = useState(() => localStorage.getItem(key) === 'true')
  return [value, () => {
    set(!value)
    localStorage.setItem(key, String(!value))
  }] as const
}

export function Postcard({ src, lesson, onError }: {
  src: string; lesson: { level: string; id: string; content: string; segments?: Segment[] }; onError: () => void
}) {
  const audio = useRef<HTMLAudioElement>(null)
  const lines = useRef<HTMLDivElement>(null)
  const [duration, setDuration] = useState(0)
  const [time, setTime] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [repeat, setRepeat] = useState(false)
  const [hidden, toggleHidden] = useSwitch('htn-hide-transcript')
  const [ruby, toggleRuby] = useSwitch('htn-listen-ruby')
  const parts = lesson.segments ?? []
  const active = currentSentence(parts, time)

  useEffect(() => {
    const box = lines.current
    const line = box?.querySelector<HTMLElement>('[aria-current=true]')
    if (box && line) box.scrollTo({ top: line.offsetTop + (line.offsetHeight - box.clientHeight) / 2,
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
  }, [active, hidden, ruby])

  function seek(t: number) {
    const player = audio.current!
    const target = Math.max(0, Math.min(duration, t))
    player.currentTime = target
    // Chromium truncates fractional microseconds on readback at a sentence boundary.
    setTime(target)
  }

  function play() {
    audio.current!.play().catch(onError)
  }

  useEffect(() => {
    if (!playing) return
    const player = audio.current!
    const timer = window.setInterval(() => {
      if (repeat && active && player.currentTime >= active.end) {
        player.currentTime = active.start
        setTime(active.start)
        return
      }
      setTime(player.currentTime)
    }, 40)
    return () => clearInterval(timer)
  }, [playing, repeat, active])

  return <div className="postcard">
    <audio ref={audio} src={src} onError={onError} aria-label="Bản thu câu nghe"
      onLoadedMetadata={e => setDuration(e.currentTarget.duration)}
      onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
      onEnded={() => {
        if (repeat && parts.length) { seek(parts[parts.length - 1].start); play() }
        else setTime(duration)
      }} />
    <h2><span className="badge">{lesson.level}</span> Bài nghe {lesson.id.split('-').at(-1)}</h2>
    <input type="range" aria-label="Vị trí phát" min={0} max={duration} step="0.01" value={time}
      onChange={e => seek(e.target.valueAsNumber)} />
    <div className="times"><span>{clock(time)}</span><span>{clock(duration)}</span></div>
    <div className="transport">
      <button aria-label="Lùi 5 giây" onClick={() => seek(time - 5)}>−5 s</button>
      <button className="primary" aria-label={playing ? 'Tạm dừng' : 'Phát'} disabled={!duration}
        onClick={() => playing ? audio.current?.pause() : play()}><Icon name={playing ? 'pause' : 'play'} /></button>
      <button aria-label="Tiến 5 giây" onClick={() => seek(time + 5)}>+5 s</button>
    </div>
    <div className="transport">
      <select aria-label="Tốc độ" defaultValue="1" onChange={e => { audio.current!.playbackRate = Number(e.target.value) }}>
        {[0.75, 1, 1.25].map(rate => <option key={rate} value={rate}>{rate}×</option>)}
      </select>
      <button disabled={!parts.length} aria-pressed={repeat} onClick={() => setRepeat(!repeat)}>↻ Lặp câu</button>
    </div>
    <div className="switches">
      <label className="remember">Ẩn lời thoại<input role="switch" type="checkbox" checked={hidden} onChange={toggleHidden} /></label>
      <label className="remember">Furigana<input role="switch" type="checkbox" checked={ruby} onChange={toggleRuby} /></label>
    </div>
    {!hidden && (parts.length ? <div ref={lines} className="transcript">
      {parts.map(part => <button key={part.start} aria-current={part === active} disabled={!duration}
        onClick={() => seek(part.start)}>
        <Japanese segments={part.ruby ?? [part]} furigana={ruby} />
      </button>)}
    </div> : <p lang="ja">{lesson.content}</p>)}
  </div>
}
