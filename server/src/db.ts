import { Sequelize } from 'sequelize';
import pg from 'pg';

// BIGINT ids fit comfortably in JS numbers; return them as numbers, not strings.
pg.types.setTypeParser(20, (v) => parseInt(v, 10));
import { config, isTest } from './config';

export const sequelize = new Sequelize(config.databaseUrl, {
  dialect: 'postgres',
  logging: false,
  define: { underscored: true, freezeTableName: true },
  pool: { max: isTest ? 5 : 20, min: 0, idle: 10000 },
});
