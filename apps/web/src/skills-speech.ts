export function speakJapanese(text: string, rate = 1, onError?: () => void) {
  const speaker = window.speechSynthesis
  const voice = speaker?.getVoices().find((item) => item.localService && /^ja(?:-|$)/i.test(item.lang))
  if (!voice) return false
  const utterance = new SpeechSynthesisUtterance(text)
  utterance.voice = voice
  utterance.lang = voice.lang
  utterance.rate = rate
  utterance.onerror = ({ error }) => { if (error !== 'canceled' && error !== 'interrupted') onError?.() }
  speaker.cancel()
  speaker.speak(utterance)
  return true
}
