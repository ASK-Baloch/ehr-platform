import { useEffect, useRef, useState } from 'react'

/** F-005: client-side idle tracking — warn one minute before the 15-minute timeout, then sign out. The server enforces the same limit. */
export function useIdleTimeout(minutes: number, onTimeout: () => void) {
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null)
  const last = useRef(Date.now())
  const cb = useRef(onTimeout)
  cb.current = onTimeout
  useEffect(() => {
    const bump = () => { last.current = Date.now(); setSecondsLeft(null) }
    const events = ['mousedown', 'keydown', 'scroll', 'touchstart'] as const
    events.forEach((e) => window.addEventListener(e, bump, { passive: true }))
    const t = setInterval(() => {
      const left = Math.round((last.current + minutes * 60_000 - Date.now()) / 1000)
      if (left <= 0) { clearInterval(t); cb.current() } else if (left <= 60) setSecondsLeft(left)
    }, 1000)
    return () => { events.forEach((e) => window.removeEventListener(e, bump)); clearInterval(t) }
  }, [minutes])
  return { secondsLeft, stay: () => { last.current = Date.now(); setSecondsLeft(null) } }
}
