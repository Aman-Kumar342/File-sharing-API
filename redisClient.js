const { createClient } = require('redis');
const { logger } = require('./logger');
require('dotenv').config();

const { REDIS_HOST_NAME, REDIS_PORT, REDIS_PASSWORD } = process.env;

if (!REDIS_HOST_NAME || !REDIS_PORT || !REDIS_PASSWORD) {
  logger.warn('Redis environment variables are missing; Redis-dependent features may fail.');
}

let client;

async function getRedisClient() {
  if (client) return client;
  if (!REDIS_HOST_NAME || !REDIS_PORT || !REDIS_PASSWORD) {
    throw new Error('Redis configuration missing.');
  }
  client = createClient({
    socket: { host: REDIS_HOST_NAME, port: Number(REDIS_PORT) },
    password: REDIS_PASSWORD,
  });
  client.on('error', (err) => logger.error(`Redis error: ${err.message}`));
  await client.connect();
  return client;
}

module.exports = { getRedisClient };
