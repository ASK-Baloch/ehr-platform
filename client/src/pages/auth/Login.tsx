import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { api, errorMessage } from '../../lib/api'
import { setUser } from '../../store/auth'
import { useAppDispatch, useAppSelector } from '../../store'
import { Alert, Button, Input } from '../../components/ui'
import AuthShell from './AuthShell'

export default function Login() {
  const { t } = useTranslation()
  const dispatch = useAppDispatch()
  const navigate = useNavigate()
  const signedOutReason = useAppSelector((s) => s.auth.signedOutReason)
  const [identifier, setIdentifier] = useState(localStorage.getItem('rememberedUser') ?? '')
  const [password, setPassword] = useState('')
  const [rememberMe, setRememberMe] = useState(!!localStorage.getItem('rememberedUser'))
  const [mfaToken, setMfaToken] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => { api.get('/auth/password-rules').catch(() => {}) }, []) // obtains the CSRF cookie

  const finish = (user: any) => {
    if (rememberMe) localStorage.setItem('rememberedUser', identifier); else localStorage.removeItem('rememberedUser')
    dispatch(setUser(user))
    navigate(user.dashboard === '/portal' ? '/portal' : '/dashboard', { replace: true })
  }

  async function submit(e: FormEvent) {
    e.preventDefault(); setError(null); setBusy(true)
    try {
      if (mfaToken) {
        finish((await api.post('/auth/login/mfa', { mfaToken, code })).data.user)
      } else {
        const r = await api.post('/auth/login', { identifier, password, rememberMe })
        if (r.data.mfaRequired) { setMfaToken(r.data.mfaToken); setPassword('') } else finish(r.data.user)
      }
    } catch (err) { setError(errorMessage(err)) } finally { setBusy(false) }
  }

  return <AuthShell title={mfaToken ? 'Two-factor verification' : t('signIn')}>
    <form onSubmit={submit} className="space-y-4" noValidate>
      {signedOutReason && !error && <Alert tone="amber">{signedOutReason}</Alert>}
      <Alert>{error}</Alert>
      {!mfaToken ? <>
        <Input label={t('username')} autoComplete="username" value={identifier} onChange={(e) => setIdentifier(e.target.value)} required autoFocus />
        <Input label={t('password')} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        <div className="flex items-center justify-between text-sm">
          <label className="flex items-center gap-2"><input type="checkbox" checked={rememberMe} onChange={(e) => setRememberMe(e.target.checked)} /> {t('rememberMe')}</label>
          <Link to="/forgot-password" className="text-brand-600 hover:underline">{t('forgotPassword')}</Link>
        </div>
      </> : <>
        <p className="text-sm text-slate-600">Enter the 6-digit code from your authenticator app.</p>
        <Input label={t('verificationCode')} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} autoFocus />
      </>}
      <Button type="submit" className="w-full" disabled={busy}>{mfaToken ? t('verify') : t('signIn')}</Button>
      {mfaToken && <button type="button" className="w-full text-sm text-slate-600 hover:underline" onClick={() => { setMfaToken(null); setCode('') }}>{t('backToSignIn')}</button>}
    </form>
    <p className="mt-4 text-center text-sm">Patient? <Link to="/register" className="text-brand-600 hover:underline">Create a portal account</Link></p>
    <p className="mt-4 text-center text-xs text-slate-500">Authorized use only. All access to patient information is logged.</p>
  </AuthShell>
}
