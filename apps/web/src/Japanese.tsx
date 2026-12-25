import { Icon } from './art'
import { Ring } from './Daily'
import { useState } from 'react'
import { Link } from 'react-router'

export type JapaneseSegment = { text: string; reading?: string }

export function Japanese({ segments, furigana }: { segments: JapaneseSegment[]; furigana: boolean }) {
  return (
    <span lang="ja" className="japanese">
      {segments.map(({ text, reading }, index) => furigana && reading ? (
        <ruby key={index}>{text}<rp>（</rp><rt>{reading}</rt><rp>）</rp></ruby>
      ) : text)}
    </span>
  )
}

const example: JapaneseSegment[] = [
  { text: '今日', reading: 'きょう' }, { text: 'は' }, { text: '日本語', reading: 'にほんご' },
  { text: 'を' }, { text: '勉強', reading: 'べんきょう' }, { text: 'します。' },
  { text: '学校', reading: 'がっこう' }, { text: 'で' }, { text: '漢字', reading: 'かんじ' }, { text: 'を読みます。' },
]

export function ComponentDemo() {
  const [furigana, setFurigana] = useState(true)
  const [flipped, setFlipped] = useState(false)
  return (
    <>
      <h1>Mẫu giao diện</h1>
      <section className="panel" aria-labelledby="preview-heading">
        <h2 id="preview-heading">Thẻ tiếng Nhật</h2>
        <label className="check"><input type="checkbox" checked={furigana}
          onChange={(event) => setFurigana(event.target.checked)} /> Hiện furigana</label>
        <div className="sample-card" aria-live="polite">
          {flipped ? 'Hôm nay tôi học tiếng Nhật. Tôi đọc chữ Hán ở trường.' :
            <Japanese segments={example} furigana={furigana} />}
        </div>
        <button className="primary" type="button" onClick={() => setFlipped(!flipped)}>
          {flipped ? 'Xem tiếng Nhật' : 'Xem nghĩa tiếng Việt'}
        </button>
      </section>
      {['light', 'dark'].map(mode => <section className="panel demo" key={mode} data-theme={mode}>
        <h2>{mode === 'light' ? 'Sáng' : 'Tối'}</h2>
        <label className="field">Viên thuốc<input placeholder="Nhập câu trả lời" /></label>
        <label className="remember">Bật nhắc học<input type="checkbox" role="switch" /></label>
        <div className="actions"><button className="primary">Bắt đầu</button><button>Tiếp tục</button><button className="ghost">Bỏ qua</button>
          <span className="badge"><Icon name="flame" />3 ngày</span><Ring done={12} goal={20} /><span className="toast">Đã lưu</span></div>
      </section>)}
      <p><Link to="/ca-nhan">Về Tài khoản</Link></p>
    </>
  )
}
