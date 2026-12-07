import bcrypt from 'bcrypt';
import { config } from '../config';

/** F-004: 8+ characters, at least one number and one special character (plus one letter). */
export const PASSWORD_RULES = 'At least 8 characters, including a letter, a number and a special character.';

export function passwordProblems(pw: string): string[] {
  const p: string[] = [];
  if (pw.length < 8) p.push('Must be at least 8 characters');
  if (!/[A-Za-z]/.test(pw)) p.push('Must contain a letter');
  if (!/\d/.test(pw)) p.push('Must contain a number');
  if (!/[^A-Za-z0-9]/.test(pw)) p.push('Must contain a special character');
  if (pw.length > 128) p.push('Must be at most 128 characters');
  return p;
}

export const hashPassword = (pw: string) => bcrypt.hash(pw, config.bcryptCost); // F-010, N-006
export const verifyPassword = (pw: string, hash: string) => bcrypt.compare(pw, hash);
