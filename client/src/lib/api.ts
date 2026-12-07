import axios, { AxiosError } from 'axios'

function readCookie(name: string) {
  return document.cookie.split('; ').find((c) => c.startsWith(name + '='))?.split('=')[1]
}

export const api = axios.create({ baseURL: '/api', withCredentials: true })

// N-008: echo the CSRF cookie on every state-changing request.
api.interceptors.request.use((cfg) => {
  const token = readCookie('ehr_csrf')
  if (token && cfg.method && !['get', 'head'].includes(cfg.method)) cfg.headers.set('X-CSRF-Token', decodeURIComponent(token))
  return cfg
})

let onUnauthorized: (reason: string) => void = () => {}
export function setUnauthorizedHandler(fn: (reason: string) => void) { onUnauthorized = fn }

api.interceptors.response.use(undefined, async (err: AxiosError<any>) => {
  // First request may lack the CSRF cookie; fetch it once and retry.
  if (err.response?.status === 403 && err.response.data?.error?.includes('CSRF') && !(err.config as any)._retried) {
    await api.get('/auth/password-rules')
    return api.request({ ...err.config!, _retried: true } as any)
  }
  if (err.response?.status === 401 && !err.config?.url?.startsWith('/auth/login') && !err.config?.url?.startsWith('/auth/me')) {
    onUnauthorized(err.response.data?.error ?? 'Not signed in')
  }
  return Promise.reject(err)
})

export function errorMessage(e: unknown): string {
  const ax = e as AxiosError<any>
  const d = ax?.response?.data
  if (d?.details?.fieldErrors) {
    const first = Object.entries(d.details.fieldErrors as Record<string, string[]>).find(([, v]) => v?.length)
    if (first) return `${first[0]}: ${first[1][0]}`
  }
  if (d?.details && typeof d.details === 'object') {
    const v = Object.values(d.details as Record<string, unknown>)[0]
    if (Array.isArray(v) && v.length) return `${d.error}: ${v.join(', ')}`
  }
  return d?.error ?? (ax?.message || 'Something went wrong')
}
