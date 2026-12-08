import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Provider } from 'react-redux'
import './index.css'
import './lib/i18n'
import App from './App'
import { ThemeProvider } from './lib/theme'
import { store } from './store'

createRoot(document.getElementById('root')!).render(
  <StrictMode><ThemeProvider><Provider store={store}><App /></Provider></ThemeProvider></StrictMode>,
)
