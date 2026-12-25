import { Lessons, useCatalog } from './catalog'
import type { OwnerSession } from './auth'
import type { Level } from './curriculum-model'
import { useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { ReaderSkills } from './ReaderSkills'
import { ListeningSkills } from './ListeningSkills'
import { RoleplaySkills } from './RoleplaySkills'
import { PracticeAnswer } from './PracticeAnswer'
import { writingPrompts } from './skills-samples'

const tabs = { doc: 'Đọc', nghe: 'Nghe', noi: 'Nói', viet: 'Viết' } as const

function WritingSkills() {
  const [id, setId] = useState(writingPrompts[0].id)
  const prompt = writingPrompts.find((item) => item.id === id) ?? writingPrompts[0]
  return <section className="panel knowledge-detail">
    <h2>Luyện viết</h2>
    <label className="field">Dạng luyện viết
      <select value={id} onChange={(event) => setId(event.target.value)}>
        {writingPrompts.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}
      </select>
    </label>
    <p>{prompt.prompt}</p>
    <PracticeAnswer key={prompt.id} label="Câu bạn viết" answers={prompt.answers} />
  </section>
}

export function Skills({ owner, level }: { owner?: OwnerSession; level: Level }) {
  const release = useCatalog(owner)
  const [params] = useSearchParams()
  const skill = params.get('ky-nang') ?? 'doc'
  return <div className="skills-workspace">
    <h1>Kỹ năng</h1>
    <nav className="tabs" aria-label="Chọn kỹ năng">
      {Object.entries(tabs).map(([id, title]) =>
        <Link key={id} to={'?ky-nang=' + id} aria-current={skill === id ? 'page' : undefined}>{title}</Link>)}
    </nav>
    {release === false ? <p>Đang tải học liệu…</p> : release === null ? <p>Chưa tải được học liệu.</p> : release && owner && (skill === 'doc' || skill === 'nghe')
      ? <Lessons key={skill} owner={owner} release={release} kind={skill === 'doc' ? 'reading' : 'listening'} level={level} />
      : skill === 'nghe' ? <ListeningSkills /> : skill === 'noi' ? <RoleplaySkills />
      : skill === 'viet' ? <WritingSkills /> : <ReaderSkills />}
  </div>
}
