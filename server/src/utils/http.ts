import { NextFunction, Request, Response } from 'express';
import { ZodError, ZodSchema } from 'zod';

export class HttpError extends Error {
  constructor(public status: number, message: string, public details?: unknown) { super(message); }
}

export const asyncHandler =
  (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>) =>
  (req: Request, res: Response, next: NextFunction) => { fn(req, res, next).catch(next); };

export function parse<T>(schema: ZodSchema<T>, data: unknown): T {
  const r = schema.safeParse(data);
  if (!r.success) throw new HttpError(400, 'Validation failed', r.error.flatten());
  return r.data;
}

export function errorHandler(err: any, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, details: err.details });
  if (err instanceof ZodError) return res.status(400).json({ error: 'Validation failed', details: err.flatten() });
  if (err?.name === 'SequelizeUniqueConstraintError') return res.status(409).json({ error: 'A record with these details already exists', details: err.errors?.map((e: any) => e.path) });
  if (err?.name === 'SequelizeForeignKeyConstraintError') return res.status(400).json({ error: 'Referenced record does not exist' });
  console.error(err);
  // Never leak internals (or PHI) in error responses.
  return res.status(500).json({ error: 'Internal server error' });
}

export function pageParams(q: any) {
  const page = Math.max(1, Number(q.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(q.pageSize) || 25));
  return { page, pageSize, offset: (page - 1) * pageSize, limit: pageSize };
}
