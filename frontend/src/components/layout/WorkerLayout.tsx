import React from 'react'
import WorkerNav from './WorkerNav'
import PageBackground from './PageBackground'

interface WorkerLayoutProps {
  children: React.ReactNode
}

/**
 * Bottom padding keeps the last card clear of the floating bottom tab bar
 * (64 px bar + 12 px gap below it + 12 px breathing room + the safe-area inset).
 */
export const BOTTOM_NAV_CLEARANCE = 'pb-[calc(5.5rem+env(safe-area-inset-bottom))] xl:pb-0'

export default function WorkerLayout({ children }: WorkerLayoutProps) {
  return (
    <div className="group/worker relative isolate min-h-screen xl:flex">
      <PageBackground />
      <WorkerNav />
      {/* overflow-x-clip, not hidden: hidden makes <main> a scroll container, which clips the green
          band's 1 px tuck under the top bar and stops sticky bars inside the page from sticking */}
      <main className={`flex-1 min-w-0 overflow-x-clip ${BOTTOM_NAV_CLEARANCE}`}>
        {children}
      </main>
    </div>
  )
}
