let voice: SpeechSynthesisVoice | undefined
function findVoice() {
  voice = window.speechSynthesis?.getVoices().find((item) => item.localService && /^ja(?:-|$)/i.test(item.lang))
}
// Browsers fill the voice list late, so asking only at the first tap leaves that tap silent.
if (typeof window !== 'undefined' && window.speechSynthesis) {
  findVoice()
  window.speechSynthesis.addEventListener?.('voiceschanged', findVoice)
}

export function speakJapanese(text: string, rate = 1, onError?: () => void) {
  const speaker = window.speechSynthesis
  if (!voice) findVoice()
  if (!voice) return false
  const utterance = new SpeechSynthesisUtterance(text)
  utterance.voice = voice
  utterance.lang = voice.lang
  utterance.rate = rate
  utterance.onerror = ({ error }) => { if (error !== 'canceled' && error !== 'interrupted') onError?.() }
  // Cancelling an idle speaker can clip the start of the next word.
  if (speaker.speaking || speaker.pending) speaker.cancel()
  speaker.speak(utterance)
  return true
}
