import type { ReactNode } from 'react'
import { BrandLogo } from '../../components/BrandLogo'

export default function AuthShell({ title, children }: { title: string; children: ReactNode }) {
  return <div className="flex min-h-full items-center justify-center bg-gradient-to-br from-brand-50 to-slate-100 p-4">
    <div className="w-full max-w-sm">
      <BrandLogo className="mb-6 justify-center" />
      <main className="rounded-xl border border-line bg-surface p-6 shadow-card">
        <h1 className="mb-4 text-lg font-semibold">{title}</h1>
        {children}
      </main>
    </div>
  </div>
}
