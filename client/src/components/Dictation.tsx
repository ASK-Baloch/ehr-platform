import { useEffect, useRef, useState } from 'react'

/** F-059: voice-to-text for clinical notes using the browser Web Speech API (Chrome, Edge, Safari). */
const SR: any = typeof window !== 'undefined' ? (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition : undefined
export const dictationSupported = !!SR

export default function DictationButton({ onText }: { onText: (text: string) => void }) {
  const [on, setOn] = useState(false)
  const rec = useRef<any>(null)
  useEffect(() => () => rec.current?.stop(), [])
  if (!SR) return null
  function toggle() {
    if (on) { rec.current?.stop(); return }
    const r = new SR(); r.lang = 'en-US'; r.continuous = true; r.interimResults = false
    r.onresult = (e: any) => { for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) onText(e.results[i][0].transcript.trim()) }
    r.onend = () => setOn(false); r.onerror = () => setOn(false)
    rec.current = r; r.start(); setOn(true)
  }
  return <button type="button" onClick={toggle} aria-pressed={on} title={on ? 'Stop dictation' : 'Dictate'}
    className={`rounded px-2 py-0.5 text-xs ${on ? 'bg-red-600 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}>{on ? '● Stop' : '🎤 Dictate'}</button>
}
