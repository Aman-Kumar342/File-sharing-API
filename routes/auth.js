const express = require('express');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const { pool } = require('../db');
const { logger } = require('../logger');
require('dotenv').config();

const router = express.Router();

const SECRET_KEY = process.env.SECRET_KEY;
const ALGORITHM = process.env.ALGORITHM || 'HS256';

function createAccessToken(username, userId, expiresInMinutes = 60) {
  const payload = { sub: username, user_id: userId };
  const expiresIn = `${expiresInMinutes}m`;
  try {
    if (!SECRET_KEY || !ALGORITHM) {
      logger.error('SECRET_KEY or ALGORITHM is not set in environment variables.');
      throw new Error('Token generation misconfiguration.');
    }
    return jwt.sign(payload, SECRET_KEY, { algorithm: ALGORITHM, expiresIn });
  } catch (err) {
    logger.error(`JWT encoding failed: ${err.message}`);
    throw err;
  }
}

async function validateUserData(user) {
  if (user.password !== user.confirm_password) {
    const error = new Error('password does not match');
    error.statusCode = 400;
    throw error;
  }

  const existingUsername = await pool.query('SELECT id FROM "user" WHERE username = $1 LIMIT 1', [user.username]);
  if (existingUsername.rowCount) {
    const error = new Error('username already exist');
    error.statusCode = 400;
    throw error;
  }

  const existingEmail = await pool.query('SELECT id FROM "user" WHERE email = $1 LIMIT 1', [user.email]);
  if (existingEmail.rowCount) {
    const error = new Error('email already exist');
    error.statusCode = 400;
    throw error;
  }
}

async function authenticateUser(username, password) {
  const result = await pool.query('SELECT id, username, email, hashed_password FROM "user" WHERE username = $1 LIMIT 1', [username]);
  const user = result.rows[0];
  if (!user) return false;
  const ok = await bcrypt.compare(password, user.hashed_password);
  if (!ok) return false;
  return user;
}

router.get('/', (req, res) => {
  res.json({ mess: 'inside the auth' });
});

router.post('/register', async (req, res) => {
  const { username, email, password, confirm_password } = req.body;
  const user = { username, email, password, confirm_password };
  try {
    await validateUserData(user);
    const hashedPassword = await bcrypt.hash(password, 10);
    const insert = await pool.query(
      'INSERT INTO "user" (username, email, hashed_password) VALUES ($1, $2, $3) RETURNING id, email, username',
      [username, email, hashedPassword]
    );
    const userModel = insert.rows[0];
    return res.status(201).json(userModel);
  } catch (err) {
    logger.error(`Registration error for user ${username}: ${err.message}`);
    if (err.statusCode) {
      return res.status(err.statusCode).json({ detail: err.message });
    }
    return res.status(500).json({ detail: `Some internal issue occur in registration ${err.message}` });
  }
});

router.post('/login', async (req, res) => {
  const { username, password } = req.body;
  try {
    const authUser = await authenticateUser(username, password);
    if (!authUser) {
      logger.warn(`Login failed for username ${username}: incorrect credentials.`);
      return res.status(401).json({ detail: 'incorrect username or password' });
    }
    const accessToken = createAccessToken(authUser.username, authUser.id, 60);
    res.cookie('access_token', accessToken, {
      httpOnly: true,
      secure: true,
      sameSite: 'strict',
      path: '/',
    });
    logger.info(`User ${username} logged in successfully.`);
    return res.status(200).json('login successfull');
  } catch (err) {
    logger.error(`Could not generate token for user ${username}: ${err.message}`);
    return res.status(500).json({ detail: 'could not generate token' });
  }
});

router.post('/logout', (req, res) => {
  try {
    const msg = { message: 'Logout successful. We hope to see you again soon!' };
    res.clearCookie('access_token');
    logger.info('User logged out successfully.');
    return res.json(msg);
  } catch (err) {
    logger.error(`Error during logout: ${err.message}`);
    return res.status(500).json({ detail: 'Could not logout user.' });
  }
});

module.exports = router;
