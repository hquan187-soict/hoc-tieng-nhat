import { useState } from 'react'
import { Link } from 'react-router'
import { Japanese } from './Japanese'
import { analyzeReading } from './reading-analysis'
import { passages } from './skills-samples'

function PassageView({ passage }: { passage: typeof passages[number] }) {
  const [ruby, setRuby] = useState('always')
  const [translation, setTranslation] = useState('parallel')
  const [furigana, setFurigana] = useState<number[]>([])
  const [translated, setTranslated] = useState<number[]>([])
  const [answer, setAnswer] = useState('')
  const lookup = new Map(passage.lines.flatMap(({ japanese }) => japanese.flatMap(({ text, entryId }) =>
    entryId ? [[entryId, text] as const] : [])))

  function toggle(values: number[], index: number) {
    return values.includes(index) ? values.filter((value) => value !== index) : [...values, index]
  }

  return <section className="panel">
    <h2>{passage.title}</h2>
    {passage.officialSource && <p>Đoạn dẫn tự soạn. <a href={passage.officialSource} target="_blank" rel="noreferrer">Mở trang chính thức của JMA</a></p>}
    <div className="actions">
      <label className="inline-field">Furigana
        <select value={ruby} onChange={(event) => setRuby(event.target.value)}>
          <option value="always">Luôn hiện</option><option value="tap">Khi cần</option><option value="never">Ẩn</option>
        </select>
      </label>
      <label className="inline-field">Bản dịch
        <select value={translation} onChange={(event) => setTranslation(event.target.value)}>
          <option value="parallel">Song song</option><option value="tap">Bấm để xem</option><option value="after">Sau câu hỏi</option>
        </select>
      </label>
    </div>
    {passage.lines.map(({ japanese, vietnamese }, index) => <div className="knowledge-detail" key={index}>
      <p><Japanese segments={japanese} furigana={ruby === 'always' || (ruby === 'tap' && furigana.includes(index))} /></p>
      <div className="actions">
        {ruby === 'tap' && japanese.some(({ reading }) => reading) && <button aria-pressed={furigana.includes(index)}
          onClick={() => setFurigana(toggle(furigana, index))}>Furigana câu {index + 1}</button>}
        {translation === 'tap' && <button aria-pressed={translated.includes(index)}
          onClick={() => setTranslated(toggle(translated, index))}>Bản dịch câu {index + 1}</button>}
      </div>
      {(translation === 'parallel' || (translation === 'tap' && translated.includes(index)) ||
        (translation === 'after' && answer)) && <p>{vietnamese}</p>}
    </div>)}
    {lookup.size > 0 && <ul>{[...lookup].map(([id, text]) =>
      <li key={id}><Link to={'/kham-pha/' + id}>Tra <bdi lang="ja">{text}</bdi></Link></li>)}</ul>}
    <fieldset className="knowledge-detail">
      <legend>{passage.question}</legend>
      <div className="actions">{passage.choices.map((choice) =>
        <button key={choice} aria-pressed={answer === choice} onClick={() => setAnswer(choice)}>{choice}</button>)}</div>
      {answer && <p role="status">{answer === passage.answer ? 'Đúng theo đoạn đọc.' : 'Đọc lại đoạn trên và thử một lựa chọn khác.'}</p>}
    </fieldset>
  </section>
}

export function ReaderSkills() {
  const [id, setId] = useState(passages[0].id)
  const [pasted, setPasted] = useState('')
  const [analysis, setAnalysis] = useState<ReturnType<typeof analyzeReading>>([])
  const passage = passages.find((item) => item.id === id) ?? passages[0]
  return <>
    <label className="field">Đoạn đọc
      <select value={id} onChange={(event) => setId(event.target.value)}>
        {passages.map(({ id, genre, title }) => <option key={id} value={id}>{genre} · {title}</option>)}
      </select>
    </label>
    <PassageView key={passage.id} passage={passage} />
    <section className="panel knowledge-detail">
      <h2>Phân tích đoạn tự nhập</h2>
      <p>Đối chiếu mẫu từ và cấu trúc ngay trong trình duyệt. Phần chưa chắc được đánh dấu.</p>
      <form className="fields" onSubmit={(event) => { event.preventDefault(); setAnalysis(analyzeReading(pasted)) }}>
        <label className="field">Đoạn tiếng Nhật
          <textarea lang="ja" rows={4} maxLength={1000} value={pasted} onChange={(event) => {
            setPasted(event.target.value)
            setAnalysis([])
          }} />
        </label>
        <div className="actions">
          <button className="primary" disabled={!pasted.trim()}>Phân tích</button>
          <button type="button" onClick={() => { setPasted(''); setAnalysis([]) }}>Xóa đoạn</button>
        </div>
      </form>
      {analysis.length > 0 && <>
        <p className="reading-analysis" aria-label="Đoạn đã phân tích">{analysis.map((item, index) =>
          item.uncertain ? <mark key={index} lang="ja">{item.text}</mark>
            : <Japanese key={index} segments={[item]} furigana />)}</p>
        <ul>{analysis.filter(({ note, uncertain }) => note || uncertain).map((item, index) =>
          <li key={index}><bdi lang="ja">{item.text}</bdi> · {item.uncertain ? 'Chưa chắc.' : 'Khớp mẫu.'}
            {item.note && ' ' + item.note}
            {item.entryId && <> <Link to={'/kham-pha/' + item.entryId}>Tra mục này</Link></>}
          </li>)}</ul>
      </>}
    </section>
  </>
}
