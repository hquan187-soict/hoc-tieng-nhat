export type Folder = { id: string; name: string; parent: string | null }
export type NoteContent = { title: string; body: string; folder: string | null }
type NoteOperation = NoteContent & {
  kind: 'note'; id: string; noteId: string; base: string | null; at: number; deleted: boolean; previous?: NoteContent
}
export type NoteOperationEntry = NoteOperation | (Folder & { kind: 'folder'; at: number })
export type NoteRevision = NoteContent & { id: string; at: number }
export type Note = NoteRevision & { noteId: string; conflictOf?: string; history: NoteRevision[] }
export type NoteImage = { id: string; blob: Blob; exportable: boolean }
export type Notebook = {
  cursor: number; remote: NoteOperationEntry[]; pending: NoteOperationEntry[]; images: NoteImage[]
}

export const emptyNotebook: Notebook = { cursor: 0, remote: [], pending: [], images: [] }

function changeSpan(base: string, value: string) {
  let start = 0
  while (start < base.length && start < value.length && base[start] === value[start]) start++
  let end = base.length
  let suffix = value.length
  while (end > start && suffix > start && base[end - 1] === value[suffix - 1]) { end--; suffix-- }
  return { start, end, value: value.slice(start, suffix) }
}

function mergeBody(base: string, left: string, right: string) {
  const [first, second] = [changeSpan(base, left), changeSpan(base, right)].sort((a, b) => a.start - b.start)
  if (first.end > second.start || first.start === second.start) return undefined
  return base.slice(0, first.start) + first.value + base.slice(first.end, second.start)
    + second.value + base.slice(second.end)
}

function threeWay(base: NoteContent | undefined, current: NoteContent, edit: NoteContent) {
  if (!base) return undefined
  const field = <T,>(old: T, left: T, right: T) => left === right || right === old ? left : left === old ? right : undefined
  const title = field(base.title, current.title, edit.title)
  const folder = field(base.folder, current.folder, edit.folder)
  const body = field(base.body, current.body, edit.body) ?? mergeBody(base.body, current.body, edit.body)
  if (title === undefined || folder === undefined || body === undefined) return undefined
  return { title, folder, body }
}

export function projectNotes(operations: NoteOperationEntry[]) {
  const folders = new Map<string, Folder>()
  const notes = new Map<string, Note>()
  const originalEdits = new Map<string, NoteRevision>()
  const branches = new Map<string, string>()
  const seen = new Set<string>()
  const deleted = new Set<string>()
  for (const edit of operations) {
    if (seen.has(edit.id)) continue
    seen.add(edit.id)
    if (edit.kind === 'folder') {
      folders.set(edit.id, { id: edit.id, name: edit.name, parent: edit.parent && folders.has(edit.parent) ? edit.parent : null })
      continue
    }
    // Descendants of a conflicting revision belong to that copy.
    const noteId = edit.base && branches.get(edit.base) || edit.noteId
    if (deleted.has(noteId) || deleted.has(edit.noteId)) continue
    if (edit.deleted) {
      deleted.add(noteId)
      notes.delete(noteId)
      continue
    }
    const raw = { id: edit.id, at: edit.at, title: edit.title, body: edit.body, folder: edit.folder }
    const current = notes.get(noteId)
    const merged = current && current.id !== edit.base
      ? threeWay(edit.base && branches.has(edit.base) ? edit.previous ?? originalEdits.get(edit.base) : undefined, current, raw)
      : raw
    originalEdits.set(edit.id, raw)
    if (!merged && current) {
      branches.set(edit.id, edit.id)
      notes.set(edit.id, { ...raw, noteId: edit.id, conflictOf: noteId, history: current.history.slice(-19) })
    } else if (merged) {
      branches.set(edit.id, noteId)
      const previous = current && { id: current.id, at: current.at, title: current.title, body: current.body, folder: current.folder }
      notes.set(noteId, { ...merged, id: edit.id, at: edit.at, noteId, conflictOf: current?.conflictOf,
        history: previous ? [...current.history.slice(-19), previous] : [] })
    }
  }
  return { folders: [...folders.values()], notes: [...notes.values()] }
}

export function confirmNote(noteId: string, base: string | null, content: NoteContent, deleted = false, previous?: NoteContent): NoteOperation {
  return { ...content, kind: 'note', id: crypto.randomUUID(), noteId, base, at: Date.now(), deleted, ...(previous && !deleted && { previous }) }
}
