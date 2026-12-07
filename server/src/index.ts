import http from 'http';
import { Server } from 'socket.io';
import { config } from './config';
import { createApp } from './app';
import { sequelize } from './db';
import { setIo } from './services/realtime';
import { startJobs } from './services/reminders';
import { loadSession } from './middleware/auth';
import { User, Role } from './models';
import { migrateOnStart } from './scripts/bootstrap';

async function main() {
  await sequelize.authenticate();
  if (process.env.DB_AUTO_MIGRATE !== 'false') { await migrateOnStart(); console.log('Database schema is up to date.'); }
  const app = createApp();
  const server = http.createServer(app);
  const io = new Server(server, { path: '/api/socket.io', cors: { origin: config.appUrl, credentials: true } });
  io.use(async (socket, next) => {
    try {
      const cookies = Object.fromEntries((socket.handshake.headers.cookie ?? '').split(';').map((c) => c.trim().split('=')).filter((p) => p.length >= 2).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]));
      const loaded = await loadSession({ cookies } as any);
      if (!loaded || 'expired' in loaded) return next(new Error('unauthorized'));
      const user: any = await User.findByPk(loaded.session.user_id, { include: [Role] });
      socket.join(`user:${user.user_id}`);
      socket.join(`role:${user.Role.code}`);
      if (user.department_id) socket.join(`dept:${user.department_id}`);
      next();
    } catch (e) { next(e as Error); }
  });
  if (process.env.REDIS_URL) {
    // N-016: with several API replicas, Redis relays real-time events between them.
    const { createClient } = await import('redis');
    const { createAdapter } = await import('@socket.io/redis-adapter');
    const pub = createClient({ url: process.env.REDIS_URL }); const sub = pub.duplicate();
    await Promise.all([pub.connect(), sub.connect()]);
    io.adapter(createAdapter(pub, sub));
    console.log('Socket.io using Redis adapter');
  }
  setIo(io);
  io.on('connection', (socket) => { socket.on('join-queue-display', () => socket.join('queue-display')); });
  startJobs();
  server.listen(config.port, () => console.log(`EHR API listening on :${config.port}`));
}

main().catch((e) => { console.error(e); process.exit(1); });
