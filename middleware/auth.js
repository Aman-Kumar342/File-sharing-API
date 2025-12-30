const jwt = require('jsonwebtoken');
const { pool } = require('../db');
const { logger } = require('../logger');
require('dotenv').config();

const SECRET_KEY = process.env.SECRET_KEY;
const ALGORITHM = process.env.ALGORITHM || 'HS256';

async function getCurrentUserFromCookie(req, res, next) {
  const token = req.cookies?.access_token;
  if (!token) {
    return res.status(401).json({ detail: 'Could not validate credentials' });
  }

  try {
    const payload = jwt.verify(token, SECRET_KEY, { algorithms: [ALGORITHM] });
    const username = payload?.sub;
    if (!username) {
      return res.status(401).json({ detail: 'Could not validate credentials' });
    }

    const { rows } = await pool.query('SELECT id, username, email, hashed_password FROM "user" WHERE username = $1 LIMIT 1', [username]);
    const user = rows[0];
    if (!user) {
      return res.status(401).json({ detail: 'Could not validate credentials' });
    }

    req.user = user;
    next();
  } catch (err) {
    logger.error(`Auth middleware error: ${err.message}`);
    if (err.name === 'TokenExpiredError') {
      return res.status(401).json({ detail: 'Token is Expired' });
    }
    return res.status(401).json({ detail: 'Could not validate credentials' });
  }
}

module.exports = { getCurrentUserFromCookie };
