import { useEffect, useRef, useState } from 'react'
import { Button } from './ui'

/** Webcam photo capture for patient profiles (spec 2.5.2 hardware: webcam). Falls back to file upload. */
export default function WebcamCapture({ onCapture }: { onCapture: (dataUrl: string) => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const [stream, setStream] = useState<MediaStream | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => () => stream?.getTracks().forEach((t) => t.stop()), [stream])
  const start = async () => {
    try { const s = await navigator.mediaDevices.getUserMedia({ video: { width: 480, height: 480 } }); setStream(s); if (video.current) video.current.srcObject = s }
    catch { setErr('Camera not available. Upload a photo instead.') }
  }
  const snap = () => {
    const v = video.current!; const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight
    c.getContext('2d')!.drawImage(v, 0, 0); onCapture(c.toDataURL('image/jpeg', 0.85)); stream?.getTracks().forEach((t) => t.stop()); setStream(null)
  }
  const file = (f?: File) => { if (!f) return; const r = new FileReader(); r.onload = () => onCapture(String(r.result)); r.readAsDataURL(f) }
  return <div className="space-y-2">
    <video ref={video} autoPlay playsInline muted className={stream ? 'h-48 w-48 rounded border bg-black object-cover' : 'hidden'} />
    <div className="flex flex-wrap gap-2">
      {!stream ? <Button type="button" variant="secondary" size="sm" onClick={start}>Use webcam</Button> : <Button type="button" size="sm" onClick={snap}>Take photo</Button>}
      <label className="cursor-pointer rounded-md border border-slate-300 px-2.5 py-1 text-sm hover:bg-slate-50">Upload photo<input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(e) => file(e.target.files?.[0])} /></label>
    </div>
    {err && <p className="text-xs text-amber-700">{err}</p>}
  </div>
}
