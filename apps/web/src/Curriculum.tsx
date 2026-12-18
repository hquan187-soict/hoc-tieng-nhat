import type { OwnerSession } from './auth'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { exerciseMode, exercises } from '@htn/content'
import type { ContentPack } from '@htn/content'
import { contentLogin, loadPack } from './content'
import { curriculumEntries, kana, levels, paths } from './curriculum-model'
import type { Path } from './curriculum-model'
import type { Workspace } from './workspace'

export function nextLesson(units: ReturnType<typeof curriculumEntries>, completed: Record<string, boolean>, skipped: string[]) {
  return [
    ...kana.map(({ id }) => ({ id, optional: false, requires: undefined, missingPrerequisite: false })),
    ...units.map(({ entry, ...unit }) => ({ id: entry.id, ...unit })),
  ].find(({ id, optional, requires, missingPrerequisite }) =>
    !optional && completed[id] !== true && !skipped.includes(id) && !missingPrerequisite && (!requires || completed[requires]))
}

export function Curriculum({ workspace, online, owner }: { owner: OwnerSession | undefined; workspace: Workspace; online: boolean }) {
  const [path, setPath] = useState<Path>('jlpt')
  const [pack, setPack] = useState<ContentPack>()
  const [status, setStatus] = useState('')
  const [opened, setOpened] = useState<{ id: string; guided: boolean }>()
  const skipped = workspace.state.skippedUnits ?? []
  const level = workspace.state.level ?? 'N5'
  const completed = workspace.state.completedUnits ?? {}
  useEffect(() => {
    if (!online) return
    if (!owner) { setStatus(contentLogin); return }
    let current = true
    setStatus('Đang tải lộ trình…')
    loadPack(owner).then((value) => {
      if (current) { setPack(value); setStatus(value ? '' : 'Chưa phát hành học liệu.') }
    }, () => { if (current) setStatus('Chưa tải được lộ trình.') })
    return () => { current = false }
  }, [online, owner])

  const entries = online ? pack?.entries ?? [] : []
  const units = curriculumEntries(entries, level, path)
  const groups = [...new Set(units.map(({ group }) => group))]
  const suggested = nextLesson(units, completed, skipped)
  const bank = pack && online ? exercises(pack) : []
  const practice = (ids: string[], label: string, format?: 'diagnostic' | 'lesson') => {
    const candidates = ids.filter((id) => units.some(({ entry }) => entry.id === id &&
      entry.senses.some(({ unitId }) => bank.some((question) => question.unitId === unitId &&
        (format !== 'diagnostic' || exerciseMode(question) === 'recall')))))
    if (candidates.length < (format === 'lesson' ? 2 : 1)) return null
    const query = new URLSearchParams(candidates.slice(0, 12).map((id) => ['muc', id]))
    if (format) query.set('buoi', format)
    return <Link to={'/hoc?' + query}>{label}</Link>
  }
  const name = (id: string) => kana.find((unit) => unit.id === id)?.name ?? entries.find((entry) => entry.id === id)?.text ?? id
  const complete = (id: string, requires?: string) => workspace.apply((prior) => {
    if (requires && !prior.completedUnits?.[requires]) return prior
    return { ...prior, completedUnits: { ...prior.completedUnits, [id]: true } }
  })

  function controls(id: string, locked = false) {
    return <div className="actions">
      <button disabled={locked || !workspace.ready} onClick={() => setOpened({ id, guided: true })}>Mở theo lộ trình</button>
      <button onClick={() => setOpened({ id, guided: false })}>Xem tự do</button>
    </div>
  }

  return <>
    <h1>Lộ trình học</h1>
    <section className="panel">
      <div className="actions">
        <label className="inline-field">Cấp độ <select value={level} disabled={!workspace.ready} onChange={(event) => {
          const next = levels.find((item) => item === event.target.value)
          if (next) workspace.apply((prior) => ({ ...prior, level: next }))
          setOpened(undefined)
        }}>{levels.map((item) => <option key={item}>{item}</option>)}</select></label>
        <label className="inline-field">Đường học <select value={path} onChange={(event) => {
          setPath(event.target.value as Path); setOpened(undefined)
        }}>{Object.entries(paths).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
        {practice(units.map(({ entry }) => entry.id), 'Thử bài chẩn đoán tùy chọn', 'diagnostic')}
        {practice(units.map(({ entry }) => entry.id), 'Luyện bài tích hợp tùy chọn', 'lesson')}
      </div>
      {online && status && <p role="status">{status}</p>}
      {suggested && <div className="actions"><span>Đề xuất <bdi>{name(suggested.id)}</bdi></span>
        <button disabled={!workspace.ready} onClick={() => {
          workspace.apply((prior) => ({ ...prior, skippedUnits: [...new Set([...(prior.skippedUnits ?? []), suggested.id])] }))
          setOpened(undefined)
        }}>Bỏ qua đề xuất</button></div>}
      {skipped.length > 0 && <button disabled={!workspace.ready}
        onClick={() => workspace.apply((prior) => ({ ...prior, skippedUnits: [] }))}>Hiện lại đề xuất đã bỏ qua</button>}
    </section>
    <section className="panel knowledge-detail">
      <h2>Nền tảng kana</h2>
      {kana.map((unit) => <article key={unit.id}>
        <h3>{unit.name}</h3>
        <p>{unit.goal} {completed[unit.id] && 'Đã hoàn tất.'}</p>
        {controls(unit.id)}
        {opened?.id === unit.id && <>
          <ul lang="ja">{unit.rows.map((row) => <li key={row}>{[...row].join('　')}</li>)}</ul>
          {opened.guided && !completed[unit.id] && <button onClick={() => complete(unit.id)}>Xác nhận đã hoàn tất</button>}
        </>}
      </article>)}
    </section>
    {groups.length === 0 && online && pack && <p>
      {path === 'textbook' ? 'Cấp này chưa có ánh xạ giáo trình đã phát hành.' : 'Cấp này chưa có mục học.'}
    </p>}
    {groups.map((group) => {
      const items = units.filter((unit) => unit.group === group)
      return <section className="panel knowledge-detail" key={group}>
        <h2>{group}</h2>
        {items.map(({ entry, goal, optional, requires, missingPrerequisite }, index) => {
          const locked = missingPrerequisite || Boolean(requires && !completed[requires])
          const known = workspace.state.marks[entry.id]?.known ?? false
          return <article key={entry.id}>
            <h3>{index + 1}. <bdi lang="ja">{entry.text}</bdi></h3>
            <p>{goal} {optional && 'Tự chọn. '} {completed[entry.id] === true && 'Đã hoàn tất. '}{known && 'Đã biết.'}</p>
            {locked && requires && <p>Học có hướng dẫn cần hoàn tất <bdi>{name(requires)}</bdi> trước.</p>}
            {controls(entry.id, locked)}
            {opened?.id === entry.id && <>
              <p>{entry.senses.map(({ meaning }) => meaning).join(' · ')}</p>
              <div className="actions">
                <Link to={'/kham-pha/' + entry.id}>Xem thẻ kiến thức</Link>
                {practice([entry.id], 'Luyện mục này')}
                <button disabled={!workspace.ready} onClick={() => workspace.apply((prior) => ({
                  ...prior, marks: { ...prior.marks, [entry.id]: { ...prior.marks[entry.id], known: !known } },
                }))}>{known ? 'Bỏ dấu đã biết' : 'Đánh dấu đã biết'}</button>
                {opened.guided && !locked && completed[entry.id] !== true && <button onClick={() => complete(entry.id, requires)}>Xác nhận đã hoàn tất</button>}
              </div>
            </>}
          </article>
        })}
      </section>
    })}
  </>
}
