import { sequelize } from '../db';
import { isProd } from '../config';
import { seedDemoData, seedReferenceData, syncSchema } from './bootstrap';

(async () => {
  if (isProd) throw new Error('Demo data must never be loaded in production');
  await syncSchema();
  await seedReferenceData();
  const pw = process.env.DEMO_PASSWORD ?? 'Demo@2026!';
  await seedDemoData(pw);
  console.log(`Demo users created (password: ${pw}): superadmin, admin, dr.smith, dr.lee, nurse.kim, frontdesk, pharmacist, labtech`);
  await sequelize.close();
})().catch((e) => { console.error(e); process.exit(1); });
