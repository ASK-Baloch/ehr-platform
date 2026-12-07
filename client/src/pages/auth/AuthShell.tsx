import type { ReactNode } from 'react'

export default function AuthShell({ title, children }: { title: string; children: ReactNode }) {
  return <div className="flex min-h-full items-center justify-center bg-gradient-to-br from-brand-50 to-slate-100 p-4">
    <div className="w-full max-w-sm">
      <div className="mb-6 flex items-center justify-center gap-2">
        <span className="grid h-10 w-10 place-items-center rounded-lg bg-brand-600 text-xl font-bold text-white">+</span>
        <span className="text-xl font-semibold">Electronic Health Records</span>
      </div>
      <main className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <h1 className="mb-4 text-lg font-semibold">{title}</h1>
        {children}
      </main>
    </div>
  </div>
}
