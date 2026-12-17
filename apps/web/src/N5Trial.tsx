// Separate entry built only by the local N5 launcher. No application workspace or sync client.
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { accountRequest, readSession, type OwnerSession } from './auth'
import './n5-trial.css'

type Row = {
  id: string; revision: string; unit: string; word: string; reading: string; meaning: string
  prompt?: string
  source?: { url: string; version: string; sha256: string }
  levelSource?: { url: string; version: string }
  options: string[]; ref: string; digest: string
}
type Pack = { version: string; rows: Row[]; source: string[]; credit: string[] }
type Progress = { picks: number[]; draft: number | null; rounds: number[][] }

function Practice({ pack, storageKey }: { pack: Pack; storageKey: string }) {
  const { rows, credit, source } = pack
  const [state, setState] = useState<Progress>(() => JSON.parse(localStorage.getItem(storageKey) ??
    '{"picks":[],"draft":null,"rounds":[]}'))
  const [failed, setFailed] = useState(false)
  const { picks, draft, rounds } = state
  const index = picks.length
  const row = rows[index]
  const score = (answers: number[]) => answers.filter((answer, i) => rows[i].options[answer] === rows[i].meaning).length
  function save(next: Progress) {
    try {
      localStorage.setItem(storageKey, JSON.stringify(next))
      setState(next)
      setFailed(false)
    } catch { setFailed(true) }
  }
  function submit() {
    if (draft === null || !row) return
    const answers = [...picks, draft]
    save({ draft: null, picks: answers, rounds: answers.length === rows.length ? [...rounds, answers] : rounds })
  }
  return <>
    <section>
      {row ? <>
        <div className="meter">Câu {index + 1} / {rows.length} <span>{score(picks)} đúng</span></div>
        <progress value={index} max={rows.length} aria-label="Số câu đã nộp" />
        {row.prompt ? <h1 className="prompt">{row.prompt}</h1> :
          <h1 lang="ja">{row.word}<small>{row.reading}</small></h1>}
        <fieldset><legend>Chọn nghĩa tiếng Việt</legend>
          {row.options.map((text, i) => <label key={text}>
            <input type="radio" name="choice" checked={draft === i}
              onChange={() => save({ ...state, draft: i })} />{text}
          </label>)}
        </fieldset>
        <button disabled={draft === null} onClick={submit}>Nộp câu</button>
        <small>{draft === null ? 'Đóng tab để nghỉ. Mở lại bằng cùng lệnh để tiếp tục.' : 'Đã lưu nháp trên máy.'}</small>
      </> : <>
        <h1>{score(picks)}/{rows.length}</h1>
        <p>Đã hoàn thành lượt luyện. Xem lại từng câu ở dưới.</p>
        <button onClick={() => save({ ...state, picks: [], draft: null })}>Luyện lại</button>
      </>}
      {failed && <p role="alert">Chưa lưu được trên máy. Hãy thử lại.</p>}
      {index > 0 && <div role="status">{rows[index-1].meaning === rows[index-1].options[picks[index-1]] ? 'Đúng' : 'Chưa đúng'} · {rows[index-1].word} — {rows[index-1].meaning}</div>}
    </section>
    <section><h2>Lịch sử trên máy</h2>
      {!index && !rounds.length && <p>Chưa nộp câu nào.</p>}
      {[...rounds, ...(row && index ? [picks] : [])].map((answers, n) => <details key={n}>
        <summary>Lượt {n+1} · {score(answers)}/{answers.length} đúng{answers.length < rows.length && ' · Đang làm'}</summary>
        {answers.map((a,i) => <p key={rows[i].revision}>
          <b lang="ja">{rows[i].word} ({rows[i].reading})</b> — {rows[i].meaning}<br/>
          Bạn chọn “{rows[i].options[a]}” · {rows[i].meaning === rows[i].options[a] ? 'Đúng' : 'Chưa đúng'}
          <small>{rows[i].revision} · {rows[i].ref}</small>
        </p>)}
      </details>).reverse()}
    </section>
    <footer>{pack.version === 'n5-meaning-v3' ? 'JMdict và KANJIDIC2' : 'JMdict'} · {credit[0]} · CC BY-SA 4.0
      <details><summary>Nguồn và điều kiện sử dụng</summary>
        {pack.version === 'n5-meaning-v3' ? <>
          <p>{credit[3]} Cấp tham khảo, không phải nhãn thi chính thức.</p>
          {row?.source && <p>{row.source.version} · {row.source.url}<br/>
            SHA-256 {row.source.sha256}<br/>{row.levelSource?.version} · {row.levelSource?.url}</p>}
        </> : <>
          <p>{source[1]} · {source[3]} · {source[2]}</p>
          <p>{credit[3]} Phương án ghép riêng để luyện. N5 do dự án xếp. Không bảo đảm tuyệt đối.</p>
        </>}
        <p>{credit[1]}<br/>{credit[2]}</p>
        <p>{row && row.id} {row && row.ref} · {pack.version}</p>
      </details>
    </footer>
  </>
}

type Edition = { pack: Pack; pin: string }

function Trial() {
  const [session, setSession] = useState<{ editions: Edition[]; owner: OwnerSession }>()
  const [index, setIndex] = useState(0)
  const active = session?.editions[index]
  const [status, setStatus] = useState('')
  async function start() {
    setStatus('Đang mở…')
    try {
      const owner = readSession(await accountRequest('auth/login', undefined,
        { email: 'p09@fixture.example.invalid', password: 'fixture-only' }))
      if (owner.access !== 'owner') throw Error()
      const res = await fetch('/__local/n5-practice', { cache: 'no-store', redirect: 'error',
        headers: { Authorization: 'Bearer ' + owner.accessToken } })
      if (!res.ok) throw Error()
      const data = await res.arrayBuffer()
      const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)),
        v => v.toString(16).padStart(2,'0')).join('')
      if (hash !== import.meta.env.VITE_TRIAL_PIN) throw Error()
      const editions: Edition[] = JSON.parse(new TextDecoder().decode(data))
      if (![2, 3].includes(editions.length) || new Set(editions.map(e => e.pin)).size !== editions.length ||
          (editions.length === 3 && (editions[2].pack.version !== 'n5-meaning-v3' ||
            editions[2].pack.rows.length < 1 || editions[2].pack.rows.length > 180)) ||
          editions[0].pack.version !== 'n5-meaning-v2' ||
          editions[0].pack.rows.length !== 30 || editions[1].pack.version !== 'n5-meaning-v1' ||
          editions[1].pack.rows.length !== 10) throw Error()
      setSession({ owner, editions })
    } catch { setStatus('Không mở được gói đã xác minh. Nháp cũ vẫn được giữ.') }
  }
  return <main>
    <header><b>N5 · Luyện nghĩa</b><small>Chỉ trên máy · Không đồng bộ</small></header>
    {session && active ? <>
      <nav aria-label="Chọn bộ luyện">
        {session.editions.map(({ pack, pin }, i) =>
          <button key={pin} aria-pressed={index === i} onClick={() => setIndex(i)}>
            {pack.rows.length} câu{pack.rows.length === 10 && ' · Bản cũ'}
          </button>)}
      </nav>
      <small>Nháp và lịch sử lưu riêng cho từng bộ.</small>
      <Practice key={active.pin} pack={active.pack} storageKey={'n5-trial/' + session.owner.ownerId + '/' + active.pin}/>
      <button onClick={async () => {
        setSession(undefined)
        setStatus('Đã đóng phiên. Đóng tab để dừng dịch vụ.')
        await accountRequest('auth/logout', session.owner, {}, 'POST').catch(() => {})
      }}>Đóng phiên thử</button>
    </> :
      <section><p>Phiên thử riêng của chủ tài khoản. Lịch ôn chính không thay đổi.</p>
        <button disabled={status !== ''} onClick={start}>Mở phiên thử</button><p>{status}</p></section>}
  </main>
}

if (import.meta.env.MODE === 'p14-trial' && location.origin === 'http://127.0.0.1:5173' &&
    location.pathname === '/luyen-thu-n5') createRoot(document.getElementById('root')!).render(<Trial />)
