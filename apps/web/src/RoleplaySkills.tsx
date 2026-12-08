import { useEffect, useRef, useState } from 'react'
import { roleplayLines } from './skills-samples'
import { speakJapanese } from './skills-speech'

type Take = {
  recorder: MediaRecorder
  stream: MediaStream
  timer: number
  keep: boolean
}

function release(take: Take) {
  window.clearTimeout(take.timer)
  try {
    if (take.recorder.state !== 'inactive') take.recorder.stop()
  } finally {
    for (const track of take.stream.getTracks()) track.stop()
  }
}

function TemporaryRecording() {
  const [state, setState] = useState<'idle' | 'asking' | 'recording' | 'stopping'>('idle')
  const [clip, setClip] = useState('')
  const [status, setStatus] = useState('')
  const pending = useRef(0)
  const take = useRef<Take | undefined>(undefined)
  const url = useRef('')
  const player = useRef<HTMLAudioElement>(null)

  function discard() {
    pending.current++
    if (take.current) {
      const current = take.current
      take.current = undefined
      release(current)
    }
    player.current?.pause()
    if (url.current) URL.revokeObjectURL(url.current)
    url.current = ''
  }

  function clear(message: string) {
    discard()
    setState('idle')
    setClip('')
    setStatus(message)
  }

  useEffect(() => {
    function background() {
      if (document.hidden) clear('Phiên ghi âm tạm đã kết thúc.')
    }
    document.addEventListener('visibilitychange', background)
    window.addEventListener('pagehide', discard)
    return () => {
      document.removeEventListener('visibilitychange', background)
      window.removeEventListener('pagehide', discard)
      discard()
    }
  }, [])

  function finish() {
    const current = take.current
    if (!current || current.recorder.state === 'inactive') return
    current.keep = true
    setState('stopping')
    release(current)
  }

  async function record() {
    discard()
    setClip('')
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setStatus('Trình duyệt này chưa hỗ trợ ghi âm. Bạn vẫn có thể đọc thành tiếng theo kịch bản.')
      return
    }
    const request = pending.current
    setState('asking')
    setStatus('Đang xin quyền micro…')
    let stream: MediaStream | undefined
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      if (pending.current !== request || document.hidden) {
        for (const track of stream.getTracks()) track.stop()
        if (pending.current === request) clear('Phiên ghi âm tạm đã kết thúc.')
        return
      }
      const recorder = new MediaRecorder(stream)
      const chunks: Blob[] = []
      const current = { recorder, stream, timer: 0, keep: false }
      take.current = current
      recorder.ondataavailable = ({ data }) => { if (data.size) chunks.push(data) }
      recorder.onstop = () => {
        if (take.current !== current) return
        take.current = undefined
        release(current)
        setState('idle')
        if (current.keep && chunks.length && !document.hidden) {
          url.current = URL.createObjectURL(new Blob(chunks, { type: recorder.mimeType }))
          setClip(url.current)
          setStatus('Có bản ghi tạm để nghe lại.')
        } else {
          setStatus('Lượt ghi kết thúc trước khi có bản nghe lại.')
        }
      }
      recorder.onerror = () => { if (take.current === current) clear('Ghi âm bị gián đoạn.') }
      for (const track of stream.getTracks()) track.addEventListener('ended', () => {
        if (take.current === current && !current.keep) clear('Micro bị ngắt. Bạn có thể ghi lại.')
      })
      window.speechSynthesis?.cancel()
      recorder.start()
      current.timer = window.setTimeout(finish, 30_000)
      setState('recording')
      setStatus('Đang ghi âm · tối đa 30 giây.')
    } catch {
      for (const track of stream?.getTracks() ?? []) track.stop()
      if (pending.current === request) clear('Chưa mở được micro. Bạn vẫn có thể đọc theo kịch bản.')
    }
  }

  return <div className="knowledge-detail">
    <div className="actions">
      {state === 'idle' && <button type="button" onClick={() => void record()}>Ghi âm tạm</button>}
      {state === 'recording' && <button type="button" onClick={finish}>Dừng và giữ để nghe</button>}
      {(state === 'asking' || state === 'recording') && <button type="button" onClick={() => clear('Đã hủy ghi âm.')}>Hủy ghi</button>}
      {clip && <button type="button" onClick={() => clear('Đã xóa bản ghi tạm.')}>Xóa bản ghi</button>}
    </div>
    {status && <p role="status">{status}</p>}
    {clip && <audio ref={player} src={clip} controls controlsList="nodownload" aria-label="Bản ghi tạm" />}
  </div>
}

export function RoleplaySkills() {
  const [index, setIndex] = useState(0)
  const [status, setStatus] = useState('')
  const line = roleplayLines[index]
  useEffect(() => {
    window.speechSynthesis?.getVoices()
    return () => window.speechSynthesis?.cancel()
  }, [])
  return <section className="panel knowledge-detail">
    <h2>Hẹn ở thư viện</h2>
    <p>Lượt {index + 1} / {roleplayLines.length}</p>
    <p lang="ja">{line.prompt}</p>
    <p>{line.goal}</p>
    <div className="actions">
      <button onClick={() => setStatus(speakJapanese(line.prompt) ? 'Đã chọn giọng trên thiết bị.' : 'Thiết bị chưa có giọng Nhật local.')}>Nghe lời thoại</button>
      {index > 0 && <button onClick={() => { window.speechSynthesis?.cancel(); setStatus(''); setIndex(0) }}>Lượt trước</button>}
      {index + 1 < roleplayLines.length &&
        <button onClick={() => { window.speechSynthesis?.cancel(); setStatus(''); setIndex(index + 1) }}>Lượt tiếp</button>}
    </div>
    {status && <p role="status">{status}</p>}
    <details><summary>Xem gợi ý trả lời</summary><p lang="ja">{line.example}</p></details>
    <TemporaryRecording key={index} />
    <p>Bản ghi chỉ dùng để tự nghe trong lượt này. Đổi lượt, ẩn trang hoặc rời bài sẽ xóa bản ghi tạm.</p>
  </section>
}
