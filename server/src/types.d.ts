import 'express';
declare global {
  namespace Express {
    interface Request {
      user?: { user_id: number; role: string; permissions: Set<string>; full_name: string; email: string; patient_id?: number | null };
      sessionId?: number;
    }
  }
}
export {};
