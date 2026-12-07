import { useEffect, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { api, errorMessage } from '../../lib/api'
import { Alert, Button, Input } from '../../components/ui'
import AuthShell from './AuthShell'

export default function ResetPassword() {
  const { t } = useTranslation()
  const [params] = useSearchParams()
  const [pw, setPw] = useState(''); const [pw2, setPw2] = useState('')
  const [rules, setRules] = useState('')
  const [done, setDone] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => { api.get('/auth/password-rules').then((r) => setRules(r.data.rules)) }, [])
  async function submit(e: FormEvent) {
    e.preventDefault(); setError(null)
    if (pw !== pw2) return setError('Passwords do not match')
    try { await api.post('/auth/reset-password', { token: params.get('token'), password: pw }); setDone(true) } catch (err) { setError(errorMessage(err)) }
  }
  return <AuthShell title={t('newPassword')}>
    {done ? <Alert tone="green">Your password was changed. You can sign in now.</Alert> : <form onSubmit={submit} className="space-y-4">
      <Alert>{error}</Alert>
      <Input label={t('newPassword')} type="password" autoComplete="new-password" hint={rules} value={pw} onChange={(e) => setPw(e.target.value)} required />
      <Input label={t('confirmPassword')} type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} required />
      <Button type="submit" className="w-full">{t('setPassword')}</Button>
    </form>}
    <Link to="/login" className="mt-4 block text-center text-sm text-brand-600 hover:underline">{t('backToSignIn')}</Link>
  </AuthShell>
}
