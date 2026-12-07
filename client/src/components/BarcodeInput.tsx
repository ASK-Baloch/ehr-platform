import { useEffect, useRef, useState } from 'react'

/**
 * F-063 barcode scanning. USB/Bluetooth scanners type the code and press Enter (keyboard wedge), so a focused input is enough.
 * Where the browser has the BarcodeDetector API (Chrome, Edge, Android), a camera button scans with the webcam too.
 */
const Detector: any = typeof window !== 'undefined' ? (window as any).BarcodeDetector : undefined

export default function BarcodeInput({ onScan, placeholder = 'Scan or type a barcode, then press Enter' }: { onScan: (code: string) => void; placeholder?: string }) {
  const [code, setCode] = useState(''); const [camera, setCamera] = useState(false)
  const video = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    if (!camera) return
    let stream: MediaStream | null = null; let stop = false
    ;(async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })
        if (!video.current) return
        video.current.srcObject = stream; await video.current.play()
        const det = new Detector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'qr_code', 'data_matrix'] })
        while (!stop) {
          const found = await det.detect(video.current).catch(() => [])
          if (found[0]?.rawValue) { onScan(found[0].rawValue); setCamera(false); break }
          await new Promise((r) => setTimeout(r, 250))
        }
      } catch { setCamera(false) }
    })()
    return () => { stop = true; stream?.getTracks().forEach((t) => t.stop()) }
  }, [camera]) // eslint-disable-line react-hooks/exhaustive-deps

  return <div className="space-y-2">
    <div className="flex gap-2">
      <input aria-label="Barcode" value={code} placeholder={placeholder} onChange={(e) => setCode(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && code.trim()) { e.preventDefault(); onScan(code.trim()); setCode('') } }}
        className="block w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm" />
      {Detector && <button type="button" onClick={() => setCamera(!camera)} className="shrink-0 rounded-md border px-3 text-sm">{camera ? 'Stop camera' : '📷 Camera'}</button>}
    </div>
    {camera && <video ref={video} className="h-48 w-full rounded-md bg-black object-cover" muted playsInline />}
  </div>
}
