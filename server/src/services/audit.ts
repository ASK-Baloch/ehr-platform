import { Request } from 'express';
import { AuditLog } from '../models';

export interface AuditEntry {
  action: string;
  entityType: string;
  entityId?: string | number | null;
  patientId?: number | string | null;
  success?: boolean;
  details?: Record<string, unknown>;
  userId?: number | string | null;
}

export function clientIp(req: Request): string {
  return (req.ip ?? req.socket.remoteAddress ?? '').replace(/^::ffff:/, '');
}

/** F-077: write one audit row. Never throws, so auditing can't break a request — but failures are reported. */
export async function audit(req: Request | null, e: AuditEntry) {
  try {
    await AuditLog.create({
      user_id: e.userId !== undefined ? e.userId : req?.user?.user_id ?? null,
      action: e.action,
      entity_type: e.entityType,
      entity_id: e.entityId != null ? String(e.entityId) : null,
      patient_id: e.patientId ?? null,
      ip_address: req ? clientIp(req) : null,
      user_agent: req?.get('user-agent')?.slice(0, 255) ?? null,
      success: e.success ?? true,
      details: e.details ?? null,
    });
  } catch (err) {
    console.error('AUDIT WRITE FAILED', err);
  }
}
