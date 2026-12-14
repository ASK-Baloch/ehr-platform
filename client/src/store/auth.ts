import { createAsyncThunk, createSlice, type PayloadAction } from '@reduxjs/toolkit'
import { api } from '../lib/api'
import { setFacilityTimeZone } from '../lib/facilityTime'

export interface User {
  user_id: number; username: string; email: string; full_name: string; role: string; role_name: string
  department_id: number | null; mfa_enabled: boolean; preferred_language: string; permissions: string[]
  dashboard: string; mfa_setup_required: boolean; idle_timeout_minutes: number; facility_timezone?: string
}

interface AuthState { user: User | null; status: 'idle' | 'loading' | 'ready'; signedOutReason: string | null }
const initialState: AuthState = { user: null, status: 'idle', signedOutReason: null }

export const fetchMe = createAsyncThunk('auth/me', async () => {
  try { const u = (await api.get('/auth/me')).data.user as User; setFacilityTimeZone(u?.facility_timezone); return u } catch { return null }
})
export const logout = createAsyncThunk('auth/logout', async (reason: string | undefined) => {
  await api.post('/auth/logout').catch(() => {})
  return reason ?? null
})

const slice = createSlice({
  name: 'auth',
  initialState,
  reducers: {
    setUser: {
      reducer(s, a: PayloadAction<User>) { s.user = a.payload; s.status = 'ready'; s.signedOutReason = null },
      prepare(u: User) { setFacilityTimeZone(u.facility_timezone); return { payload: u } }, // the facility clock drives every "today" view
    },
    sessionEnded(s, a: PayloadAction<string>) { s.user = null; s.signedOutReason = a.payload },
  },
  extraReducers: (b) => {
    b.addCase(fetchMe.pending, (s) => { s.status = 'loading' })
    b.addCase(fetchMe.fulfilled, (s, a) => { s.user = a.payload; s.status = 'ready' })
    b.addCase(logout.fulfilled, (s, a) => { s.user = null; s.signedOutReason = a.payload })
  },
})
export const { setUser, sessionEnded } = slice.actions
export default slice.reducer
