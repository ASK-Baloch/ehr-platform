/** Sidebar entries; each is shown only to roles holding one of its permissions (F-002, RBAC). Later phases add entries here. */
export interface NavItem { to: string; labelKey: string; perms?: string[]; roles?: string[] }

export const NAV: NavItem[] = [
  { to: '/dashboard', labelKey: 'dashboard', roles: ['super_admin', 'hospital_admin', 'doctor', 'nurse', 'receptionist', 'pharmacist', 'lab_technician'] },
  { to: '/portal', labelKey: 'myHealth', roles: ['patient'] },
  { to: '/patients', labelKey: 'patients', perms: ['patients.view'] },
  { to: '/appointments', labelKey: 'appointments', perms: ['appointments.manage', 'patients.view_clinical'] },
  { to: '/queue', labelKey: 'queue', perms: ['appointments.manage', 'patients.view_clinical'] },
  { to: '/lab', labelKey: 'labOrders', perms: ['lab.result'] },
  { to: '/pharmacy', labelKey: 'dispensing', perms: ['pharmacy.dispense'] },
  { to: '/pharmacy/inventory', labelKey: 'inventory', perms: ['pharmacy.inventory', 'pharmacy.dispense'] },
  { to: '/pharmacy/margins', labelKey: 'margins', perms: ['pharmacy.inventory', 'finance.view'] },
  { to: '/billing', labelKey: 'billing', perms: ['billing.manage'] },
  { to: '/finance', labelKey: 'finance', perms: ['finance.view'] },
  { to: '/reports', labelKey: 'reports', perms: ['reports.view'] },
  { to: '/messages', labelKey: 'messages', perms: ['messages.send'] },
  { to: '/availability', labelKey: 'availability', perms: ['availability.manage'] },
  { to: '/admin/users', labelKey: 'users', perms: ['users.manage'] },
  { to: '/admin/roles', labelKey: 'roles', perms: ['users.manage', 'roles.manage'] },
  { to: '/admin/departments', labelKey: 'departments', perms: ['departments.manage'] },
  { to: '/admin/audit', labelKey: 'auditLogs', perms: ['audit.view'] },
  { to: '/admin/compliance', labelKey: 'compliance', perms: ['audit.view', 'compliance.manage'] },
  { to: '/admin/settings', labelKey: 'settings', perms: ['settings.manage'] },
  { to: '/account', labelKey: 'account' },
]
