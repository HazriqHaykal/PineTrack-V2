import { Link, useLocation, useNavigate } from 'react-router-dom'
import { CheckSquare, Layers, LogOut, Recycle, Sprout, Truck, UserCircle } from 'lucide-react'
import { authService } from '../../services/auth'

import { tr } from '../../i18n'
import LanguageToggle from '../ui/LanguageToggle'
/** Worker tabs. `match` lists path prefixes that belong to the tab (detail pages included). */
const TABS = [
  { icon: CheckSquare, label: tr("My Tasks"),  path: '/my-tasks',         match: ['/my-tasks'] },
  { icon: Layers,      label: tr("Sulur"),     path: '/worker/sulur',     match: ['/worker/sulur', '/worker/sulur/'] },
  { icon: Sprout,      label: tr("Harvest"),   path: '/harvest-entry',    match: ['/harvest-entry', '/harvest/', '/my-records'] },
  { icon: Truck,       label: tr("Transport"), path: '/transport-update', match: ['/transport-update', '/transport/'] },
  { icon: Recycle,     label: tr("Waste"),     path: '/waste-submit',     match: ['/waste-submit'] },
]

function Brand({ dark }: { dark?: boolean }) {
  return (
    <p className="font-logo font-bold text-[1.05rem] leading-none tracking-tight">
      <span className={dark ? 'text-white' : 'text-green-900'}>{tr("PINE")}</span>
      <span className="text-[#e07d1c]">{tr("TRACK")}</span>
    </p>
  )
}

function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join('') || 'W'
}

/**
 * Below the xl breakpoint (phones and tablets, portrait and landscape): a slim
 * top bar with the profile link and a fixed bottom tab bar. From xl up: a
 * sidebar styled like the admin portal's.
 */
export default function WorkerNav() {
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const user = authService.getUser()
  const name = user?.full_name || user?.username || tr("Worker")

  const isActive = (match: string[]) => match.some((m) => (m.endsWith('/') ? pathname.startsWith(m) : pathname === m))
  const onProfile = pathname === '/profile'

  const handleLogout = () => {
    authService.logout()
    navigate('/login')
  }

  return (
    <>
      {/* ── Wide screens: sidebar, matching the admin portal ───────────────── */}
      <aside className="hidden xl:flex sticky top-0 h-screen w-60 shrink-0 flex-col bg-[#162f25]">
        <div className="flex h-16 items-center px-5 border-b border-white/[0.07]">
          <div>
            <Brand dark />
            <p className="mt-1 text-[9px] font-semibold uppercase tracking-widest text-[#8ac5a8]">{tr("Worker")}</p>
          </div>
        </div>

        <nav aria-label={tr("Main")} className="flex-1 px-2 py-4 space-y-0.5">
          {TABS.map(({ icon: Icon, label, path, match }) => {
            const active = isActive(match)
            return (
              <Link key={path} to={path} aria-current={active ? 'page' : undefined}
                className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors ${
                  active ? 'bg-[rgba(212,129,58,0.18)] text-[#f7bf70]' : 'text-[#8ac5a8] hover:bg-white/[0.06] hover:text-white'
                }`}>
                <Icon size={17} strokeWidth={1.75} className={active ? 'text-[#f29b38]' : ''} />
                {label}
              </Link>
            )
          })}
        </nav>

        <div className="px-2 pt-3 pb-3 space-y-0.5 border-t border-white/[0.07]">
          <Link to="/profile" aria-current={onProfile ? 'page' : undefined}
            className={`flex items-center gap-3 rounded-lg px-3 py-2 transition-colors ${
              onProfile ? 'bg-[rgba(212,129,58,0.18)]' : 'hover:bg-white/[0.06]'
            }`}>
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#1e4535] text-xs font-semibold text-[#8ac5a8] border border-[#8ac5a8]/20">
              {initials(name)}
            </span>
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium text-white">{name}</span>
              <span className="block text-[10px] uppercase tracking-wide text-[#8ac5a8]">{tr("Profile")}</span>
            </span>
          </Link>
          <button onClick={handleLogout}
            className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium text-[#8ac5a8] hover:bg-white/[0.06] hover:text-white transition-colors">
            <LogOut size={17} strokeWidth={1.75} /> {tr("Sign out")}
          </button>
          <div className="px-3 pt-2"><LanguageToggle dark /></div>
        </div>
      </aside>

      {/* ── Phones and tablets: top bar ────────────────────────────────────── */}
      <header className="xl:hidden sticky top-0 z-40 rounded-b-3xl bg-green-900 pt-[env(safe-area-inset-top)] group-has-[[data-green-header]]/worker:rounded-b-none group-has-[[data-green-header]]/worker:shadow-[0_2px_0_0_#14532d]">
        <div className="mx-auto flex h-14 max-w-3xl items-center justify-between px-4 sm:px-6">
          <Link to="/my-tasks" aria-label={tr("PineTrack home")} className="rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-[#f29b38]"><Brand dark /></Link>
          <div className="ml-auto mr-2"><LanguageToggle compact pill /></div>
          <Link to="/profile" aria-label={tr("Your profile")} aria-current={onProfile ? 'page' : undefined}
            className="flex items-center gap-2 rounded-full p-0.5 sm:pr-3 transition-colors hover:bg-white/10">
            <span className={`flex h-9 w-9 items-center justify-center rounded-full bg-white text-sm font-bold text-green-900 ${
              onProfile ? 'ring-2 ring-[#f29b38]' : ''
            }`}>
              {user ? initials(name).slice(0, 1) : <UserCircle size={18} />}
            </span>
            <span className="hidden sm:block max-w-[10rem] truncate text-sm font-medium text-white">{name}</span>
          </Link>
        </div>
      </header>

      {/* ── Phones and tablets: bottom tab bar ─────────────────────────────── */}
      <nav aria-label={tr("Main")} data-bottom-nav
        className="xl:hidden fixed inset-x-3 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] z-50 mx-auto max-w-xl rounded-full bg-green-900 p-1.5 shadow-[0_6px_24px_rgba(16,24,40,0.25)]">
        <ul className="grid grid-cols-5 gap-1">
          {TABS.map(({ icon: Icon, label, path, match }) => {
            const active = isActive(match)
            return (
              <li key={path}>
                <Link to={path} aria-current={active ? 'page' : undefined}
                  className={`flex min-h-[52px] flex-col items-center justify-center gap-1 rounded-full px-0.5 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#f29b38] ${
                    active ? 'bg-white text-green-900' : 'text-white/85 hover:bg-white/10 hover:text-white'
                  }`}>
                  <Icon size={18} strokeWidth={active ? 2.1 : 1.75} />
                  <span className="max-w-full truncate text-[10px] font-semibold leading-none">{label}</span>
                </Link>
              </li>
            )
          })}
        </ul>
      </nav>
    </>
  )
}
