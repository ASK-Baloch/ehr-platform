import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'

// N-015: English + Urdu (spec) and Spanish (US market). Urdu switches the layout to right-to-left.
export const RTL = new Set(['ur'])
export const LANGUAGES: [string, string][] = [['en', 'English'], ['ur', 'اردو'], ['es', 'Español']]
const resources = {
  en: { translation: {
    appName: 'EHR', signIn: 'Sign in', signOut: 'Sign out', username: 'Username or email', password: 'Password', rememberMe: 'Remember me',
    forgotPassword: 'Forgot password?', verificationCode: 'Verification code', verify: 'Verify', backToSignIn: 'Back to sign in',
    sendResetLink: 'Send reset link', newPassword: 'New password', confirmPassword: 'Confirm password', setPassword: 'Set password',
    dashboard: 'Dashboard', users: 'Users', roles: 'Roles & permissions', departments: 'Departments & wards', settings: 'Settings',
    themeDark: 'Switch to dark mode', themeLight: 'Switch to light mode', navClinical: 'Clinical', navPharmacyBilling: 'Pharmacy & billing', navAdministration: 'Administration',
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
    themeDark: 'Cambiar a modo oscuro', themeLight: 'Cambiar a modo claro', navClinical: 'Clínico', navPharmacyBilling: 'Farmacia y facturación', navAdministration: 'Administración',
    auditLogs: 'Registros de auditoría', account: 'Mi cuenta', notifications: 'Notificaciones', markAllRead: 'Marcar todo como leído', noNotifications: 'Sin notificaciones',
    myHealth: 'Mi salud', patients: 'Pacientes', appointments: 'Citas', queue: 'Fila de espera', availability: 'Disponibilidad', lab: 'Laboratorio', labOrders: 'Órdenes de laboratorio', dispensing: 'Dispensación', inventory: 'Inventario', margins: 'Márgenes de medicamentos', billing: 'Facturación', finance: 'Finanzas', reports: 'Informes', messages: 'Mensajes', compliance: 'Seguridad y cumplimiento', sendAlert: 'Enviar alerta',
    save: 'Guardar', cancel: 'Cancelar', create: 'Crear', edit: 'Editar', search: 'Buscar', status: 'Estado', actions: 'Acciones',
    idleWarning: 'Su sesión se cerrará en {{seconds}} segundos por inactividad.', stayLoggedIn: 'Seguir conectado',
    sessionTimedOut: 'Se cerró su sesión tras 15 minutos de inactividad.', welcome: 'Bienvenido(a), {{name}}', language: 'Idioma',
  } },
  ur: { translation: {
    appName: 'EHR', signIn: 'سائن ان کریں', signOut: 'سائن آؤٹ', username: 'صارف نام یا ای میل', password: 'پاس ورڈ', rememberMe: 'مجھے یاد رکھیں',
    forgotPassword: 'پاس ورڈ بھول گئے؟', verificationCode: 'تصدیقی کوڈ', verify: 'تصدیق کریں', backToSignIn: 'سائن ان پر واپس جائیں',
    sendResetLink: 'ری سیٹ لنک بھیجیں', newPassword: 'نیا پاس ورڈ', confirmPassword: 'پاس ورڈ کی تصدیق کریں', setPassword: 'پاس ورڈ محفوظ کریں',
    dashboard: 'ڈیش بورڈ', users: 'صارفین', roles: 'کردار اور اجازتیں', departments: 'شعبے اور وارڈز', settings: 'ترتیبات',
    themeDark: 'ڈارک موڈ پر جائیں', themeLight: 'لائٹ موڈ پر جائیں', navClinical: 'طبی', navPharmacyBilling: 'فارمیسی اور بلنگ', navAdministration: 'انتظامیہ',
    auditLogs: 'آڈٹ لاگز', account: 'میرا اکاؤنٹ', notifications: 'اطلاعات', markAllRead: 'سب کو پڑھا ہوا نشان زد کریں', noNotifications: 'کوئی اطلاع نہیں',
    myHealth: 'میری صحت', patients: 'مریض', appointments: 'ملاقاتیں', queue: 'قطار', availability: 'دستیابی', lab: 'لیبارٹری', labOrders: 'لیب ورک لسٹ', dispensing: 'ادویات کی فراہمی', inventory: 'اسٹاک', margins: 'ادویات کا منافع', billing: 'بلنگ', finance: 'مالیات', reports: 'رپورٹس', messages: 'پیغامات', compliance: 'سیکیورٹی اور تعمیل', sendAlert: 'الرٹ بھیجیں',
    save: 'محفوظ کریں', cancel: 'منسوخ کریں', create: 'بنائیں', edit: 'ترمیم کریں', search: 'تلاش کریں', status: 'حیثیت', actions: 'اقدامات',
    idleWarning: 'غیرفعالیت کی وجہ سے آپ {{seconds}} سیکنڈ میں سائن آؤٹ ہو جائیں گے۔', stayLoggedIn: 'سائن ان رہیں',
    sessionTimedOut: '15 منٹ کی غیرفعالیت کے بعد آپ کو سائن آؤٹ کر دیا گیا۔', welcome: 'خوش آمدید، {{name}}', language: 'زبان',
  } },
}

i18n.use(initReactI18next).init({ resources, lng: localStorage.getItem('lang') ?? 'en', fallbackLng: 'en', interpolation: { escapeValue: false } })
const applyDir = (l: string) => { document.documentElement.lang = l; document.documentElement.dir = RTL.has(l) ? 'rtl' : 'ltr' }
applyDir(i18n.language)
i18n.on('languageChanged', applyDir)
export default i18n
