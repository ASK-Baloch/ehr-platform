import { NextFunction, Request, Response } from 'express';
import crypto from 'crypto';
import { isTest } from '../config';
import { getSetting } from '../services/settings';
import { clientIp } from '../services/audit';
import { HttpError } from '../utils/http';

export const CSRF_COOKIE = 'ehr_csrf';

/** N-008: double-submit CSRF token. The SPA reads the cookie and echoes it in X-CSRF-Token on every state-changing request. */
export function csrf(req: Request, res: Response, next: NextFunction) {
  let token = req.cookies?.[CSRF_COOKIE];
  if (!token) {
    token = crypto.randomBytes(24).toString('base64url');
    res.cookie(CSRF_COOKIE, token, { sameSite: 'strict', secure: !isTest && process.env.COOKIE_SECURE !== 'false', httpOnly: false, path: '/' });
  }
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const header = req.get('x-csrf-token');
  if (!header || !req.cookies?.[CSRF_COOKIE] || header.length !== token.length ||
      !crypto.timingSafeEqual(Buffer.from(header), Buffer.from(token))) {
    return next(new HttpError(403, 'Invalid or missing CSRF token'));
  }
  next();
}

function ipToInt(ip: string): number | null {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((p) => isNaN(p) || p < 0 || p > 255)) return null;
  return ((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3];
}

export function ipMatches(ip: string, rule: string): boolean {
  if (!rule.includes('/')) return ip === rule;
  const [base, bitsStr] = rule.split('/');
  const bits = Number(bitsStr);
  const a = ipToInt(ip); const b = ipToInt(base);
  if (a === null || b === null || isNaN(bits)) return false;
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return (a & mask) === (b & mask);
}

/** F-081: optional IP allowlist for staff access, configured in system settings. Patient portal accounts are exempt. */
export async function staffIpAllowed(req: Request): Promise<boolean> {
  const list = await getSetting<string[]>('security.ip_allowlist');
  if (!list?.length) return true;
  const ip = clientIp(req);
  return ip === '127.0.0.1' || ip === '::1' || list.some((r) => ipMatches(ip, r));
}
