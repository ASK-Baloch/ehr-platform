import {
  Building2, CalendarClock, CalendarDays, ChartColumn, CircleUser, FlaskConical, HeartPulse, Landmark, LayoutDashboard,
  ListOrdered, MessageSquare, Package, Pill, Receipt, ScrollText, Settings, ShieldAlert, ShieldCheck, TrendingUp, UserCog, Users, type LucideIcon,
} from 'lucide-react'

/** Sidebar sections, in display order. `null` items sit above the first header (Dashboard / My health); `account` is pinned to the bottom. */
export type NavGroup = 'home' | 'clinical' | 'pharmacyBilling' | 'administration' | 'account'
export const NAV_GROUPS: { key: NavGroup; labelKey: string | null }[] = [
  { key: 'home', labelKey: null },
  { key: 'clinical', labelKey: 'navClinical' },
  { key: 'pharmacyBilling', labelKey: 'navPharmacyBilling' },
  { key: 'administration', labelKey: 'navAdministration' },
]

/** Sidebar entries; each is shown only to roles holding one of its permissions (F-002, RBAC). Later phases add entries here. */
export interface NavItem { to: string; labelKey: string; icon: LucideIcon; group: NavGroup; perms?: string[]; roles?: string[] }

export const NAV: NavItem[] = [
  { to: '/dashboard', labelKey: 'dashboard', icon: LayoutDashboard, group: 'home', roles: ['super_admin', 'hospital_admin', 'doctor', 'nurse', 'receptionist', 'pharmacist', 'lab_technician'] },
  { to: '/portal', labelKey: 'myHealth', icon: HeartPulse, group: 'home', roles: ['patient'] },
  { to: '/patients', labelKey: 'patients', icon: Users, group: 'clinical', perms: ['patients.view'] },
  { to: '/appointments', labelKey: 'appointments', icon: CalendarDays, group: 'clinical', perms: ['appointments.manage', 'patients.view_clinical'] },
  { to: '/queue', labelKey: 'queue', icon: ListOrdered, group: 'clinical', perms: ['appointments.manage', 'patients.view_clinical'] },
  { to: '/lab', labelKey: 'labOrders', icon: FlaskConical, group: 'clinical', perms: ['lab.result'] },
  { to: '/messages', labelKey: 'messages', icon: MessageSquare, group: 'clinical', perms: ['messages.send'] },
  { to: '/availability', labelKey: 'availability', icon: CalendarClock, group: 'clinical', perms: ['availability.manage'] },
  { to: '/pharmacy', labelKey: 'dispensing', icon: Pill, group: 'pharmacyBilling', perms: ['pharmacy.dispense'] },
  { to: '/pharmacy/inventory', labelKey: 'inventory', icon: Package, group: 'pharmacyBilling', perms: ['pharmacy.inventory', 'pharmacy.dispense'] },
  { to: '/pharmacy/margins', labelKey: 'margins', icon: TrendingUp, group: 'pharmacyBilling', perms: ['pharmacy.inventory', 'finance.view'] },
  { to: '/billing', labelKey: 'billing', icon: Receipt, group: 'pharmacyBilling', perms: ['billing.manage'] },
  { to: '/finance', labelKey: 'finance', icon: Landmark, group: 'pharmacyBilling', perms: ['finance.view'] },
  { to: '/reports', labelKey: 'reports', icon: ChartColumn, group: 'administration', perms: ['reports.view'] },
  { to: '/admin/users', labelKey: 'users', icon: UserCog, group: 'administration', perms: ['users.manage'] },
  { to: '/admin/roles', labelKey: 'roles', icon: ShieldCheck, group: 'administration', perms: ['users.manage', 'roles.manage'] },
  { to: '/admin/departments', labelKey: 'departments', icon: Building2, group: 'administration', perms: ['departments.manage'] },
  { to: '/admin/audit', labelKey: 'auditLogs', icon: ScrollText, group: 'administration', perms: ['audit.view'] },
  { to: '/admin/compliance', labelKey: 'compliance', icon: ShieldAlert, group: 'administration', perms: ['audit.view', 'compliance.manage'] },
  { to: '/admin/settings', labelKey: 'settings', icon: Settings, group: 'administration', perms: ['settings.manage'] },
  { to: '/account', labelKey: 'account', icon: CircleUser, group: 'account' },
]
