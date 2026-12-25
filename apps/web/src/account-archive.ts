import type { OwnerSession } from './auth'
import { accountRequest } from './auth'
import { download } from './download'
import { zipFiles } from './archive'
import { readWorkspace } from './workspace'
import type { NoteOperationEntry } from './notebook'
import type { useAccount } from './use-account'
import { isObject } from '@htn/contracts'

export async function exportAccount(owner: OwnerSession | undefined, account: ReturnType<typeof useAccount>, zip: boolean) {
  const [workspace, reviews, server] = await Promise.all([
    readWorkspace(owner?.ownerId ?? 'guest'),
    account.localReviews(),
    owner ? accountRequest('auth/export', owner) : null,
  ])
  if (owner && (!isObject(server) || !Array.isArray(server.notebook))) throw new Error('Invalid export')
  const media: [string, Blob][] = []
  const { notebook, decks, ...preferences } = workspace
  const notePaths = new Map<string, string>()
  for (const image of notebook?.images ?? []) {
    if (!zip || !image.exportable) continue
    const path = 'media/note-' + (media.length + 1) + '.png'
    notePaths.set(image.id, path)
    media.push([path, image.blob])
  }
  const redact = (body: string) => body.replace(/note-image:([0-9a-f-]{36})/g,
    (_, id: string) => notePaths.get(id) ?? 'ảnh-đã-loại')
  const noteOperation = (entry: NoteOperationEntry) => entry.kind === 'note' ? {
    ...entry, body: redact(entry.body),
    ...(entry.previous ? { previous: { ...entry.previous, body: redact(entry.previous.body) } } : {}),
  } : entry
  const portableDecks = decks?.map(({ media: images, notes, ...deck }) => {
    const paths = new Map<string, string>()
    for (const image of images) {
      if (!zip || !image.mayExport) continue
      const path = 'media/deck-' + (media.length + 1) + '.png'
      paths.set(image.id, path)
      media.push([path, image.blob])
    }
    const safePart = (part: typeof notes[number]['front'][number]) => part.type !== 'image' ? part
      : paths.has(part.value) ? { type: 'image', value: paths.get(part.value) } : { type: 'text', value: '[Ảnh đã loại]' }
    return { ...deck, notes: notes.map((note) => ({ ...note, front: note.front.map(safePart), back: note.back.map(safePart) })) }
  })
  const cloud = isObject(server) ? { account: server.account, devices: server.devices,
    reviewJournal: server.reviewJournal, course: server.course, notebook: (server.notebook as NoteOperationEntry[]).map(noteOperation),
    feedback: server.feedback } : null
  const manifest = JSON.stringify({
    version: 1, exportedAt: new Date().toISOString(), server: cloud,
    browser: { ...preferences, reviews, decks: portableDecks, notebook: notebook && {
      cursor: notebook.cursor, remote: notebook.remote.map(noteOperation), pending: notebook.pending.map(noteOperation),
    } },
    media: media.map(([path]) => path),
  }, null, 2)
  if (zip) {
    const blob = await zipFiles([['du-lieu.json', new Blob([manifest], { type: 'application/json' })], ...media])
    download('hoc-tieng-nhat.zip', blob, 'application/zip')
  } else {
    download('hoc-tieng-nhat.json', manifest, 'application/json')
  }
}
