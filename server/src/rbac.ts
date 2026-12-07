/**
 * Role-based access control (spec 1.6 Primary Actors, F-002, UC-03).
 * Roles and permissions are stored in the database (Role, Permission, RolePermission);
 * this file is the seed definition and the single source of permission codes.
 */
export const PERMISSIONS = {
  // Administration
  'users.manage': 'Create, edit and deactivate staff accounts and roles',
  'roles.manage': 'Edit role permissions (Super Admin only)',
  'departments.manage': 'Manage departments and wards',
  'settings.manage': 'Change system configuration',
  'audit.view': 'View audit logs and suspicious access alerts',
  'compliance.manage': 'Retention policies, compliance reports, FHIR export',
  // Patients
  'patients.register': 'Register patients and edit demographics',
  'patients.view': 'Search and view patient records',
  'patients.view_clinical': 'View clinical history (notes, labs, medications)',
  'patients.export': 'Export patient data (PDF/FHIR)',
  'consent.manage': 'Record privacy consent',
  // Scheduling
  'appointments.manage': 'Book, reschedule and cancel appointments; manage queue',
  'availability.manage': 'Set doctor availability',
  // Clinical
  'vitals.record': 'Record vital signs',
  'notes.write': 'Write SOAP and clinical notes',
  'nursing.write': 'Nursing notes, care plans, medication administration',
  'prescriptions.write': 'Create and e-sign prescriptions',
  'lab.order': 'Order lab tests',
  'lab.result': 'Enter lab results',
  'images.upload': 'Upload medical images',
  'discharge.write': 'Admit, discharge and write discharge summaries',
  // Pharmacy
  'pharmacy.inventory': 'Manage medicine inventory',
  'pharmacy.dispense': 'Dispense prescriptions',
  // Billing
  'billing.manage': 'Create invoices, take payments, claims and refunds',
  'finance.view': 'View financial reports, expenses and budgets',
  'finance.manage': 'Manage expenses and budgets',
  // Reporting & communication
  'reports.view': 'View operational and clinical reports',
  'messages.send': 'Send internal messages',
  'alerts.broadcast': 'Send emergency alerts to staff (code alerts, critical notices)',
  // Patient portal
  'portal.self': 'Patient portal: own records and appointments',
} as const;

export type PermissionCode = keyof typeof PERMISSIONS;

export const ROLES: Record<string, { name: string; description: string; permissions: PermissionCode[] | 'ALL' }> = {
  super_admin: { name: 'Super Admin', description: 'System configuration, user management, full system access', permissions: 'ALL' },
  hospital_admin: {
    name: 'Hospital Admin', description: 'Department setup, staff management, operational oversight',
    permissions: ['users.manage', 'departments.manage', 'audit.view', 'compliance.manage', 'patients.view', 'patients.export', 'availability.manage',
      'appointments.manage', 'pharmacy.inventory', 'finance.view', 'finance.manage', 'reports.view', 'messages.send', 'consent.manage', 'alerts.broadcast'],
  },
  doctor: {
    name: 'Doctor', description: 'Diagnoses, prescriptions, SOAP notes, lab orders, e-signatures',
    permissions: ['patients.view', 'patients.view_clinical', 'patients.export', 'vitals.record', 'notes.write', 'prescriptions.write', 'lab.order',
      'images.upload', 'discharge.write', 'availability.manage', 'reports.view', 'messages.send', 'alerts.broadcast'],
  },
  nurse: {
    name: 'Nurse / Paramedic', description: 'Records vitals, administers medications, updates care plans',
    permissions: ['patients.view', 'patients.view_clinical', 'vitals.record', 'nursing.write', 'images.upload', 'messages.send', 'alerts.broadcast'],
  },
  receptionist: {
    name: 'Receptionist', description: 'Patient registration, appointment scheduling, billing',
    permissions: ['patients.register', 'patients.view', 'appointments.manage', 'billing.manage', 'consent.manage', 'messages.send'],
  },
  pharmacist: {
    name: 'Pharmacist', description: 'Medicine inventory, prescription fulfillment, drug-drug interaction checks',
    permissions: ['patients.view', 'pharmacy.inventory', 'pharmacy.dispense', 'finance.view', 'messages.send'],
  },
  lab_technician: {
    name: 'Lab Technician', description: 'Uploads and manages laboratory test results',
    permissions: ['patients.view', 'lab.result', 'images.upload', 'messages.send'],
  },
  patient: { name: 'Patient', description: 'Views personal records, books appointments, receives notifications', permissions: ['portal.self'] },
};

export type RoleCode = keyof typeof ROLES;

export function permissionsForRole(code: string): PermissionCode[] {
  const role = ROLES[code];
  if (!role) return [];
  return role.permissions === 'ALL' ? (Object.keys(PERMISSIONS) as PermissionCode[]) : role.permissions;
}
