import { Router, Request, Response, CookieOptions } from 'express';
import rateLimit from 'express-rate-limit';
import jwt from 'jsonwebtoken';
import { Op } from 'sequelize';
import { generateSecret, otpauthUri, verifyTotp } from '../utils/totp';
import QRCode from 'qrcode';
import { z } from 'zod';
import { config, isTest } from '../config';
import { PasswordResetToken, Permission, Role, Session, User } from '../models';
import { audit, clientIp } from '../services/audit';
import { sendEmail } from '../services/mailer';
import { getSetting } from '../services/settings';
import { authenticate, SESSION_COOKIE, signSessionJwt } from '../middleware/auth';
import { staffIpAllowed } from '../middleware/security';
import { decrypt, encrypt, randomToken, sha256 } from '../utils/crypto';
import { asyncHandler, HttpError, parse } from '../utils/http';
import { hashPassword, passwordProblems, PASSWORD_RULES, verifyPassword } from '../utils/password';
import { notifySecurityEvent } from '../services/security-alerts';

export const authRouter = Router();

const loginLimiter = rateLimit({ windowMs: 15 * 60_000, limit: isTest ? 10_000 : 50, standardHeaders: true, legacyHeaders: false });
const dummyHash = hashPassword('timing-equalizer-not-a-real-password!1');

/** F-002: each role lands on its own dashboard. */
export const DASHBOARD_BY_ROLE: Record<string, string> = {
  super_admin: '/admin', hospital_admin: '/admin', doctor: '/doctor', nurse: '/nurse', receptionist: '/reception',
  pharmacist: '/pharmacy', lab_technician: '/lab', patient: '/portal',
};

function cookieOpts(maxAgeMs?: number): CookieOptions {
  return { httpOnly: true, sameSite: 'strict', secure: !isTest && process.env.COOKIE_SECURE !== 'false', path: '/', ...(maxAgeMs ? { maxAge: maxAgeMs } : {}) };
}

export async function profile(userId: number | string) {
  const u: any = await User.findByPk(userId, { include: [{ model: Role, include: [Permission] }] });
  const requireMfa = await getSetting<boolean>('security.require_mfa_for_staff');
  return {
    user_id: Number(u.user_id), username: u.username, email: u.email, full_name: u.full_name, role: u.Role.code, role_name: u.Role.name,
    department_id: u.department_id ? Number(u.department_id) : null, mfa_enabled: u.mfa_enabled, preferred_language: u.preferred_language,
    permissions: u.Role.Permissions.map((p: any) => p.code).sort(),
    dashboard: DASHBOARD_BY_ROLE[u.Role.code] ?? '/',
    mfa_setup_required: !!requireMfa && u.Role.code !== 'patient' && !u.mfa_enabled,
    idle_timeout_minutes: config.idleTimeoutMinutes,
    facility_timezone: await getSetting<string>('facility.timezone'), // the client shows "today" and clock times in facility time
  };
}

async function startSession(req: Request, res: Response, user: any, rememberMe: boolean) {
  const token = randomToken();
  const ttlMs = rememberMe ? config.rememberMeDays * 86_400_000 : config.sessionHours * 3_600_000;
  const expiresAt = new Date(Date.now() + ttlMs);
  const session: any = await Session.create({
    user_id: user.user_id, token_hash: sha256(token), expires_at: expiresAt, remember_me: rememberMe,
    last_activity_at: new Date(), ip_address: clientIp(req), user_agent: req.get('user-agent')?.slice(0, 255),
  });
  await user.update({ failed_login_attempts: 0, locked_until: null, last_login_at: new Date() });
  // F-009: "Remember Me" keeps the session across browser restarts (persistent cookie, 7 days).
  // The 15-minute idle timeout (F-005) still applies to every session.
  res.cookie(SESSION_COOKIE, signSessionJwt(Number(session.session_id), token, expiresAt), cookieOpts(rememberMe ? ttlMs : undefined));
  await audit(req, { userId: user.user_id, action: 'LOGIN_SUCCESS', entityType: 'User', entityId: user.user_id, details: { remember_me: rememberMe } });
  return profile(user.user_id);
}

async function registerFailure(req: Request, user: any, reason: string) {
  const attempts = user.failed_login_attempts + 1;
  const lock = attempts >= config.maxFailedLogins; // F-008
  await user.update({ failed_login_attempts: attempts, locked_until: lock ? new Date(Date.now() + config.lockoutMinutes * 60_000) : user.locked_until });
  await audit(req, { userId: user.user_id, action: 'LOGIN_FAILED', entityType: 'User', entityId: user.user_id, success: false, details: { reason, attempts } });
  if (lock) {
    await audit(req, { userId: user.user_id, action: 'ACCOUNT_LOCKED', entityType: 'User', entityId: user.user_id, success: false, details: { minutes: config.lockoutMinutes } });
    await notifySecurityEvent(`Account ${user.username} was locked after ${attempts} failed sign-in attempts from ${clientIp(req)}.`);
  }
  return lock;
}

const isLocked = (user: any) => user.locked_until && new Date(user.locked_until) > new Date();

// F-001, F-007, F-008, UC-01
authRouter.post('/login', loginLimiter, asyncHandler(async (req, res) => {
  const body = parse(z.object({ identifier: z.string().trim().min(1).max(120), password: z.string().min(1).max(200), rememberMe: z.boolean().optional() }), req.body);
  const ident = body.identifier.toLowerCase();
  const user: any = await User.findOne({ where: { [Op.or]: [{ email: ident }, { username: ident }] }, include: [Role] });
  if (!user) {
    await verifyPassword(body.password, await dummyHash); // equalize timing so account existence isn't revealed
    await audit(req, { userId: null, action: 'LOGIN_FAILED', entityType: 'User', success: false, details: { reason: 'unknown_account', identifier: ident.slice(0, 120) } });
    throw new HttpError(401, 'Invalid username/email or password');
  }
  if (isLocked(user)) {
    await audit(req, { userId: user.user_id, action: 'LOGIN_BLOCKED', entityType: 'User', entityId: user.user_id, success: false, details: { reason: 'locked' } });
    throw new HttpError(423, `Account is locked after ${config.maxFailedLogins} failed attempts. Try again later or ask an administrator to unlock it.`);
  }
  if (!(await verifyPassword(body.password, user.password_hash))) {
    const locked = await registerFailure(req, user, 'bad_password');
    throw new HttpError(locked ? 423 : 401, locked ? `Account is locked after ${config.maxFailedLogins} failed attempts.` : 'Invalid username/email or password');
  }
  if (user.status !== 'active') {
    await audit(req, { userId: user.user_id, action: 'LOGIN_BLOCKED', entityType: 'User', entityId: user.user_id, success: false, details: { reason: 'inactive' } });
    throw new HttpError(401, 'Invalid username/email or password');
  }
  if (user.Role.code !== 'patient' && !(await staffIpAllowed(req))) {
    await audit(req, { userId: user.user_id, action: 'LOGIN_BLOCKED', entityType: 'User', entityId: user.user_id, success: false, details: { reason: 'ip_not_allowed' } });
    throw new HttpError(403, 'Access from this network is not allowed');
  }
  if (user.mfa_enabled) { // F-006
    const mfaToken = jwt.sign({ uid: Number(user.user_id), purpose: 'mfa', rm: !!body.rememberMe }, config.jwtSecret, { expiresIn: config.mfaTokenMinutes * 60 });
    await audit(req, { userId: user.user_id, action: 'LOGIN_PASSWORD_OK_MFA_PENDING', entityType: 'User', entityId: user.user_id });
    return res.json({ mfaRequired: true, mfaToken });
  }
  res.json({ user: await startSession(req, res, user, !!body.rememberMe) });
}));

authRouter.post('/login/mfa', loginLimiter, asyncHandler(async (req, res) => {
  const body = parse(z.object({ mfaToken: z.string(), code: z.string().regex(/^\d{6}$/) }), req.body);
  let payload: any;
  try { payload = jwt.verify(body.mfaToken, config.jwtSecret); } catch { throw new HttpError(401, 'Verification expired. Please sign in again.'); }
  if (payload.purpose !== 'mfa') throw new HttpError(401, 'Invalid verification request');
  const user: any = await User.findByPk(payload.uid);
  if (!user || user.status !== 'active' || !user.mfa_enabled || !user.mfa_secret_enc) throw new HttpError(401, 'Invalid verification request');
  if (isLocked(user)) throw new HttpError(423, 'Account is locked.');
  const ok = verifyTotp(decrypt(user.mfa_secret_enc), body.code);
  if (!ok) {
    const locked = await registerFailure(req, user, 'bad_mfa_code');
    throw new HttpError(locked ? 423 : 401, locked ? 'Account is locked.' : 'Incorrect verification code');
  }
  res.json({ user: await startSession(req, res, user, !!payload.rm) });
}));

authRouter.post('/logout', asyncHandler(async (req, res) => {
  const raw = req.cookies?.[SESSION_COOKIE];
  if (raw) {
    try {
      const p: any = jwt.verify(raw, config.jwtSecret);
      const s: any = await Session.findByPk(p.sid);
      if (s && !s.revoked_at) { await s.update({ revoked_at: new Date() }); await audit(req, { userId: s.user_id, action: 'LOGOUT', entityType: 'Session', entityId: s.session_id }); }
    } catch { /* already invalid */ }
  }
  res.clearCookie(SESSION_COOKIE, { path: '/' });
  res.json({ ok: true });
}));

authRouter.get('/me', authenticate, asyncHandler(async (req, res) => { res.json({ user: await profile(req.user!.user_id) }); }));

authRouter.get('/password-rules', (_req, res) => { res.json({ rules: PASSWORD_RULES }); });

// F-003, UC-02
authRouter.post('/forgot-password', loginLimiter, asyncHandler(async (req, res) => {
  const { email } = parse(z.object({ email: z.string().trim().toLowerCase().email() }), req.body);
  const user: any = await User.findOne({ where: { email } });
  if (user && user.status === 'active') {
    await PasswordResetToken.update({ is_used: true }, { where: { user_id: user.user_id, is_used: false } });
    const token = randomToken();
    await PasswordResetToken.create({ user_id: user.user_id, token_hash: sha256(token), expires_at: new Date(Date.now() + config.resetTokenMinutes * 60_000) });
    const link = `${config.appUrl}/reset-password?token=${encodeURIComponent(token)}`;
    await sendEmail(user.email, 'Reset your EHR password',
      `Hello ${user.full_name},\n\nUse this link within ${config.resetTokenMinutes} minutes to reset your password:\n${link}\n\nIf you did not ask for this, ignore this email.`,
      { type: 'PasswordReset', id: user.user_id }, { redactBody: true });
    await audit(req, { userId: user.user_id, action: 'PASSWORD_RESET_REQUESTED', entityType: 'User', entityId: user.user_id });
  } else {
    await audit(req, { userId: null, action: 'PASSWORD_RESET_REQUESTED', entityType: 'User', success: false, details: { reason: 'unknown_or_inactive' } });
  }
  // UC-02 alt 1: neutral response either way
  res.json({ ok: true, message: 'If that email is registered, a reset link has been sent.' });
}));

authRouter.post('/reset-password', loginLimiter, asyncHandler(async (req, res) => {
  const body = parse(z.object({ token: z.string().min(10), password: z.string() }), req.body);
  const problems = passwordProblems(body.password);
  if (problems.length) throw new HttpError(400, 'Password does not meet the rules', { password: problems });
  const row: any = await PasswordResetToken.findOne({ where: { token_hash: sha256(body.token), is_used: false, expires_at: { [Op.gt]: new Date() } } });
  if (!row) throw new HttpError(400, 'This reset link is invalid or has expired. Please request a new one.');
  const user: any = await User.findByPk(row.user_id);
  await user.update({ password_hash: await hashPassword(body.password), password_changed_at: new Date(), failed_login_attempts: 0, locked_until: null });
  await row.update({ is_used: true });
  await Session.update({ revoked_at: new Date() }, { where: { user_id: user.user_id, revoked_at: null } });
  await audit(req, { userId: user.user_id, action: 'PASSWORD_RESET_COMPLETED', entityType: 'User', entityId: user.user_id });
  res.json({ ok: true });
}));

authRouter.post('/change-password', authenticate, asyncHandler(async (req, res) => {
  const body = parse(z.object({ currentPassword: z.string(), newPassword: z.string() }), req.body);
  const user: any = await User.findByPk(req.user!.user_id);
  if (!(await verifyPassword(body.currentPassword, user.password_hash))) throw new HttpError(400, 'Current password is incorrect');
  const problems = passwordProblems(body.newPassword);
  if (problems.length) throw new HttpError(400, 'Password does not meet the rules', { newPassword: problems });
  await user.update({ password_hash: await hashPassword(body.newPassword), password_changed_at: new Date() });
  await Session.update({ revoked_at: new Date() }, { where: { user_id: user.user_id, revoked_at: null, session_id: { [Op.ne]: req.sessionId } } });
  await audit(req, { action: 'PASSWORD_CHANGED', entityType: 'User', entityId: user.user_id });
  res.json({ ok: true });
}));

// F-006: two-factor setup (TOTP authenticator apps)
authRouter.post('/mfa/setup', authenticate, asyncHandler(async (req, res) => {
  const user: any = await User.findByPk(req.user!.user_id);
  if (user.mfa_enabled) throw new HttpError(400, 'Two-factor authentication is already on');
  const secret = generateSecret();
  await user.update({ mfa_secret_enc: encrypt(secret) });
  const facility = await getSetting<string>('facility.name');
  const uri = otpauthUri(secret, user.email, `${facility} EHR`);
  res.json({ secret, otpauthUrl: uri, qrDataUrl: await QRCode.toDataURL(uri) });
}));

authRouter.post('/mfa/enable', authenticate, asyncHandler(async (req, res) => {
  const { code } = parse(z.object({ code: z.string().regex(/^\d{6}$/) }), req.body);
  const user: any = await User.findByPk(req.user!.user_id);
  if (!user.mfa_secret_enc) throw new HttpError(400, 'Start two-factor setup first');
  if (!verifyTotp(decrypt(user.mfa_secret_enc), code)) throw new HttpError(400, 'Incorrect verification code');
  await user.update({ mfa_enabled: true });
  await audit(req, { action: 'MFA_ENABLED', entityType: 'User', entityId: user.user_id });
  res.json({ user: await profile(user.user_id) });
}));

authRouter.post('/mfa/disable', authenticate, asyncHandler(async (req, res) => {
  const { password } = parse(z.object({ password: z.string() }), req.body);
  const user: any = await User.findByPk(req.user!.user_id);
  if (!(await verifyPassword(password, user.password_hash))) throw new HttpError(400, 'Password is incorrect');
  if (await getSetting<boolean>('security.require_mfa_for_staff') && req.user!.role !== 'patient') throw new HttpError(400, 'Your organization requires two-factor authentication');
  await user.update({ mfa_enabled: false, mfa_secret_enc: null });
  await audit(req, { action: 'MFA_DISABLED', entityType: 'User', entityId: user.user_id });
  res.json({ user: await profile(user.user_id) });
}));
