import type { JapaneseSegment } from './Japanese'

type Segment = JapaneseSegment & { entryId?: string }
type Passage = {
  id: string
  genre: string
  title: string
  lines: { japanese: Segment[]; vietnamese: string }[]
  question: string
  choices: string[]
  answer: string
  officialSource?: string
}

export const passages: Passage[] = [
  {
    id: 'story', genre: 'Truyện', title: 'Mèo trong trang vở',
    lines: [
      { japanese: [{ text: '架空猫', reading: 'かくうねこ', entryId: 'p04-fixture-vocab' }, { text: 'はノートの' },
        { text: '中', reading: 'なか' }, { text: 'にいます。' }], vietnamese: 'Chú mèo tưởng tượng ở trong trang vở.' },
      { japanese: [{ text: '隣', reading: 'となり' }, { text: 'に' }, { text: '小', reading: 'ちい' }, { text: 'さな' },
        { text: '家', reading: 'いえ' }, { text: 'があります。' }], vietnamese: 'Bên cạnh có một ngôi nhà nhỏ.' },
    ],
    question: 'Chú mèo ở đâu?', choices: ['Trong trang vở', 'Trong cửa hàng', 'Trong thư viện'], answer: 'Trong trang vở',
  },
  {
    id: 'dialogue', genre: 'Hội thoại', title: 'Hẹn ở thư viện',
    lines: [
      { japanese: [{ text: 'A　' }, { text: '明日', reading: 'あした' }, { text: 'は' },
        { text: '図書館', reading: 'としょかん' }, { text: 'へ' }, { text: '行', reading: 'い' }, { text: 'きますか。' }],
        vietnamese: 'A　Ngày mai bạn có đến thư viện không?' },
      { japanese: [{ text: 'B　はい、' }, { text: '午後', reading: 'ごご' }, { text: 'に' },
        { text: '行', reading: 'い' }, { text: 'きます。' }], vietnamese: 'B　Có, tôi sẽ đi vào buổi chiều.' },
    ],
    question: 'B đi thư viện lúc nào?', choices: ['Buổi sáng', 'Buổi chiều', 'Buổi tối'], answer: 'Buổi chiều',
  },
  {
    id: 'email', genre: 'Email', title: 'Xin nghỉ một ngày',
    lines: [
      { japanese: [{ text: '田中', reading: 'たなか' }, { text: 'さん、' }, { text: '明日', reading: 'あした' },
        { text: 'は' }, { text: '休みます', reading: 'やすみます', entryId: 'p04-fixture-grammar' }, { text: '。' }],
        vietnamese: 'Bạn Tanaka, ngày mai tôi nghỉ.' },
      { japanese: [{ text: '金曜日', reading: 'きんようび' }, { text: 'にまた' }, { text: '会', reading: 'あ' },
        { text: 'いましょう。' }], vietnamese: 'Hẹn gặp lại vào thứ Sáu.' },
    ],
    question: 'Hai người hẹn gặp lại hôm nào?', choices: ['Thứ Tư', 'Thứ Sáu', 'Chủ nhật'], answer: 'Thứ Sáu',
  },
  {
    id: 'culture', genre: 'Văn hóa', title: 'Trước bữa ăn',
    lines: [
      { japanese: [{ text: '食事', reading: 'しょくじ' }, { text: 'の' }, { text: '前', reading: 'まえ' },
        { text: 'に「いただきます」と' }, { text: '言', reading: 'い' }, { text: 'います。' }],
        vietnamese: 'Người ta nói “itadakimasu” trước bữa ăn.' },
    ],
    question: 'Câu chào được nói vào lúc nào?', choices: ['Trước bữa ăn', 'Sau bữa ăn'], answer: 'Trước bữa ăn',
  },
  {
    id: 'jlpt', genre: 'Mẫu luyện JLPT', title: 'Giờ đóng cửa',
    lines: [
      { japanese: [{ text: '図書館', reading: 'としょかん' }, { text: 'は' }, { text: '午後', reading: 'ごご' },
        { text: '六時', reading: 'ろくじ' }, { text: 'に' }, { text: '閉', reading: 'し' }, { text: 'まります。' }],
        vietnamese: 'Thư viện đóng cửa lúc sáu giờ chiều.' },
    ],
    question: 'Thư viện đóng cửa lúc mấy giờ?', choices: ['5 giờ chiều', '6 giờ chiều', '7 giờ chiều'], answer: '6 giờ chiều',
  },
  {
    id: 'official-news', genre: 'Tin chính thức', title: 'Đọc thông tin thời tiết trên trang JMA',
    lines: [{ japanese: [{ text: '天気', reading: 'てんき' }, { text: 'の' }, { text: '情報', reading: 'じょうほう' },
      { text: 'を' }, { text: '確認', reading: 'かくにん' }, { text: 'します。' }], vietnamese: 'Kiểm tra thông tin thời tiết.' }],
    officialSource: 'https://www.jma.go.jp/jma/en/Activities/forecast.html',
    question: 'Câu mẫu nói về thông tin gì?', choices: ['Thời tiết', 'Lịch tàu'], answer: 'Thời tiết',
  },
]

export const writingPrompts = [
  { id: 'kana', title: 'Kana', prompt: 'Viết lại từ ねこ bằng kana.', answers: ['ねこ', 'ネコ'] },
  { id: 'kanji', title: 'Kanji', prompt: 'Viết Kanji của ねこ (mèo).', answers: ['猫'] },
  { id: 'translation', title: 'Dịch câu', prompt: 'Viết tiếng Nhật cho “Ngày mai tôi nghỉ”.', answers: ['明日は休みます。', 'あしたはやすみます。'] },
  { id: 'sentence', title: 'Đặt câu', prompt: 'Viết một câu mời bạn đến thư viện và so lại với “いっしょに図書館へ行きませんか。”', answers: [] },
]

export const roleplayLines = [
  { prompt: 'こんにちは。明日は図書館へ行きますか。', goal: 'Chào và trả lời bạn sẽ đi hay không.', example: 'はい、行きます。' },
  { prompt: '何時ごろ行きますか。', goal: 'Nói một giờ hẹn.', example: '午後三時ごろ行きます。' },
]
