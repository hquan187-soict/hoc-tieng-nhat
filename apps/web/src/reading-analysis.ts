type Annotation = { text: string; reading?: string; note?: string; entryId?: string; uncertain?: true }

const rules: Annotation[] = [
  { text: 'ではありません', note: 'Mẫu phủ định lịch sự khi đi sau danh từ.' },
  { text: '架空猫', reading: 'かくうねこ', note: 'Mèo tưởng tượng trong fixture.', entryId: 'p04-fixture-vocab' },
  { text: '休みます', reading: 'やすみます', note: 'Mẫu động từ lịch sự.', entryId: 'p04-fixture-grammar' },
  { text: '図書館', reading: 'としょかん', note: 'Thư viện.' },
  { text: '今日', note: 'Có thể đọc きょう hoặc こんにち tùy ngữ cảnh.', uncertain: true },
]

export function analyzeReading(input: string): Annotation[] {
  const result: Annotation[] = []
  const kanji = /\p{Script=Han}/u
  for (let offset = 0; offset < input.length;) {
    const rule = rules.find(({ text }) => input.startsWith(text, offset) &&
      !(kanji.test(input[offset - 1] ?? '') && kanji.test(text[0])) &&
      !(kanji.test(text.at(-1) ?? '') && kanji.test(input[offset + text.length] ?? '')))
    if (rule) {
      result.push(rule)
      offset += rule.text.length
      continue
    }
    const text = String.fromCodePoint(input.codePointAt(offset)!)
    const uncertain = !/[\s\p{P}\p{S}]/u.test(text)
    const last = result.at(-1)
    if (last && !last.note && Boolean(last.uncertain) === uncertain) last.text += text
    else result.push(uncertain ? { text, uncertain: true } : { text })
    offset += text.length
  }
  return result
}
