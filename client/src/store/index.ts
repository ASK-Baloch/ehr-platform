import { configureStore } from '@reduxjs/toolkit'
import { useDispatch, useSelector, type TypedUseSelectorHook } from 'react-redux'
import auth from './auth'
import notifications from './notifications'

export const store = configureStore({ reducer: { auth, notifications } })
export type RootState = ReturnType<typeof store.getState>
export type AppDispatch = typeof store.dispatch
export const useAppDispatch = () => useDispatch<AppDispatch>()
export const useAppSelector: TypedUseSelectorHook<RootState> = useSelector

export const useCan = () => {
  const perms = useAppSelector((s) => s.auth.user?.permissions ?? [])
  return (...codes: string[]) => codes.some((c) => perms.includes(c))
}
