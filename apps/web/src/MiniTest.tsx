import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { Cat, Hanko, Stamp, Track, Train } from './art'
import { Clip } from './Clip'
import { setMark, stampDate, stampKey } from './course'
import type { Lesson } from './course'
import { Picture } from './Lesson'
import { buildTest, isRight, PASS } from './mini-test'
import type { Pair, Question } from './mini-test'
import { Ruby, RubyControl, Word } from './Ruby'
import { plain } from './furigana'
import type { Study } from './use-study'
import type { Workspace } from './workspace'

type Props = { lesson: Lesson; study: Study; workspace: Workspace }
type Settle = (good: boolean, slipped?: string[]) => void

/** Leaving half way drops the attempt. Only the stamp is kept. */
export function MiniTest(props: Props) {
  const [round, setRound] = useState(0)
  return <Attempt key={round} {...props} again={() => setRound(round + 1)} />
}

function Attempt({ lesson, study, workspace, again }: Props & { again(): void }) {
  const [questions] = useState(() => buildTest(lesson, study.sources))
  const [results, setResults] = useState<boolean[]>([])
  const [missed, setMissed] = useState<string[]>([])
  const [index, setIndex] = useState(0)
  const home = '/lo-trinh/' + lesson.n
  if (!questions) return <><h1>Mini test bài {lesson.n}</h1><p role="status">Bài này chưa có mini test.</p><Link to={home}>Về bài {lesson.n}</Link></>
  if (index === questions.length) return <Result lesson={lesson} workspace={workspace} again={again} results={results} missed={missed} questions={questions} />
  const item = questions[index]
  return <div className="mini-test" data-level={lesson.level}>
    <section className="track" role="img" aria-label={`Câu ${index + 1} trên ${questions.length}`}><Track />
      <div className="track-train" style={{ left: results.length * 84 / questions.length + '%' }}><Train level={lesson.level} /></div>
      <ol>{questions.map((_, i) => <li key={i} className={results[i] === undefined ? undefined : results[i] ? 'right' : 'wrong'} />)}</ol></section>
    <div className="lead"><h1>Mini test bài {lesson.n}, câu {index + 1}/{questions.length}</h1><RubyControl /><Link to={home}>Để sau</Link></div>
    <Asked key={index} item={item} lesson={lesson} study={study} last={index + 1 === questions.length} next={() => setIndex(index + 1)} settle={(good, slipped) => {
      // Only the first try counts. Trying again is for learning.
      if (results.length > index) return
      setResults([...results, good && !slipped?.length])
      if (!good || slipped?.length) setMissed([...new Set([...missed, ...slipped ?? item.review])])
    }} />
  </div>
}

function Asked({ item, lesson, study, last, next, settle }: {
  item: Question; lesson: Lesson; study: Study; last: boolean; next(): void; settle: Settle
}) {
  const [tries, setTries] = useState(0)
  const [done, setDone] = useState<{ good: boolean; slipped?: boolean }>()
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { if (item.k !== 'type') heading.current?.focus() }, [tries])
  const answer: Settle = (good, slipped) => { setDone({ good, slipped: Boolean(slipped?.length) }); settle(good, slipped) }
  const { level } = lesson
  return <section className="question">
    <div className="ask"><h2 ref={heading} tabIndex={-1}>{item.ask}</h2>
      {item.k === 'listen' && <Clip owner={study.owner} release={study.release} id={item.clip} title="Bấm để nghe" transcript={Boolean(done)} />}
      {item.k === 'listen' && <p className="big"><Ruby text={item.prompt} level={level} /></p>}
      {(item.k === 'reading' || item.k === 'type') && <><p className="big" lang="ja"><mark>{item.entry.text}</mark></p><p>{item.entry.senses[0].meaning}</p></>}
      {item.k === 'blank' && <p className="big"><Ruby text={item.before} level={level} /><em>{done ? <Ruby text={item.answer} level={level} /> : '？'}</em><Ruby text={item.after} level={level} /></p>}
      {(item.k === 'blank' || item.k === 'order') && <p>{item.meaning}</p>}
      {'pairs' in item && <p>Bấm một ô bên trái, rồi bấm ô khớp bên phải.</p>}
    </div>
    <div key={tries}>{'pairs' in item ? <Match item={item} settle={answer} /> : item.k === 'type' ? <Typing item={item} settle={answer} done={Boolean(done)} />
      : item.k === 'order' ? <Order item={item} level={level} settle={answer} done={done?.good} /> : <Choice item={item} level={level} settle={answer} done={Boolean(done)} />}</div>
    {done && <div className={done.good ? 'verdict' : 'verdict verdict-wrong'}><Cat />
      <div role="status"><b>{done.good ? done.slipped ? 'Đã nối đủ, có lần nhầm.' : tries ? 'Đúng rồi. Điểm vẫn tính theo lần đầu.' : 'Đúng rồi.'
        : 'answer' in item && <>Chưa đúng. Đáp án: <Ruby text={item.answer} level={level} /></>}</b><p>{item.why}</p></div>
      <div className="actions">{!done.good && <button type="button" onClick={next}>{last ? 'Xem kết quả' : 'Câu tiếp'}</button>}
        <button type="button" className="primary" autoFocus onClick={() => {
          if (done.good) next()
          else { setDone(undefined); setTries(tries + 1) }
        }}>{!done.good ? 'Làm lại câu này' : last ? 'Xem kết quả' : 'Câu tiếp'}</button></div></div>}
  </section>
}

function Choice({ item, level, settle, done }: { item: Question & { options: string[]; answer: string }; level: Lesson['level']; settle: Settle; done: boolean }) {
  const [picked, pick] = useState<string>()
  return <div className="options">{item.options.map((option) => <button key={option} type="button" lang="ja" disabled={done}
    className={!done ? undefined : plain(option) === plain(item.answer) ? 'good' : option === picked ? 'miss' : undefined}
    onClick={() => { pick(option); settle(isRight(item, option)) }}><Ruby text={option} level={level} /></button>)}</div>
}

function Typing({ item, settle, done }: { item: Question & { k: 'type' }; settle: Settle; done: boolean }) {
  const [value, setValue] = useState('')
  const composed = useRef(-Infinity)
  return <form className="fields" onSubmit={(event) => {
    event.preventDefault()
    // Enter also closes the Japanese keyboard's suggestions. That one must not send the answer.
    if (done || !value.trim() || performance.now() - composed.current < 50) return
    settle(isRight(item, value))
  }}><label className="field">Gõ hiragana hoặc romaji đều được
    <input type="text" lang="ja" autoFocus autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={60} value={value} readOnly={done}
      onChange={(event) => setValue(event.target.value)} onCompositionEnd={() => { composed.current = performance.now() }}
      onKeyDown={(event) => { if (event.key === 'Enter' && (event.nativeEvent.isComposing || event.keyCode === 229)) event.preventDefault() }} /></label>
    {!done && <button className="primary">Trả lời</button>}</form>
}

function Order({ item, level, settle, done }: { item: Question & { k: 'order' }; level: Lesson['level']; settle: Settle; done?: boolean }) {
  const [put, setPut] = useState<number[]>([])
  const settled = done !== undefined
  return <div className="fields">
    <div className="order-line" role="group" aria-label="Câu của bạn">{put.map((i) => <button key={i} type="button" disabled={settled}
      className={done ? 'good' : settled ? 'miss' : undefined} onClick={() => setPut(put.filter((other) => other !== i))}><Ruby text={item.pieces[i]} level={level} /></button>)}</div>
    <div className="order-bank" role="group" aria-label="Các mảnh còn lại">{item.pieces.map((piece, i) => !put.includes(i) &&
      <button key={i} type="button" onClick={() => setPut([...put, i])}><Ruby text={piece} level={level} /></button>)}</div>
    {!settled && put.length === item.pieces.length && <button type="button" className="primary"
      onClick={() => settle(isRight(item, put.map((i) => item.pieces[i]).join('')))}>Trả lời</button>}
  </div>
}

function Match({ item, settle }: { item: Extract<Question, { pairs: Pair[] }>; settle: Settle }) {
  const box = useRef<HTMLDivElement>(null)
  const [chosen, choose] = useState<{ side: 'left' | 'right'; i: number }>()
  const [joined, setJoined] = useState<number[]>([])
  const [slipped, setSlipped] = useState<string[]>([])
  const [bad, setBad] = useState<string[]>([])
  const [paths, setPaths] = useState<string[]>([])
  useLayoutEffect(() => {
    const draw = () => {
      const origin = box.current!.getBoundingClientRect()
      setPaths(joined.map((i) => {
        const [a, b] = ['left', 'right'].map((side) => box.current!.querySelector(`[data-tile="${side}-${i}"]`)!.getBoundingClientRect())
        const [x, y, X, Y] = [a.right - origin.left, a.top + a.height / 2 - origin.top, b.left - origin.left, b.top + b.height / 2 - origin.top]
        return `M${x} ${y}C${(x + X) / 2} ${y} ${(x + X) / 2} ${Y} ${X} ${Y}`
      }))
    }
    draw()
    addEventListener('resize', draw)
    return () => removeEventListener('resize', draw)
  }, [joined])
  function tap(side: 'left' | 'right', i: number) {
    setBad([])
    if (!chosen || chosen.side === side) { choose({ side, i }); return }
    choose(undefined)
    if (chosen.i !== i) {
      setBad([`${side}-${i}`, `${chosen.side}-${chosen.i}`])
      setSlipped([...new Set([...slipped, item.pairs[i].entry.id, item.pairs[chosen.i].entry.id])])
      return
    }
    setJoined([...joined, i])
    if (joined.length + 1 === item.pairs.length) settle(true, slipped)
  }
  const tile = (side: 'left' | 'right', i: number) => ({ type: 'button' as const, 'data-tile': `${side}-${i}`, disabled: joined.includes(i),
    'aria-pressed': chosen?.side === side && chosen.i === i,
    className: joined.includes(i) ? 'good' : bad.includes(`${side}-${i}`) ? 'miss shake' : undefined, onClick: () => tap(side, i) })
  return <><div className="match" ref={box}>
    <svg aria-hidden="true">{paths.map((path) => <g key={path}><path d={path} /><path d={path} /></g>)}</svg>
    {item.pairs.map(({ entry, picture }, row) => { const i = item.right[row]; const other = item.pairs[i].entry; return [
      <button key={'l' + row} {...tile('left', row)} aria-label={item.k === 'pictures' ? `Hình ${row + 1}` : undefined}>
        {item.k === 'pictures' && picture ? <Picture code={picture} /> : <Word entry={entry} />}</button>,
      <button key={'r' + row} {...tile('right', i)}>{item.k === 'pictures' ? <Word entry={other} /> : other.senses[0].meaning}</button>] })}
  </div><p role="status" className="hint">{bad.length > 0 && 'Hai ô này chưa khớp. Thử lại nhé.'}</p></>
}

function Result({ lesson, workspace, again, results, missed, questions }: Pick<Props, 'lesson' | 'workspace'> & {
  again(): void; results: boolean[]; missed: string[]; questions: Question[]
}) {
  const [fresh, setFresh] = useState(false)
  const [failed, setFailed] = useState(false)
  const right = results.filter(Boolean).length
  const passed = right >= PASS
  const stamped = stampDate(workspace.state, lesson.n)
  const home = '/lo-trinh/' + lesson.n
  return <section className="book" data-level={lesson.level}>
    <div><small>Bài {lesson.n}, {lesson.title}</small><h1>{right}/{questions.length} câu đúng</h1>
      <p>{passed ? stamped ? 'Dấu đã nằm trên lộ trình của bạn.' : 'Đủ điểm rồi. Đóng dấu vào sổ thôi.'
        : `Cần ${PASS} câu để đóng dấu. Xem lại mấy câu dưới đây rồi thử lần nữa.`}</p>
      {right < questions.length ? <div><h2>Câu cần xem lại</h2><ul>{questions.filter((_, i) => !results[i]).map((item, i) =>
        <li key={i}>{'pairs' in item ? item.ask : item.k === 'listen' ? <>Bài nghe: <span lang="ja">{plain(item.prompt)} {item.answer}</span></>
          : 'entry' in item ? <><b lang="ja">{item.entry.text}</b> {item.answer}, {item.entry.senses[0].meaning}</>
            : <><b lang="ja">{plain(item.k === 'blank' ? item.before + item.answer + item.after : item.answer)}</b> {item.meaning}</>}</li>)}</ul></div>
        : <p>Không sai câu nào.</p>}
      <div className="actions">
        {!passed ? <button type="button" className="primary" onClick={again}>Làm lại mini test</button>
          : stamped ? <Link className="primary" to={'/lo-trinh?tuyen=' + lesson.level}>Xem trên lộ trình</Link>
            : <button type="button" className="primary" onClick={() => {
              setFailed(false)
              workspace.update((prior) => setMark(prior, stampKey(lesson.n))).then(() => setFresh(true), () => setFailed(true))
            }}>Đóng dấu</button>}
        {missed.length > 0 && <Link className="button" to={'/on-tap?muc=' + missed.join(',')}>Ôn các từ vừa sai</Link>}
        <Link className="button" to={home}>Về bài {lesson.n}</Link></div>
      {failed && <p role="status">Chưa lưu được. Bấm lại để thử.</p>}
    </div>
    <div className={fresh ? 'page page-fresh' : 'page'}>{stamped ? <Stamp n={lesson.n} level={lesson.level} title={lesson.title} ja={lesson.ja} date={stamped} />
      : <div className="slot">{passed ? 'Chỗ đóng dấu' : <>Chưa đủ điểm<br />đóng dấu</>}</div>}{fresh && <Hanko />}</div>
  </section>
}
