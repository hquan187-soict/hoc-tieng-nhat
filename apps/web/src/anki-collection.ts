import type { Database } from 'sql.js'
import { deckCards, recallText } from './personal-deck'
import type { Deck, FieldPart } from './personal-deck'

// Legacy collection v11 layout and Basic templates from the SP-11 generated fixture.
const schema = `
CREATE TABLE col (id INTEGER PRIMARY KEY, crt INTEGER NOT NULL, mod INTEGER NOT NULL, scm INTEGER NOT NULL,
  ver INTEGER NOT NULL, dty INTEGER NOT NULL, usn INTEGER NOT NULL, ls INTEGER NOT NULL, conf TEXT NOT NULL,
  models TEXT NOT NULL, decks TEXT NOT NULL, dconf TEXT NOT NULL, tags TEXT NOT NULL);
CREATE TABLE notes (id INTEGER PRIMARY KEY, guid TEXT NOT NULL, mid INTEGER NOT NULL, mod INTEGER NOT NULL,
  usn INTEGER NOT NULL, tags TEXT NOT NULL, flds TEXT NOT NULL, sfld INTEGER NOT NULL,
  csum INTEGER NOT NULL, flags INTEGER NOT NULL, data TEXT NOT NULL);
CREATE TABLE cards (id INTEGER PRIMARY KEY, nid INTEGER NOT NULL, did INTEGER NOT NULL, ord INTEGER NOT NULL,
  mod INTEGER NOT NULL, usn INTEGER NOT NULL, type INTEGER NOT NULL, queue INTEGER NOT NULL,
  due INTEGER NOT NULL, ivl INTEGER NOT NULL, factor INTEGER NOT NULL, reps INTEGER NOT NULL,
  lapses INTEGER NOT NULL, left INTEGER NOT NULL, odue INTEGER NOT NULL, odid INTEGER NOT NULL,
  flags INTEGER NOT NULL, data TEXT NOT NULL);
CREATE TABLE revlog (id INTEGER PRIMARY KEY, cid INTEGER NOT NULL, usn INTEGER NOT NULL, ease INTEGER NOT NULL,
  ivl INTEGER NOT NULL, lastIvl INTEGER NOT NULL, factor INTEGER NOT NULL, time INTEGER NOT NULL, type INTEGER NOT NULL);
CREATE TABLE graves (usn INTEGER NOT NULL, oid INTEGER NOT NULL, type INTEGER NOT NULL);
CREATE INDEX ix_notes_usn ON notes (usn);
CREATE INDEX ix_cards_usn ON cards (usn);
CREATE INDEX ix_revlog_usn ON revlog (usn);
CREATE INDEX ix_cards_nid ON cards (nid);
CREATE INDEX ix_cards_sched ON cards (did, queue, due);
CREATE INDEX ix_revlog_cid ON revlog (cid);
CREATE INDEX ix_notes_csum ON notes (csum);
`

function model(id: number, reversed: boolean) {
  const directions = reversed ? [['Front', 'Back'], ['Back', 'Front']] : [['Front', 'Back']]
  return {
    id, name: reversed ? 'Basic (and reversed card)' : 'Basic', type: 0, mod: 0, usn: 0, sortf: 0, did: null,
    css: '.card { font-family: sans-serif; font-size: 20px; text-align: center; }',
    latexPre: '', latexPost: '', latexsvg: false, originalStockKind: reversed ? 2 : 1,
    flds: ['Front', 'Back'].map((name, ord) => ({ name, ord, font: 'Arial', size: 20, sticky: false, rtl: false })),
    req: directions.map((_, ord) => [ord, 'any', [ord]]),
    tmpls: directions.map(([front, back], ord) => ({
      name: 'Card ' + (ord + 1), ord, qfmt: '{{' + front + '}}', afmt: '{{FrontSide}}\n\n<hr id=answer>\n\n{{' + back + '}}',
      bqfmt: '', bafmt: '', did: null, bfont: '', bsize: 0,
    })),
  }
}

function fieldHtml(parts: FieldPart[], names: Map<string, string>) {
  return parts.map((part) => {
    switch (part.type) {
      case 'text': return part.value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('\x1f', '&#31;')
      case 'image': return '<img src="' + names.get(part.value) + '">'
      case 'break': return '<br>'
      case 'bold': return '<b>'
      case 'end-bold': return '</b>'
    }
  }).join('')
}

function ankiDeck(id: number, name: string, mod: number) {
  return { id, name, mod, usn: -1, lrnToday: [0, 0], revToday: [0, 0], newToday: [0, 0], timeToday: [0, 0],
    collapsed: false, browserCollapsed: false, desc: '', dyn: 0, conf: 1, extendNew: 0, extendRev: 0 }
}

export async function createAnkiCollection(db: Database, deck: Deck, names: Map<string, string>) {
  if (!deck.notes.length) throw new Error('Bộ thẻ trống.')
  const now = Date.now()
  const seconds = Math.floor(now / 1000)
  const basic = now
  const reversed = now + 1
  const deckId = now + 2
  const cardCount = deckCards(deck).length
  const config = { id: 1, mod: 0, name: 'Default', usn: 0, maxTaken: 60, autoplay: true, timer: 0, replayq: true,
    new: { bury: false, delays: [1, 10], initialFactor: 2500, ints: [1, 4, 0], order: 1, perDay: 20 },
    rev: { bury: false, ease4: 1.3, ivlFct: 1, maxIvl: 36500, perDay: 200, hardFactor: 1.2 },
    lapse: { delays: [10], leechAction: 1, leechFails: 8, minInt: 1, mult: 0 },
  }
  db.run(schema)
  db.run('INSERT INTO col VALUES (1,?,?,?,11,0,0,0,?,?,?,?,?)', [
    seconds, now, now, JSON.stringify({ schedVer: 2, nextPos: cardCount + 1, curDeck: deckId, curModel: basic, activeDecks: [deckId] }),
    JSON.stringify({ [basic]: model(basic, false), [reversed]: model(reversed, true) }),
    JSON.stringify({ 1: ankiDeck(1, 'Default', 0), [deckId]: ankiDeck(deckId, deck.name.replaceAll('::', ' · '), seconds) }),
    JSON.stringify({ 1: config }), '{}',
  ])
  const encoder = new TextEncoder()
  let position = 0
  for (const [index, note] of deck.notes.entries()) {
    const noteId = now + index
    const sort = recallText(note.front)
    const checksum = new DataView(await crypto.subtle.digest('SHA-1', encoder.encode(sort))).getUint32(0)
    db.run("INSERT INTO notes VALUES (?,?,?,?, -1, '', ?,?,?, 0, '')", [
      noteId, note.guid, note.reversed ? reversed : basic, seconds,
      fieldHtml(note.front, names) + '\x1f' + fieldHtml(note.back, names), sort, checksum,
    ])
    for (let ord = 0; ord < (note.reversed ? 2 : 1); ord++) {
      position++
      db.run("INSERT INTO cards VALUES (?,?,?,?,?, -1,0,0,?,0,0,0,0,0,0,0,0,'')", [
        now + position, noteId, deckId, ord, seconds, position,
      ])
    }
  }
}
