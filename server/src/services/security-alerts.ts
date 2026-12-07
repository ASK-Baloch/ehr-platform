import { Op } from 'sequelize';
import { Notification, Role, User } from '../models';
import { emitToUser } from './realtime';

/** Sends an in-app security alert to every Super Admin and Hospital Admin (F-085, UC-21). */
export async function notifySecurityEvent(message: string, link = '/admin/compliance?tab=alerts') {
  const admins: any[] = await User.findAll({ where: { status: 'active' }, include: [{ model: Role, where: { code: { [Op.in]: ['super_admin', 'hospital_admin'] } } }] });
  for (const a of admins) {
    const n: any = await Notification.create({ user_id: a.user_id, type: 'security', message, priority: 'high', link });
    emitToUser(Number(a.user_id), 'notification', n.toJSON());
  }
}
