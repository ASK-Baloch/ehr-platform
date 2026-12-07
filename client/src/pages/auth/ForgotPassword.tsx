import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { api, errorMessage } from '../../lib/api'
import { Alert, Button, Input } from '../../components/ui'
import AuthShell from './AuthShell'

export default function ForgotPassword() {
  const { t } = useTranslation()
  const [email, setEmail] = useState('')
  const [msg, setMsg] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  async function submit(e: FormEvent) {
    e.preventDefault(); setError(null)
    try { setMsg((await api.post('/auth/forgot-password', { email })).data.message) } catch (err) { setError(errorMessage(err)) }
  }
  return <AuthShell title={t('forgotPassword')}>
    {msg ? <Alert tone="green">{msg}</Alert> : <form onSubmit={submit} className="space-y-4">
      <Alert>{error}</Alert>
      <Input label="Email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
      <Button type="submit" className="w-full">{t('sendResetLink')}</Button>
    </form>}
    <Link to="/login" className="mt-4 block text-center text-sm text-brand-600 hover:underline">{t('backToSignIn')}</Link>
  </AuthShell>
}
