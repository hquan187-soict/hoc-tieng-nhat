import { openDB } from 'idb'
import type { DBSchema, IDBPDatabase } from 'idb'
import {
  acknowledgedIds, appendPage, isReviewEvent, isUuid, PUSH_BYTES, PUSH_LIMIT, replaceJournal, sameJson,
} from '@htn/contracts'
import type { JournalEntry, JournalPosition, PushRequest, PushResult, ReviewEvent } from '@htn/contracts'

type Draft = Omit<ReviewEvent, 'deviceSequence'>
type Pending = { event: ReviewEvent; rejection?: PushResult['rejected'][number]['code'] }
type Account = {
  deviceId: string
  nextSequence: number
  pending: Pending[]
  cursor: JournalPosition
  journal: JournalEntry[]
}
export type SyncSession = { ownerId: string; sessionId: string }

interface SyncDatabase extends DBSchema {
  accounts: { key: string; value: Account }
  session: { key: 'current'; value: SyncSession }
}

export class SyncStore {
  private constructor(private readonly db: IDBPDatabase<SyncDatabase>) {}

  static async open(name = 'htn-review-sync') {
    return new SyncStore(await openDB<SyncDatabase>(name, 1, {
      upgrade(database) {
        database.createObjectStore('accounts')
        database.createObjectStore('session')
      },
    }))
  }

  close() {
    this.db.close()
  }

  async activate(ownerId: string): Promise<SyncSession> {
    if (!isUuid(ownerId)) throw new Error('Invalid account')
    const session = { ownerId: ownerId.toLowerCase(), sessionId: crypto.randomUUID() }
    const tx = this.db.transaction(['accounts', 'session'], 'readwrite')
    const accounts = tx.objectStore('accounts')
    if (!await accounts.get(session.ownerId)) {
      await accounts.add({
        deviceId: crypto.randomUUID(), nextSequence: 1, pending: [], cursor: null, journal: [],
      }, session.ownerId)
    }
    await Promise.all([tx.objectStore('session').put(session, 'current'), tx.done])
    return session
  }

  async logout(session: SyncSession) {
    const tx = this.db.transaction(['accounts', 'session'], 'readwrite')
    const sessions = tx.objectStore('session')
    const accounts = tx.objectStore('accounts')
    if (sameJson(await sessions.get('current'), session)) {
      const account = await accounts.get(session.ownerId)
      if (account && !account.pending.length) await accounts.delete(session.ownerId)
      await sessions.delete('current')
    }
    await tx.done
  }

  async read(session: SyncSession) {
    const tx = this.db.transaction(['accounts', 'session'])
    const active = await tx.objectStore('session').get('current')
    const account = await tx.objectStore('accounts').get(session.ownerId)
    await tx.done
    if (!sameJson(active, session) || !account) throw new Error('Inactive sync session')
    return account
  }

  private async update<T>(session: SyncSession, update: (account: Account) => T): Promise<T> {
    const tx = this.db.transaction(['accounts', 'session'], 'readwrite', { durability: 'strict' })
    const active = await tx.objectStore('session').get('current')
    const store = tx.objectStore('accounts')
    const account = await store.get(session.ownerId)
    if (!sameJson(active, session) || !account) {
      await tx.done
      throw new Error('Inactive sync session')
    }
    const result = update(account)
    await Promise.all([store.put(account, session.ownerId), tx.done])
    return result
  }

  enqueue(session: SyncSession, draft: Draft): Promise<ReviewEvent> {
    return this.update(session, (account) => {
      const prior = account.pending.find(({ event }) => event.eventId.toLowerCase() === draft.eventId.toLowerCase())
      const event = { ...draft, deviceSequence: prior?.event.deviceSequence ?? account.nextSequence }
      if (!isReviewEvent(event)) throw new Error('Invalid review event')
      if (prior) {
        if (!sameJson(prior.event, event)) throw new Error('Event ID already queued with different data')
        return prior.event
      }
      account.pending.push({ event })
      account.nextSequence += 1
      return event
    })
  }

  async batch(session: SyncSession): Promise<PushRequest | null> {
    const account = await this.read(session)
    const batch: PushRequest = { deviceId: account.deviceId, batchId: crypto.randomUUID(), events: [] }
    for (const pending of account.pending) {
      if (pending.rejection) continue
      batch.events.push(pending.event)
      if (new TextEncoder().encode(JSON.stringify(batch)).length > PUSH_BYTES) {
        batch.events.pop()
        if (!batch.events.length) throw new Error('Queued event exceeds the Push limit')
        break
      }
      if (batch.events.length === PUSH_LIMIT) break
    }
    return batch.events.length ? batch : null
  }

  async applyAck(session: SyncSession, batch: PushRequest, value: unknown) {
    const accepted = new Set(acknowledgedIds(batch.events, value))
    const rejected = new Map((value as PushResult).rejected.map((item) => [item.eventId.toLowerCase(), item.code]))
    const sent = new Map(batch.events.map((event) => [event.eventId.toLowerCase(), event]))
    await this.update(session, (account) => {
      if (account.deviceId !== batch.deviceId) throw new Error('Invalid Push device')
      account.pending = account.pending.filter((item) => {
        const id = item.event.eventId.toLowerCase()
        if (!sameJson(sent.get(id), item.event)) return true
        if (accepted.has(id)) return false
        item.rejection = rejected.get(id)
        return true
      })
    })
  }

  async applyPull(session: SyncSession, value: unknown) {
    return this.update(session, (account) => {
      const updated = appendPage(account.journal, account.cursor, value)
      account.journal = updated.changes
      account.cursor = updated.cursor
      return account.cursor
    })
  }

  async applySnapshot(session: SyncSession, originalCursor: JournalPosition, value: unknown) {
    await this.update(session, (account) => {
      if (originalCursor !== account.cursor) throw new Error('Stale snapshot')
      const updated = replaceJournal(account.journal, value)
      account.journal = updated.changes
      account.cursor = updated.cursor
    })
  }
}
