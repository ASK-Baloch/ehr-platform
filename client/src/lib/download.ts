import { api } from './api'

export async function openBlob(url: string, filename?: string) {
  const r = await api.get(url, { responseType: 'blob' })
  const href = URL.createObjectURL(r.data)
  if (filename) { const a = document.createElement('a'); a.href = href; a.download = filename; a.click() } else window.open(href, '_blank')
  setTimeout(() => URL.revokeObjectURL(href), 60_000)
}
