import { createAsyncThunk, createSlice, type PayloadAction } from '@reduxjs/toolkit'
import { api } from '../lib/api'

export interface Notification { notification_id: number; type: string; message: string; is_read: boolean; link: string | null; priority: string; created_at: string }

export const fetchNotifications = createAsyncThunk('notifications/fetch', async () => (await api.get('/notifications')).data as { rows: Notification[]; unread: number })
export const markAllRead = createAsyncThunk('notifications/readAll', async () => { await api.post('/notifications/read-all') })

const slice = createSlice({
  name: 'notifications',
  initialState: { rows: [] as Notification[], unread: 0 },
  reducers: {
    received(s, a: PayloadAction<Notification>) { s.rows.unshift(a.payload); s.unread += 1 },
  },
  extraReducers: (b) => {
    b.addCase(fetchNotifications.fulfilled, (_s, a) => a.payload)
    b.addCase(markAllRead.fulfilled, (s) => { s.rows.forEach((n) => { n.is_read = true }); s.unread = 0 })
  },
})
export const { received } = slice.actions
export default slice.reducer
