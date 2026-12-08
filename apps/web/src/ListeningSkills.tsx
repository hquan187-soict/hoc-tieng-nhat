import { useEffect, useRef, useState } from 'react'
import lesson from '../../ios/HTN/OfflineFixture/P11/listening.json'
import manifest from '../../ios/HTN/OfflineFixture/P11/audio.json'
import libraryQuestion from '../../ios/HTN/OfflineFixture/P11/p11-library-question.wav?url'
import libraryAnswer from '../../ios/HTN/OfflineFixture/P11/p11-library-answer.wav?url'
import libraryWeather from '../../ios/HTN/OfflineFixture/P11/p11-library-weather.wav?url'
import libraryClosure from '../../ios/HTN/OfflineFixture/P11/p11-library-closure.wav?url'
import { PracticeAnswer } from './PracticeAnswer'
import { speakJapanese } from './skills-speech'

const assets: Record<string, string> = {
  'p11-library-question': libraryQuestion,
  'p11-library-answer': libraryAnswer,
  'p11-library-weather': libraryWeather,
  'p11-library-closure': libraryClosure,
}

async function verifiedAudio(id: string, signal: AbortSignal) {
  const track = manifest.clips.find((item) => item.id === id)
  if (!track || !assets[id]) throw new Error('Missing fixture')
  const response = await fetch(assets[id], { signal, redirect: 'error' })
  if (!response.ok) throw new Error('Audio unavailable')
  const data = await response.arrayBuffer()
  if (data.byteLength !== track.bytes) throw new Error('Unexpected audio length')
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data))
  if (Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('') !== track.sha256) {
    throw new Error('Invalid audio checksum')
  }
  return new Blob([data], { type: 'audio/wav' })
}

function ListeningLevel({ level }: { level: string }) {
  const tracks = lesson.tracks.filter((track) => track.level === level)
  const [index, setIndex] = useState(0)
  const [speed, setSpeed] = useState(1)
  const [transcript, setTranscript] = useState('after')
  const [revealed, setRevealed] = useState(false)
  const [checked, setChecked] = useState(false)
  const [shadowing, setShadowing] = useState(false)
  const [status, setStatus] = useState('')
  const [clips, setClips] = useState<Record<string, string>>({})
  const audio = useRef<HTMLAudioElement>(null)
  const task = useRef<AbortController | null>(null)
  const clipsRef = useRef<string[]>([])
  const track = tracks[index]

  useEffect(() => {
    window.speechSynthesis?.getVoices()
    return () => {
      task.current?.abort()
      for (const url of clipsRef.current) URL.revokeObjectURL(url)
      window.speechSynthesis?.cancel()
    }
  }, [])

  async function load() {
    if (task.current) return
    const controller = new AbortController()
    task.current = controller
    setStatus('Đang nạp và xác minh audio…')
    try {
      const blobs = await Promise.all(tracks.map(({ id }) => verifiedAudio(id, controller.signal)))
      if (controller.signal.aborted) return
      const urls = blobs.map((blob) => URL.createObjectURL(blob))
      for (const url of clipsRef.current) URL.revokeObjectURL(url)
      clipsRef.current = urls
      setClips(Object.fromEntries(tracks.map(({ id }, i) => [id, urls[i]])))
      setStatus('Đã nạp audio cho phiên này.')
    } catch {
      if (!controller.signal.aborted) {
        controller.abort()
        setStatus('Chưa nạp được audio đã xác minh. Hãy thử lại hoặc dùng giọng trên thiết bị.')
      }
    } finally {
      task.current = null
    }
  }

  async function play() {
    const player = audio.current
    if (!player) return
    window.speechSynthesis?.cancel()
    player.currentTime = 0
    player.playbackRate = speed
    try { await player.play() }
    catch { if (audio.current === player) setStatus('Chưa phát được audio mẫu.') }
  }

  function move(to: number) {
    if (to === index) return
    audio.current?.pause()
    window.speechSynthesis?.cancel()
    setIndex(to)
    setRevealed(false)
    setChecked(false)
  }

  return <section className="panel knowledge-detail">
    <h2>Nghe từng câu</h2>
    <div className="actions">
      <label className="inline-field">Câu
        <select value={index} onChange={(event) => move(Number(event.target.value))}>
          {tracks.map(({ id }, i) => <option key={id} value={i}>Câu {i + 1}</option>)}
        </select>
      </label>
      <label className="inline-field">Tốc độ
        <select value={speed} onChange={(event) => {
          const rate = Number(event.target.value)
          if (audio.current) audio.current.playbackRate = rate
          window.speechSynthesis?.cancel()
          setSpeed(rate)
        }}>
          {[0.75, 1, 1.25].map((rate) => <option key={rate} value={rate}>{rate}×</option>)}
        </select>
      </label>
    </div>
    <div className="actions knowledge-detail">
      {!clips[track.id] && <button className="primary" disabled={Boolean(task.current)} onClick={() => void load()}>Nạp audio mẫu</button>}
      {clips[track.id] && <>
        <audio key={track.id} ref={audio} src={clips[track.id]} preload="metadata" aria-label="Audio mẫu" />
        <button className="primary" onClick={() => void play()}>Phát lại câu</button>
        <button onClick={() => { audio.current?.pause(); window.speechSynthesis?.cancel() }}>Dừng nghe</button>
      </>}
      <button onClick={() => {
        audio.current?.pause()
        setStatus(speakJapanese(track.japanese, speed) ? 'Đang dùng giọng trên thiết bị.'
          : 'Thiết bị chưa có giọng Nhật local. Hãy dùng audio mẫu.')
      }}>Đọc bằng giọng thiết bị</button>
    </div>
    {status && <p role="status">{status}</p>}
    <div className="actions">
      <label className="inline-field">Transcript
        <select value={transcript} onChange={(event) => setTranscript(event.target.value)}>
          <option value="after">Sau đối chiếu</option><option value="tap">Bấm để xem</option><option value="always">Luôn hiện</option>
        </select>
      </label>
      {transcript === 'tap' && <button aria-pressed={revealed} onClick={() => setRevealed(!revealed)}>Hiện transcript</button>}
      <label className="check"><input type="checkbox" checked={shadowing}
        onChange={(event) => setShadowing(event.target.checked)} /> Shadowing</label>
    </div>
    {shadowing && <p>Phát câu, rồi nhắc lại ngay theo nhịp của mẫu. Chọn tốc độ chậm hơn nếu cần.</p>}
    {(transcript === 'always' || (transcript === 'tap' && revealed) || (transcript === 'after' && checked)) &&
      <div><p lang="ja">{track.japanese}</p><p>{track.vietnamese}</p></div>}
    <h3>Chính tả</h3>
    <PracticeAnswer key={track.id} label="Câu tiếng Nhật nghe được" answers={track.answers} dictation onChecked={() => setChecked(true)} />
    <p className="source-reference">Audio tổng hợp bằng HTS Voice Mei · Nagoya Institute of Technology · <a href="https://creativecommons.org/licenses/by/3.0/">CC BY 3.0</a></p>
  </section>
}

export function ListeningSkills() {
  const [level, setLevel] = useState('N5')
  return <>
    <label className="field">Cấp độ nghe
      <select value={level} onChange={(event) => setLevel(event.target.value)}>
        {['N5', 'N4', 'N3'].map((item) => <option key={item}>{item}</option>)}
      </select>
    </label>
    <ListeningLevel key={level} level={level} />
  </>
}
