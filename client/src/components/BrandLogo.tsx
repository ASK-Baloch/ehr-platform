import { useId } from 'react'

/**
 * Brand mark: medical cross (deep medical blue → hospital navy), digital record lines on the left,
 * and a cyan heartbeat pulse running through the centre. Colours: #0284C7, #06B6D4, #1E3A8A.
 * The pulse carries a thin outline in the surface colour so it stays crisp on the cross in both themes;
 * the record lines use --color-logo-lines (navy in light mode, a lighter blue in dark mode).
 */
export function BrandMark({ size = 42, className }: { size?: number; className?: string }) {
  const gid = useId().replace(/:/g, '')
  return <svg width={size} height={size} viewBox="0 0 42 42" fill="none" xmlns="http://www.w3.org/2000/svg" className={className} aria-hidden focusable="false">
    <defs>
      <linearGradient id={`${gid}-cross`} x1="8" y1="4" x2="34" y2="38" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#0284C7" />
        <stop offset="1" stopColor="#1E3A8A" />
      </linearGradient>
    </defs>
    {/* Digital record lines, overlapping the cross's left edge */}
    <g stroke="var(--color-logo-lines, #1E3A8A)" strokeWidth="2" strokeLinecap="round">
      <path d="M3 5.5H17" opacity="0.95" />
      <path d="M3 9H14" opacity="0.75" />
      <path d="M3 12.5H11" opacity="0.55" />
    </g>
    {/* Medical cross */}
    <path fill={`url(#${gid}-cross)`}
      d="M15 6C15 4.9 15.9 4 17 4H25C26.1 4 27 4.9 27 6V15H36C37.1 15 38 15.9 38 17V25C38 26.1 37.1 27 36 27H27V36C27 37.1 26.1 38 25 38H17C15.9 38 15 37.1 15 36V27H6C4.9 27 4 26.1 4 25V17C4 15.9 4.9 15 6 15H15V6Z" />
    {/* Heartbeat pulse: outline in the surface colour, then cyan on top */}
    <path d="M1.5 21H12L14.5 21L17 15.5L20.5 28L23.5 12.5L26.5 24L28.5 21H40.5" stroke="var(--color-surface, #F8FAFC)" strokeWidth="4.25" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M1.5 21H12L14.5 21L17 15.5L20.5 28L23.5 12.5L26.5 24L28.5 21H40.5" stroke="#06B6D4" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
}

/** Mark + single-line wordmark, vertically centred. `full` for the sign-in page; `compact` for the sidebar header (smaller type, truncates if squeezed). */
export function BrandLogo({ variant = 'full', className = '' }: { variant?: 'full' | 'compact'; className?: string }) {
  const compact = variant === 'compact'
  return <div className={`flex min-w-0 items-center ${compact ? 'gap-2.5' : 'gap-3'} ${className}`}>
    <BrandMark size={compact ? 32 : 42} className="shrink-0" />
    <span className={`min-w-0 truncate leading-tight tracking-tight text-ink ${compact ? 'text-sm font-semibold' : 'text-xl font-bold'}`}>Electronic Health Records</span>
  </div>
}
