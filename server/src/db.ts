import { Sequelize } from 'sequelize';
import { config, isTest } from './config';

export const sequelize = new Sequelize(config.databaseUrl, {
  dialect: 'postgres',
  logging: false,
  define: { underscored: true, freezeTableName: true },
  pool: { max: isTest ? 5 : 20, min: 0, idle: 10000 },
});
