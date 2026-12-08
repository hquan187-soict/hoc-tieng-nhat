import { useState } from 'react'
import { answerKey } from '@htn/content'

export function PracticeAnswer({ label, answers, dictation = false, onChecked }: {
  label: string; answers: string[]; dictation?: boolean; onChecked?: () => void
}) {
  const [input, setInput] = useState('')
  const [result, setResult] = useState('')
  const key = (value: string) => dictation ? answerKey(value).replace(/[。？！?.!]+$/u, '') : answerKey(value)

  return <div className="fields">
    <label className="field">{label}
      <textarea rows={2} lang="ja" maxLength={500} value={input}
        onChange={(event) => { setInput(event.target.value); setResult('') }} />
    </label>
    <div className="actions">
      <button className="primary" disabled={!key(input)} onClick={() => {
        const matches = answers.some((answer) => key(answer) === key(input))
        setResult(matches ? 'Khớp một đáp án trong mẫu.' : dictation
          ? 'Câu nhập khác transcript mẫu. Nghe lại và đối chiếu.'
          : 'Chưa chấm được câu này. Hãy tự đối chiếu với mẫu.')
        onChecked?.()
      }}>Đối chiếu</button>
    </div>
    {result && <div role="status">
      <p>{result}</p>
      {!dictation && answers.length > 0 && <p>Mẫu <bdi lang="ja">{answers.join(' / ')}</bdi></p>}
    </div>}
  </div>
}
