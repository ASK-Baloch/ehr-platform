import { useEffect, useState, type FormEvent } from 'react'
import { api, errorMessage } from '../../lib/api'
import { setUser } from '../../store/auth'
import { useAppDispatch, useAppSelector } from '../../store'
import { Alert, Badge, Button, Card, Input, PageHeader } from '../../components/ui'

export default function Account() {
  const user = useAppSelector((s) => s.auth.user)!
  const dispatch = useAppDispatch()
  const [rules, setRules] = useState('')
  const [cur, setCur] = useState(''); const [next, setNext] = useState('')
  const [pwMsg, setPwMsg] = useState<{ tone: 'red' | 'green'; text: string } | null>(null)
  const [setup, setSetup] = useState<{ qrDataUrl: string; secret: string } | null>(null)
  const [code, setCode] = useState(''); const [disablePw, setDisablePw] = useState('')
  const [mfaMsg, setMfaMsg] = useState<{ tone: 'red' | 'green'; text: string } | null>(null)
  useEffect(() => { api.get('/auth/password-rules').then((r) => setRules(r.data.rules)) }, [])

  async function changePw(e: FormEvent) {
    e.preventDefault()
    try { await api.post('/auth/change-password', { currentPassword: cur, newPassword: next }); setCur(''); setNext(''); setPwMsg({ tone: 'green', text: 'Password changed. Other sessions were signed out.' }) }
    catch (err) { setPwMsg({ tone: 'red', text: errorMessage(err) }) }
  }
  async function enable(e: FormEvent) {
    e.preventDefault()
    try { const r = await api.post('/auth/mfa/enable', { code }); dispatch(setUser(r.data.user)); setSetup(null); setCode(''); setMfaMsg({ tone: 'green', text: 'Two-factor authentication is on.' }) }
    catch (err) { setMfaMsg({ tone: 'red', text: errorMessage(err) }) }
  }
  async function disable(e: FormEvent) {
    e.preventDefault()
    try { const r = await api.post('/auth/mfa/disable', { password: disablePw }); dispatch(setUser(r.data.user)); setDisablePw(''); setMfaMsg({ tone: 'green', text: 'Two-factor authentication is off.' }) }
    catch (err) { setMfaMsg({ tone: 'red', text: errorMessage(err) }) }
  }

  return <div className="max-w-3xl space-y-6">
    <PageHeader title="My account" subtitle={`${user.full_name} · ${user.role_name} · ${user.email}`} />
    <Card title="Change password">
      <form onSubmit={changePw} className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2"><Alert tone={pwMsg?.tone}>{pwMsg?.text}</Alert></div>
        <Input label="Current password" type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} />
        <Input label="New password" type="password" autoComplete="new-password" hint={rules} value={next} onChange={(e) => setNext(e.target.value)} />
        <div><Button type="submit">Change password</Button></div>
      </form>
    </Card>
    <Card title={<span className="flex items-center gap-2">Two-factor authentication {user.mfa_enabled ? <Badge tone="green">On</Badge> : <Badge>Off</Badge>}</span>}>
      <div className="space-y-4">
        <Alert tone={mfaMsg?.tone}>{mfaMsg?.text}</Alert>
        {!user.mfa_enabled && !setup && <><p className="text-sm text-slate-600">Use an authenticator app (Google Authenticator, Microsoft Authenticator, Authy) to add a second step at sign-in.</p>
          <Button onClick={async () => { try { setSetup((await api.post('/auth/mfa/setup')).data) } catch (err) { setMfaMsg({ tone: 'red', text: errorMessage(err) }) } }}>Set up two-factor</Button></>}
        {setup && <form onSubmit={enable} className="flex flex-wrap items-start gap-6">
          <img src={setup.qrDataUrl} alt="QR code for your authenticator app" className="h-44 w-44 rounded border" />
          <div className="space-y-3">
            <p className="text-sm text-slate-600">Scan the code, or enter this key manually:</p>
            <code className="block break-all rounded bg-slate-100 px-2 py-1 text-sm">{setup.secret}</code>
            <Input label="6-digit code" inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
            <Button type="submit">Turn on</Button>
          </div>
        </form>}
        {user.mfa_enabled && <form onSubmit={disable} className="flex items-end gap-3">
          <div className="w-64"><Input label="Password to turn off" type="password" value={disablePw} onChange={(e) => setDisablePw(e.target.value)} /></div>
          <Button variant="secondary" type="submit">Turn off</Button>
        </form>}
      </div>
    </Card>
  </div>
}
