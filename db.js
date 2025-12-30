const { Pool } = require('pg');
const { logger } = require('./logger');
require('dotenv').config();

const requiredVars = [
  'POSTGRES_USER',
  'POSTGRES_PASSWORD',
  'POSTGRES_PORT',
  'POSTGRES_DB',
  'POSTGRES_SERVICE',
];

const missing = requiredVars.filter((key) => !process.env[key]);
if (missing.length) {
  logger.error(`Missing required environment variables: ${missing.join(', ')}`);
  throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
}

const pool = new Pool({
  user: process.env.POSTGRES_USER,
  host: process.env.POSTGRES_SERVICE,
  database: process.env.POSTGRES_DB,
  password: process.env.POSTGRES_PASSWORD,
  port: Number(process.env.POSTGRES_PORT),
});

pool.on('error', (err) => {
  logger.error(`Unexpected PG client error: ${err.message}`);
});

module.exports = { pool };
