import type { Level } from './curriculum-model'
import type { StudySkill } from './evaluation'
import type { ContentSource } from '@htn/content'

type Item = {
  skill: StudySkill
  prompt: string
  options: [string, string] | [string, string, string] | [string, string, string, string]
  correct: 0 | 1 | 2 | 3
  explanation: string
  passage?: string
  audio?: string
  trackId?: string
  recording?: string
  source?: ContentSource
}

export type MockSet = { id: string; level: Level; revision: string; items: (Item & { id: string })[] }
export type MockRelease = { version: number; sets: MockSet[]; invalidated: string[] }

export function mockQuestionRevision(version: number, set: MockSet, id: string) {
  return `${version}/${set.id}/${set.revision}/${id}`
}

export const jlptSkills = {
  recall: 'Từ vựng', grammar: 'Ngữ pháp', reading: 'Đọc hiểu', listening: 'Nghe hiểu',
} satisfies Record<StudySkill, string>
export const jlptModes = { mini: 'Đề mini', skill: 'Theo kỹ năng', full: 'Đề đầy đủ' }
export type JLPTMode = keyof typeof jlptModes

const sets: Record<Level, Item[]> = {
  N5: [
    { skill: 'recall', prompt: 'Chọn cách đọc của「駅」.', options: ['いえ', 'えき', 'みせ'], correct: 1, explanation: '駅 đọc là えき, nghĩa là nhà ga. いえ là nhà.' },
    { skill: 'recall', prompt: 'Chọn nghĩa của「休み」.', options: ['Ngày nghỉ', 'Buổi sáng', 'Chuyến đi'], correct: 0, explanation: '休み có nghĩa là nghỉ hoặc ngày nghỉ. Buổi sáng là 朝.' },
    { skill: 'grammar', prompt: 'まいあさ、七時（　）起きます。', options: ['を', 'で', 'に'], correct: 2, explanation: 'Dùng に với mốc giờ cụ thể. を đánh dấu tân ngữ.' },
    { skill: 'grammar', prompt: '図書館（　）本を読みます。', options: ['で', 'の', 'を'], correct: 0, explanation: 'で đánh dấu nơi diễn ra hành động đọc sách.' },
    { skill: 'reading', passage: '土曜日は店が休みです。日曜日は朝十時に開きます。', prompt: 'Cửa hàng mở lúc nào?', options: ['10 giờ thứ Bảy', '10 giờ Chủ Nhật', 'Trưa Chủ Nhật'], correct: 1, explanation: '日曜日 là Chủ Nhật, 朝十時 là 10 giờ sáng.' },
    { skill: 'listening', audio: 'あした、午後三時に駅の前で会いましょう。', prompt: 'Hai người hẹn gặp lúc mấy giờ?', options: ['3 giờ chiều', '3 giờ sáng', '2 giờ chiều'], correct: 0, explanation: '午後三時 là 3 giờ chiều. 駅の前 là trước nhà ga.' },
  ],
  N4: [
    { skill: 'recall', prompt: 'Chọn cách đọc của「予定」.', options: ['よしゅう', 'ようじ', 'よてい'], correct: 2, explanation: '予定（よてい）là kế hoạch hoặc lịch đã định. 用事（ようじ）là việc cần làm.' },
    { skill: 'recall', prompt: '「電車に間に合う」có nghĩa gì?', options: ['Lỡ tàu', 'Kịp tàu', 'Đổi tàu'], correct: 1, explanation: '間に合う là kịp. Đổi tàu dùng 乗り換える.' },
    { skill: 'grammar', prompt: '忘れない（　）、メモをしておきます。', options: ['ように', 'そうに', 'ところに'], correct: 0, explanation: '忘れないように chỉ mục đích tránh quên.' },
    { skill: 'grammar', prompt: '宿題を（　）から、出かけます。', options: ['する', 'したい', 'して'], correct: 2, explanation: 'Vてから diễn tả làm xong việc trước rồi mới làm việc sau.' },
    { skill: 'reading', passage: '雨の場合、遠足は中止です。お昼までに先生からメールが来ます。', prompt: 'Khi nào giáo viên sẽ gửi email?', options: ['Sau bữa trưa', 'Chậm nhất vào buổi trưa', 'Tối hôm trước'], correct: 1, explanation: 'お昼までに là hạn chót vào buổi trưa. までに chỉ thời hạn hoàn thành.' },
    { skill: 'listening', audio: 'バスはもう行ってしまったので、駅まで歩きましょう。', prompt: 'Người nói đề nghị điều gì?', options: ['Đi bộ đến ga', 'Đợi xe buýt', 'Về nhà'], correct: 0, explanation: 'Xe buýt đã đi rồi. 歩きましょう là lời đề nghị đi bộ.' },
  ],
  N3: [
    { skill: 'recall', prompt: 'Chọn nghĩa phù hợp của「見直す」trong「計画を見直す」.', options: ['Công bố', 'Bỏ qua', 'Xem xét lại'], correct: 2, explanation: '見直す là xem xét lại, ở đây có thể đi kèm điều chỉnh kế hoạch.' },
    { skill: 'recall', prompt: '「締め切りを延ばす」có nghĩa gì?', options: ['Lùi hạn chót', 'Rút ngắn hạn chót', 'Hủy công việc'], correct: 0, explanation: '延ばす là kéo dài, ở đây nghĩa là dời hạn chót về sau.' },
    { skill: 'grammar', prompt: '練習した（　）、必ず勝てるとは限らない。', options: ['ついでに', 'からといって', 'だけでなく'], correct: 1, explanation: '～からといって đi cùng phủ định để bác kết luận tất yếu từ một lý do.' },
    { skill: 'grammar', prompt: 'この制度は、利用者が増える（　）改善されてきた。', options: ['たびを', 'うえを', 'につれて'], correct: 2, explanation: '～につれて diễn tả hai sự thay đổi tiến triển cùng nhau.' },
    { skill: 'reading', passage: '受付は金曜日までです。ただし、定員に達した場合は、それより早く締め切ることがあります。', prompt: 'Khi nào có thể ngừng nhận đăng ký sớm?', options: ['Khi trời mưa', 'Khi đủ số người', 'Khi chưa ai đăng ký'], correct: 1, explanation: 'ただし nêu ngoại lệ. 定員に達した場合 là khi đạt số người tối đa.' },
    { skill: 'listening', audio: '資料は先に共有しておきます。質問があれば、会議の前日までに送ってください。', prompt: 'Nếu có câu hỏi, hạn gửi là khi nào?', options: ['Sau cuộc họp', 'Đúng trong cuộc họp', 'Chậm nhất ngày trước cuộc họp'], correct: 2, explanation: '会議の前日までに chỉ hạn tới ngày liền trước cuộc họp.' },
  ],
}

export function jlptQuestions(level: Level, mode: JLPTMode, skill: StudySkill, set?: MockSet) {
  const items = set?.items ?? sets[level].map((item, index) => ({ ...item, id: 'p13-' + level.toLowerCase() + '-' + (index + 1) }))
  const questions = items.map((item) => ({
    ...item,
    section: item.skill === 'recall' ? 'Từ vựng' : item.skill === 'listening' ? 'Nghe hiểu' : 'Ngữ pháp và đọc hiểu',
  }))
  if (mode === 'skill') return questions.filter((question) => question.skill === skill)
  if (mode === 'mini') return questions.filter((question, i) => questions.findIndex((item) => item.skill === question.skill) === i)
  return questions
}
