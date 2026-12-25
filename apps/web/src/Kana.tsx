import { useState } from 'react'
import { Link } from 'react-router'
import { kanaFromRomaji } from '@htn/content'
import { Icon } from './art'
import { speakJapanese } from './skills-speech'

// The iPhone has the same rows in KanaScreen.swift.
const groups = [
  { name: 'Âm cơ bản', rows: ['a i u e o', 'ka ki ku ke ko', 'sa shi su se so', 'ta chi tsu te to', 'na ni nu ne no', 'ha hi fu he ho',
    'ma mi mu me mo', 'ya - yu - yo', 'ra ri ru re ro', 'wa - - - wo', "n'"] },
  { name: 'Âm đục', rows: ['ga gi gu ge go', 'za ji zu ze zo', 'da di du de do', 'ba bi bu be bo', 'pa pi pu pe po'] },
  { name: 'Âm ghép', rows: ['kya kyu kyo', 'sha shu sho', 'cha chu cho', 'nya nyu nyo', 'hya hyu hyo', 'mya myu myo', 'rya ryu ryo',
    'gya gyu gyo', 'ja ju jo', 'bya byu byo', 'pya pyu pyo'] },
]
const katakana = (text: string) => text.replace(/[ぁ-ゖ]/g, (letter) => String.fromCharCode(letter.charCodeAt(0) + 96))
const sound = (romaji: string) => ({ "n'": 'n', di: 'ji', du: 'zu', wo: 'o' })[romaji] ?? romaji
// ぢ, づ and を sound like another letter, so a question by ear could have two right answers.
const askable = groups.map(({ rows }) => rows.flatMap((row) => row.split(' ')).filter((item) => !['-', 'di', 'du', 'wo'].includes(item)))

function ask(group: number, before?: string) {
  const pool = askable[group].filter((item) => item !== before)
  const options = Array.from({ length: 4 }, () => pool.splice(Math.floor(Math.random() * pool.length), 1)[0])
  return { answer: options[Math.floor(Math.random() * 4)], options, byEar: Math.random() < .5 }
}

export function Kana() {
  const [script, setScript] = useState<'hira' | 'kata'>('hira')
  const [silent, setSilent] = useState(false)
  const show = (romaji: string) => script === 'kata' ? katakana(kanaFromRomaji(romaji)) : kanaFromRomaji(romaji)
  // The voice reads a lone は as "wa", but never a lone ハ.
  function say(romaji: string) {
    const spoken = speakJapanese(katakana(kanaFromRomaji(romaji)), 1, () => setSilent(true))
    setSilent(!spoken)
    return spoken
  }
  return <div className="lesson">
    <Link to="/lo-trinh">Về Lộ trình</Link>
    <h1>Bảng chữ</h1>
    <div className="lead"><p>Bấm vào chữ để nghe. Đọc được bảng này thì các bài sau nhẹ hơn nhiều. Bảng chữ không tính vào tiến độ.</p>
      <div className="seg" role="group" aria-label="Loại chữ">{([['hira', 'Hiragana'], ['kata', 'Katakana']] as const).map(([id, label]) =>
        <button key={id} type="button" aria-pressed={script === id} onClick={() => setScript(id)}>{label}</button>)}</div></div>
    {silent && <p role="status">Chưa có giọng Nhật trên máy.</p>}
    <KanaQuiz key={script} show={show} say={say} />
    <div className="kana-groups">{groups.map(({ name, rows }) => <section key={name}><h2>{name}</h2>
      <ul className="kana">{rows.map((row) => <li key={row}>{row.split(' ').map((item, i) => item === '-' ? <i key={i} />
        : <button key={i} type="button" aria-label={`Nghe ${show(item)}, ${sound(item)}`} onClick={() => say(item)}>
          <b lang="ja">{show(item)}</b><small>{sound(item)}</small></button>)}</li>)}</ul></section>)}</div>
  </div>
}

function KanaQuiz({ show, say }: { show(romaji: string): string; say(romaji: string): boolean }) {
  const [group, setGroup] = useState(0)
  const [item, setItem] = useState<ReturnType<typeof ask>>()
  const [picked, pick] = useState('')
  const [score, setScore] = useState({ right: 0, total: 0 })
  function next(at = group) {
    const question = ask(at, item?.answer)
    setItem({ ...question, byEar: question.byEar && say(question.answer) })
    pick('')
  }
  if (!item) return <section className="panel quiz"><div><h2>Đố chữ</h2><p>Nghe rồi chọn chữ, hoặc nhìn chữ rồi chọn cách đọc.</p></div>
    <button type="button" className="primary" onClick={() => next()}>Bắt đầu đố</button></section>
  const right = picked === item.answer
  return <section className="panel quiz-open" aria-label="Đố chữ">
    <header className="panel-heading"><div className="seg" role="group" aria-label="Nhóm chữ">{groups.map(({ name }, i) =>
      <button key={name} type="button" aria-pressed={group === i} onClick={() => { setGroup(i); next(i) }}>{name}</button>)}</div>
      <b>Đúng {score.right}/{score.total}</b></header>
    <div className="quiz-ask">{item.byEar
      ? <button type="button" className="round" aria-label="Nghe lại" onClick={() => say(item.answer)}><Icon name="speaker" /></button>
      : <strong lang="ja">{show(item.answer)}</strong>}
      <h2>{item.byEar ? 'Bạn nghe thấy chữ nào?' : 'Chữ này đọc thế nào?'}</h2></div>
    <div className="options options-row">{item.options.map((option) => <button key={option} type="button" disabled={Boolean(picked)} lang={item.byEar ? 'ja' : undefined}
      className={picked && option === item.answer ? 'good' : picked === option ? 'miss' : undefined} onClick={() => {
        pick(option)
        setScore({ right: score.right + Number(option === item.answer), total: score.total + 1 })
        if (!item.byEar) say(item.answer)
      }}>{item.byEar ? show(option) : sound(option)}</button>)}</div>
    {picked && <div className="quiz"><p role="status"><b>{right ? 'Đúng rồi.' : 'Chưa đúng.'}</b> <span lang="ja">{show(item.answer)}</span> đọc là {sound(item.answer)}.</p>
      <button type="button" className="primary" autoFocus onClick={() => next()}>Chữ tiếp</button></div>}
  </section>
}
