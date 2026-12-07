import { sequelize } from '../db';
import { seedReferenceData, syncSchema } from './bootstrap';

(async () => {
  await syncSchema({ force: process.argv.includes('--force'), alter: process.argv.includes('--alter') });
  await seedReferenceData();
  console.log('Schema and reference data ready.');
  await sequelize.close();
})().catch((e) => { console.error(e); process.exit(1); });
