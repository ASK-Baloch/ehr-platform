import { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { Op } from 'sequelize';
import { config } from '../config';
import { Patient, Permission, Role, Session, User } from '../models';
import { sha256 } from '../utils/crypto';
import { HttpError } from '../utils/http';
import { PermissionCode } from '../rbac';
import { staffIpAllowed } from './security';

export const SESSION_COOKIE = 'ehr_session';

/**
 * The session cookie holds a signed JWT carrying the session id and an opaque token.
 * The server keeps the token hash in the Session table, so sessions can be revoked
 * and the 15-minute idle timeout (F-005) is enforced server-side.
 */
export function signSessionJwt(sessionId: number, token: string, expiresAt: Date) {
  return jwt.sign({ sid: sessionId, tok: token }, config.jwtSecret, { expiresIn: Math.max(1, Math.floor((expiresAt.getTime() - Date.now()) / 1000)) });
}

export async function loadSession(req: Request) {
  const raw = req.cookies?.[SESSION_COOKIE];
  if (!raw) return null;
  let payload: any;
  try { payload = jwt.verify(raw, config.jwtSecret); } catch { return null; }
  const session: any = await Session.findOne({
    where: { session_id: payload.sid, token_hash: sha256(payload.tok), revoked_at: null, expires_at: { [Op.gt]: new Date() } },
  });
  if (!session) return null;
  const idleMs = config.idleTimeoutMinutes * 60_000;
  if (Date.now() - new Date(session.last_activity_at).getTime() > idleMs) {
    await session.update({ revoked_at: new Date() });
    return { expired: true as const };
  }
  return { session };
}

export async function authenticate(req: Request, _res: Response, next: NextFunction) {
  try {
    const loaded = await loadSession(req);
    if (!loaded) throw new HttpError(401, 'Not signed in');
    if ('expired' in loaded) throw new HttpError(401, 'Session timed out after inactivity');
    const { session } = loaded;
    const user: any = await User.findByPk(session.user_id, { include: [{ model: Role, include: [Permission] }] });
    if (!user || user.status !== 'active') throw new HttpError(401, 'Account is not active');
    if (user.Role.code !== 'patient' && !(await staffIpAllowed(req))) throw new HttpError(403, 'Access from this network is not allowed');
    // Touch activity at most every 30s to limit writes.
    if (Date.now() - new Date(session.last_activity_at).getTime() > 30_000) await session.update({ last_activity_at: new Date() });
    let patient_id: number | null = null;
    if (user.Role.code === 'patient') {
      const p: any = await Patient.findOne({ where: { user_id: user.user_id }, attributes: ['patient_id'] });
      patient_id = p ? Number(p.patient_id) : null;
    }
    req.user = {
      user_id: Number(user.user_id), role: user.Role.code, full_name: user.full_name, email: user.email, patient_id,
      permissions: new Set(user.Role.Permissions.map((p: any) => p.code)),
    };
    req.sessionId = Number(session.session_id);
    next();
  } catch (e) { next(e); }
}

/** Require at least one of the listed permissions. */
export const requirePermission = (...codes: PermissionCode[]) => (req: Request, _res: Response, next: NextFunction) => {
  if (!req.user) return next(new HttpError(401, 'Not signed in'));
  if (!codes.some((c) => req.user!.permissions.has(c))) return next(new HttpError(403, 'You do not have permission to do this'));
  next();
};

export const hasPermission = (req: Request, code: PermissionCode) => !!req.user?.permissions.has(code);
