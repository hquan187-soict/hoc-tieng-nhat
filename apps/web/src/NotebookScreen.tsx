import { useEffect, useMemo, useRef, useState } from 'react'
import MarkdownIt from 'markdown-it'
import { accountRequest } from './auth'
import type { OwnerSession } from './auth'
import { download } from './download'
import { pngSize, zipFiles } from './archive'
import { confirmNote, emptyNotebook, projectNotes } from './notebook'
import type { Folder, Note, NoteContent, NoteImage, NoteOperationEntry } from './notebook'
import type { Workspace } from './workspace'

const markdown = new MarkdownIt({ html: false })
const mediaLink = /^note-image:([0-9a-f-]{36})$/
markdown.validateLink = (url) => /^https?:\/\//i.test(url) || mediaLink.test(url)
markdown.renderer.rules.link_open = (tokens, index, options, _env, renderer) => {
  const token = tokens[index]
  if (!/^https?:\/\//i.test(String(token.attrGet('href') ?? ''))) token.attrSet('href', '#')
  token.attrSet('rel', 'noreferrer noopener')
  token.attrSet('target', '_blank')
  return renderer.renderToken(tokens, index, options)
}
markdown.renderer.rules.image = (tokens, index, _options, env) => {
  const token = tokens[index]
  const alt = markdown.utils.escapeHtml(token.content)
  const source = (env?.urls as Map<string, string> | undefined)?.get(mediaLink.exec(String(token.attrGet('src') ?? ''))?.[1] ?? '')
  return source ? '<img src="' + source + '" alt="' + alt + '">' : '<span>[Ảnh không có trên máy: ' + alt + ']</span>'
}

function NotePreview({ body, images }: { body: string; images: NoteImage[] }) {
  const [urls, setUrls] = useState(new Map<string, string>())
  useEffect(() => {
    const values = new Map(images.map(({ id, blob }) => [id, URL.createObjectURL(blob)]))
    setUrls(values)
    return () => { for (const url of values.values()) URL.revokeObjectURL(url) }
  }, [images])
  return <div className="note-preview" dangerouslySetInnerHTML={{ __html: markdown.render(body, { urls }) }} />
}

type Snapshot = { cursor: number; operations: NoteOperationEntry[] }
function readSnapshot(value: unknown, cursor: number): Snapshot {
  const page = value as Partial<Snapshot> | null
  if (!page || !Number.isSafeInteger(page.cursor) || !Array.isArray(page.operations)
    || cursor + page.operations.length !== page.cursor) throw new Error('Trang đồng bộ không hợp lệ.')
  return { cursor: page.cursor, operations: page.operations }
}

const notebookOf = (workspace: Workspace) => workspace.state.notebook ?? emptyNotebook
const rootNote: NoteContent = { title: '', body: '', folder: null }
function appendEdit(workspace: Workspace, edit: NoteOperationEntry, image?: NoteImage) {
  return workspace.update((state) => {
    const notebook = state.notebook ?? emptyNotebook
    return { ...state, notebook: { ...notebook, pending: [...notebook.pending, edit],
      images: image ? [...notebook.images, image] : notebook.images } }
  })
}

function folderName(folder: Folder, folders: Folder[]): string {
  const parent = folders.find(({ id }) => id === folder.parent)
  return parent ? folderName(parent, folders) + ' / ' + folder.name : folder.name
}

function FolderSelect({ value, folders, onChange, label }: {
  value: string | null; folders: Folder[]; onChange: (value: string | null) => void; label: string
}) {
  return <label className="field">{label}
    <select value={value ?? ''} onChange={(event) => onChange(event.target.value || null)}>
      <option value="">Thư mục gốc</option>
      {folders.map((folder) => <option key={folder.id} value={folder.id}>{folderName(folder, folders)}</option>)}
    </select>
  </label>
}

function exportNotebook(folders: Folder[], notes: Note[], images: NoteImage[], zipped: boolean) {
  const referenced = new Map<string, NoteImage>()
  const redact = <T extends NoteContent,>(rev: T) => ({
    ...rev, body: rev.body.replace(/note-image:([0-9a-f-]{36})/g, (_, id: string) => {
      const image = images.find((item) => item.id === id && item.exportable)
      if (!image) return 'ảnh-đã-loại'
      referenced.set(id, image)
      return 'media/' + id + '.png'
    }),
  })
  const output = notes.map((note) => ({ ...redact(note), history: note.history.map(redact) }))
  const manifest = JSON.stringify({ version: 1, folders, notes: output, media: [...referenced.keys()].map((id) => 'media/' + id + '.png') }, null, 2)
  if (!zipped) {
    download('ghi-chu.json', manifest, 'application/json')
    return Promise.resolve()
  }
  const entries: [string, Blob][] = [['ghi-chu.json', new Blob([manifest], { type: 'application/json' })]]
  for (const [id, image] of referenced) entries.push(['media/' + id + '.png', image.blob])
  return zipFiles(entries).then((zip) => download('ghi-chu.zip', zip, 'application/zip'))
}

export function NotebookScreen({ workspace, owner, online, addCard }: {
  workspace: Workspace; owner?: OwnerSession; online: boolean; addCard: (front: string, back: string) => Promise<void>
}) {
  const notebook = notebookOf(workspace)
  const { notes, folders } = useMemo(() => projectNotes([...notebook.remote, ...notebook.pending]), [notebook])
  const [selected, select] = useState<string>()
  const [name, setName] = useState('')
  const [parent, setParent] = useState<string | null>(null)
  const [message, setMessage] = useState('')
  const [status, setStatus] = useState('')
  const [syncing, setSyncing] = useState(false)
  const running = useRef(false)
  const note = notes.find(({ noteId }) => noteId === selected)
  const latest = useRef(notebook)
  latest.current = notebook

  async function sync() {
    if (running.current || !workspace.ready || !owner || !online) return
    running.current = true
    setStatus('')
    setSyncing(true)
    try {
      let current = latest.current
      for (;;) {
        const sent = current.pending.slice(0, 2)
        const page = readSnapshot(await accountRequest('sync/notebook', owner, { cursor: current.cursor, operations: sent }), current.cursor)
        const received = new Set(page.operations.map(({ id }) => id))
        const saved = await workspace.update((state) => {
          const cached = state.notebook ?? emptyNotebook
          if (cached.cursor !== current.cursor) return state
          return { ...state, notebook: { ...cached, cursor: page.cursor,
            remote: [...cached.remote, ...page.operations], pending: cached.pending.filter(({ id }) => !received.has(id)) } }
        })
        current = saved.notebook ?? emptyNotebook
        if (page.operations.length < 50 && !current.pending.length) break
        if (page.operations.length === 0 && current.pending.length > 0 && sent.some(({ id }) => current.pending.some((op) => op.id === id))) {
          throw new Error('Máy chủ chưa xác nhận thao tác.')
        }
      }
      setStatus('Ghi chú đã đồng bộ.')
    } catch { setStatus('Chưa đồng bộ được. Các sửa đổi vẫn còn trên máy.') }
    finally { running.current = false; setSyncing(false) }
  }

  useEffect(() => {
    if (!online) setStatus('')
    else void sync()
  }, [online, workspace.ready, owner, notebook.pending.at(-1)?.id])

  return <>
    <h1>Ghi chú</h1>
    <div className="study-columns shelf-and-page">
      <section className="panel">
        <h2>Thư mục và ghi chú</h2>
        <form className="fields" onSubmit={(event) => {
          event.preventDefault()
          const trimmed = name.trim()
          if (!trimmed || !workspace.ready) return
          void appendEdit(workspace, { kind: 'folder', id: crypto.randomUUID(), at: Date.now(), name: trimmed, parent })
            .then(() => setName(''), () => setMessage('Chưa lưu được thư mục.'))
        }}>
          <FolderSelect value={parent} folders={folders} onChange={setParent} label="Trong thư mục" />
          <label className="field">Tên thư mục<input value={name} maxLength={100} onChange={(event) => setName(event.target.value)} required /></label>
          <button disabled={!workspace.ready}>Tạo thư mục</button>
        </form>
        <p>{folders.find(({ id }) => id === parent) ? folderName(folders.find(({ id }) => id === parent)!, folders) : 'Thư mục gốc'}</p>
        <ul className="note-list">{notes.filter((item) => item.folder === parent).map((item) => <li key={item.noteId}>
          <button type="button" aria-pressed={selected === item.noteId} onClick={() => select(item.noteId)}>
            {item.title}{item.conflictOf ? ' · Bản xung đột' : ''}
          </button>
        </li>)}</ul>
        <div className="actions">
          <button type="button" onClick={() => select(undefined)}>Ghi chú mới</button>
          {owner && <button type="button" disabled={!online || syncing} onClick={() => void sync()}>Đồng bộ ghi chú</button>}
          <button type="button" onClick={() => void exportNotebook(folders, notes, notebook.images, false)}>Xuất JSON</button>
          <button type="button" onClick={() => void exportNotebook(folders, notes, notebook.images, true)
            .catch(() => setMessage('Chưa tạo được ZIP.'))}>Xuất ZIP</button>
        </div>
        <p role="status">{owner ? !online ? 'Ngoại tuyến. Sửa đổi được lưu trên máy.' : syncing ? 'Đang đồng bộ…' : status
          : 'Ghi chú khách được lưu trên trình duyệt này.'}</p>
        {message && <p role="status">{message}</p>}
      </section>
      <NoteEditor key={selected ?? 'new'} note={note} initialFolder={parent} images={notebook.images} folders={folders}
        ready={workspace.ready && (!selected || Boolean(note))} addCard={addCard} onDelete={() => select(undefined)}
        save={(edit, image) => appendEdit(workspace, edit, image).then(() => {
          if (!edit.deleted) { select(edit.noteId); setParent(edit.folder) }
        })} />
    </div>
  </>
}

function NoteEditor({ note, initialFolder, images, folders, ready, save, addCard, onDelete }: {
  note?: Note; initialFolder: string | null; images: NoteImage[]; folders: Folder[]; ready: boolean
  save: (edit: ReturnType<typeof confirmNote>, image?: NoteImage) => Promise<void>
  addCard: (front: string, back: string) => Promise<void>; onDelete: () => void
}) {
  const [draft, setDraft] = useState<NoteContent>(note ?? { ...rootNote, folder: initialFolder })
  const [base, setBase] = useState(note)
  const [fileVersion, setFileVersion] = useState(0)
  const [dirty, setDirty] = useState(false)
  const [preview, setPreview] = useState(false)
  const [allowed, setAllowed] = useState(false)
  const [image, setImage] = useState<NoteImage>()
  const [proposal, setProposal] = useState<{ front: string; back: string }>()
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState('')
  const busy = useRef(false)
  const candidate = !note || dirty ? '' : markdown.parse(draft.body, {}).filter((token) => token.type === 'inline')
    .map((token) => token.children?.filter((child) => ['text', 'code_inline'].includes(child.type))
      .map((child) => child.content).join('').trim()).find(Boolean)?.slice(0, 2_000) ?? ''
  useEffect(() => {
    if (!dirty && note) { setDraft(note); setBase(note) }
    if (!dirty && !note) setDraft({ ...rootNote, folder: initialFolder })
  }, [note?.id, note?.title, note?.body, note?.folder, dirty, initialFolder])

  function edit(change: Partial<NoteContent>) {
    setDirty(true)
    setProposal(undefined)
    setDraft((current) => ({ ...current, ...change }))
  }

  async function attach(file: File) {
    try {
      if (file.size > 524_288) throw new Error('PNG tối đa 512 KiB.')
      pngSize(new Uint8Array(await file.arrayBuffer()))
      const blob = new Blob([file], { type: 'image/png' })
      const bitmap = await createImageBitmap(blob)
      bitmap.close()
      const id = crypto.randomUUID()
      setImage({ id, blob, exportable: allowed })
      setDirty(true)
      setDraft((current) => ({ ...current, body: current.body.replace(image ? '\n\n![Ảnh](note-image:' + image.id + ')' : /$^/, '')
        + '\n\n![Ảnh](note-image:' + id + ')' }))
      setError('')
    } catch { setError('Chỉ nhận PNG đọc được, tối đa 512 KiB và 4 megapixel.') }
  }

  async function submit(deleted = false) {
    if (!ready || busy.current || !draft.title.trim() || draft.body.length > 16_000) return
    busy.current = true
    try {
      const edit = confirmNote(note?.noteId ?? crypto.randomUUID(), base?.id ?? null, {
        title: draft.title.trim(), body: deleted ? '' : draft.body, folder: draft.folder,
      }, deleted, base && { title: base.title, body: base.body, folder: base.folder })
      await save(edit, deleted ? undefined : image)
      setDirty(false)
      setImage(undefined)
      setFileVersion((prior) => prior + 1)
      setError('')
      if (deleted) onDelete()
    } catch { setError('Không lưu được. Nội dung đang sửa vẫn còn trong biểu mẫu.') }
    finally { busy.current = false }
  }

  return <section className="panel">
    <h2>{note ? 'Chỉnh sửa ghi chú' : 'Ghi chú mới'}</h2>
    <form className="fields" onSubmit={(event) => { event.preventDefault(); void submit() }}>
      <label className="field">Tiêu đề<input required maxLength={160} value={draft.title} onChange={(event) => edit({ title: event.target.value })} /></label>
      <FolderSelect value={draft.folder} folders={folders} label="Lưu vào" onChange={(folder) => edit({ folder })} />
      <label className="field">Nội dung Markdown<textarea rows={10} maxLength={16_000} value={draft.body}
        onChange={(event) => edit({ body: event.target.value })} /></label>
      <div className="fields">
        <label><input type="checkbox" checked={allowed} onChange={(event) => setAllowed(event.target.checked)} /> Tôi có quyền cho ảnh này vào tệp xuất</label>
        <label className="field">Ảnh PNG trên máy <input key={fileVersion} type="file" accept=".png,image/png" onChange={(event) => {
          const file = event.currentTarget.files?.[0]
          if (file) void attach(file)
        }} /></label>
        <small>Ảnh đính kèm ở lại trên trình duyệt này. Ảnh từ URL không được tải trong bản xem trước.</small>
      </div>
      <div className="actions">
        <button className="primary" disabled={!ready}>Lưu ghi chú</button>
        <button type="button" aria-pressed={preview} onClick={() => setPreview(!preview)}>Xem trước</button>
        <button type="button" disabled={!candidate}
          onClick={() => setProposal({ front: draft.title, back: candidate })}>Đề xuất thẻ</button>
        {note && <button type="button" onClick={() => setDeleting(!deleting)}>Xóa ghi chú</button>}
      </div>
    </form>
    {deleting && <div className="actions">
      <span>Xóa ghi chú này?</span><button type="button" onClick={() => void submit(true)}>Xác nhận xóa</button>
      <button type="button" onClick={() => setDeleting(false)}>Giữ ghi chú</button>
    </div>}
    {preview && <NotePreview body={draft.body} images={image ? [...images, image] : images} />}
    {proposal && <section className="note-preview" aria-label="Đề xuất thẻ">
      <p>{proposal.front} → {proposal.back}</p>
      <div className="actions">
        <button type="button" onClick={() => {
          if (busy.current) return
          busy.current = true
          void addCard(proposal.front, proposal.back).then(() => { setProposal(undefined); setError('Đã tạo thẻ trong bộ cá nhân.') },
            () => setError('Chưa tạo được thẻ.')).finally(() => { busy.current = false })
        }}>Xác nhận tạo thẻ</button>
        <button type="button" onClick={() => setProposal(undefined)}>Hủy đề xuất</button>
      </div>
    </section>}
    {note && <details><summary>Lịch sử ({note.history.length})</summary>
      {[...note.history].reverse().map((old) => <details key={old.id}>
        <summary>{old.title} · {new Date(old.at).toLocaleString('vi')}</summary>
        <NotePreview body={old.body} images={images} />
      </details>)}
    </details>}
    {error && <p role="status">{error}</p>}
  </section>
}
