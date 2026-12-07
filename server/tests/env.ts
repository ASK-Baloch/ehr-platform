process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgres://ehr:ehr_dev_pw@localhost:5432/ehr_test';
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret';
process.env.DATA_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
