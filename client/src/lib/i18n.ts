import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'

// N-015: English + Spanish (US adaptation of the spec's English + Urdu).
const resources = {
  en: { translation: {
    appName: 'EHR', signIn: 'Sign in', signOut: 'Sign out', username: 'Username or email', password: 'Password', rememberMe: 'Remember me',
    forgotPassword: 'Forgot password?', verificationCode: 'Verification code', verify: 'Verify', backToSignIn: 'Back to sign in',
    sendResetLink: 'Send reset link', newPassword: 'New password', confirmPassword: 'Confirm password', setPassword: 'Set password',
    dashboard: 'Dashboard', users: 'Users', roles: 'Roles & permissions', departments: 'Departments & wards', settings: 'Settings',
    auditLogs: 'Audit logs', account: 'My account', notifications: 'Notifications', markAllRead: 'Mark all read', noNotifications: 'No notifications',
    myHealth: 'My health', patients: 'Patients', appointments: 'Appointments', queue: 'Queue', availability: 'Availability', lab: 'Laboratory', labOrders: 'Lab work list', dispensing: 'Dispensing', inventory: 'Inventory', margins: 'Medicine margins', billing: 'Billing', finance: 'Finance', reports: 'Reports', messages: 'Messages', compliance: 'Security & compliance', sendAlert: 'Send alert',
    save: 'Save', cancel: 'Cancel', create: 'Create', edit: 'Edit', search: 'Search', status: 'Status', actions: 'Actions',
    idleWarning: 'You will be signed out in {{seconds}} seconds because of inactivity.', stayLoggedIn: 'Stay signed in',
    sessionTimedOut: 'You were signed out after 15 minutes of inactivity.', welcome: 'Welcome, {{name}}', language: 'Language',
  } },
  es: { translation: {
    appName: 'EHR', signIn: 'Iniciar sesión', signOut: 'Cerrar sesión', username: 'Usuario o correo', password: 'Contraseña', rememberMe: 'Recordarme',
    forgotPassword: '¿Olvidó su contraseña?', verificationCode: 'Código de verificación', verify: 'Verificar', backToSignIn: 'Volver a iniciar sesión',
    sendResetLink: 'Enviar enlace', newPassword: 'Nueva contraseña', confirmPassword: 'Confirmar contraseña', setPassword: 'Guardar contraseña',
    dashboard: 'Panel', users: 'Usuarios', roles: 'Roles y permisos', departments: 'Departamentos y salas', settings: 'Configuración',
    auditLogs: 'Registros de auditoría', account: 'Mi cuenta', notifications: 'Notificaciones', markAllRead: 'Marcar todo como leído', noNotifications: 'Sin notificaciones',
    myHealth: 'Mi salud', patients: 'Pacientes', appointments: 'Citas', queue: 'Fila de espera', availability: 'Disponibilidad', lab: 'Laboratorio', labOrders: 'Órdenes de laboratorio', dispensing: 'Dispensación', inventory: 'Inventario', margins: 'Márgenes de medicamentos', billing: 'Facturación', finance: 'Finanzas', reports: 'Informes', messages: 'Mensajes', compliance: 'Seguridad y cumplimiento', sendAlert: 'Enviar alerta',
    save: 'Guardar', cancel: 'Cancelar', create: 'Crear', edit: 'Editar', search: 'Buscar', status: 'Estado', actions: 'Acciones',
    idleWarning: 'Su sesión se cerrará en {{seconds}} segundos por inactividad.', stayLoggedIn: 'Seguir conectado',
    sessionTimedOut: 'Se cerró su sesión tras 15 minutos de inactividad.', welcome: 'Bienvenido(a), {{name}}', language: 'Idioma',
  } },
}

i18n.use(initReactI18next).init({ resources, lng: localStorage.getItem('lang') ?? 'en', fallbackLng: 'en', interpolation: { escapeValue: false } })
export default i18n
