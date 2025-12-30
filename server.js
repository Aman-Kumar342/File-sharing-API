require('dotenv').config();
const express = require('express');
const cookieParser = require('cookie-parser');
const { pool } = require('./db');
const { logger } = require('./logger');
const { getRedisClient } = require('./redisClient');
const authRouter = require('./routes/auth');
const userRouter = require('./routes/user');

const app = express();
const PORT = process.env.PORT || 8000;

app.use(express.json());
app.use(cookieParser());

app.use('/auth', authRouter);
app.use('/user', userRouter);

app.get('/check-redis', async (req, res) => {
  const { REDIS_HOST_NAME, REDIS_PORT, REDIS_PASSWORD } = process.env;
  if (!REDIS_HOST_NAME || !REDIS_PORT || !REDIS_PASSWORD) {
    logger.error('REDIS_HOST_NAME, REDIS_PORT, or REDIS_PASSWORD environment variable is missing.');
    return res.status(500).json({
      error: 'REDIS_HOST_NAME, REDIS_PORT, or REDIS_PASSWORD environment variable is missing.',
    });
  }

  try {
    const client = await getRedisClient();
    await client.set('test-value', 'checked passed');
    const checkedStatus = await client.get('test-value');
    logger.info('Redis connection and set/get test passed.');
    return res.json({ status: checkedStatus || null });
  } catch (err) {
    logger.error(`Redis check failed: ${err.message}`);
    return res.status(500).json({ error: `redis checked failed, ${err.message}` });
  }
});

app.post('/:name', async (req, res) => {
  const { name } = req.params;
  try {
    const result = await pool.query('INSERT INTO dummy (name) VALUES ($1) RETURNING id, name', [name]);
    return res.status(201).json(result.rows[0]);
  } catch (err) {
    logger.error(`Failed to insert dummy row: ${err.message}`);
    return res.status(500).json({ error: 'Failed to insert dummy row' });
  }
});

app.get('/', (req, res) => {
  res.json({ message: 'File Sharing Management API (Express)' });
});

app.listen(PORT, () => {
  logger.info(`Server listening on port ${PORT}`);
});
