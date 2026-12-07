/** Sidebar entries; each is shown only to roles holding one of its permissions (F-002, RBAC). Later phases add entries here. */
export interface NavItem { to: string; labelKey: string; perms?: string[]; roles?: string[] }

export const NAV: NavItem[] = [
  { to: '/dashboard', labelKey: 'dashboard' },
  { to: '/admin/users', labelKey: 'users', perms: ['users.manage'] },
  { to: '/admin/roles', labelKey: 'roles', perms: ['users.manage', 'roles.manage'] },
  { to: '/admin/departments', labelKey: 'departments', perms: ['departments.manage'] },
  { to: '/admin/audit', labelKey: 'auditLogs', perms: ['audit.view'] },
  { to: '/admin/settings', labelKey: 'settings', perms: ['settings.manage'] },
  { to: '/account', labelKey: 'account' },
]
