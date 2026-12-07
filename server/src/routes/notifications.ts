import { Router } from 'express';
import { Notification } from '../models';
import { authenticate } from '../middleware/auth';
import { asyncHandler, HttpError } from '../utils/http';

export const notificationsRouter = Router();
notificationsRouter.use(authenticate);

notificationsRouter.get('/', asyncHandler(async (req, res) => {
  const rows = await Notification.findAll({ where: { user_id: req.user!.user_id }, order: [['created_at', 'DESC']], limit: 100 });
  const unread = await Notification.count({ where: { user_id: req.user!.user_id, is_read: false } });
  res.json({ rows, unread });
}));
notificationsRouter.post('/:id/read', asyncHandler(async (req, res) => {
  const n: any = await Notification.findOne({ where: { notification_id: req.params.id as string, user_id: req.user!.user_id } });
  if (!n) throw new HttpError(404, 'Not found');
  await n.update({ is_read: true });
  res.json(n);
}));
notificationsRouter.post('/read-all', asyncHandler(async (req, res) => {
  await Notification.update({ is_read: true }, { where: { user_id: req.user!.user_id, is_read: false } });
  res.json({ ok: true });
}));
