const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const db = require('../db/database');

const MULTI_USER = process.env.MULTI_USER === 'true';
const JWT_SECRET = process.env.JWT_SECRET || 'jour-note-default-jwt-secret';
const TOKEN_EXPIRY = '7d';

function hashPassword(plain) {
  return bcrypt.hashSync(plain, 10);
}

function verifyPassword(plain, hash) {
  return bcrypt.compareSync(plain, hash);
}

function createToken(userId, username) {
  return jwt.sign({ userId, username }, JWT_SECRET, { expiresIn: TOKEN_EXPIRY });
}

function verifyToken(token) {
  return jwt.verify(token, JWT_SECRET);
}

function authMiddleware(req, res, next) {
  if (!MULTI_USER) {
    req.userId = db.getDefaultUserId();
    req.username = 'admin';
    return next();
  }

  const token = req.cookies && req.cookies.token;
  if (!token) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  try {
    const decoded = verifyToken(token);
    req.userId = decoded.userId;
    req.username = decoded.username;
    next();
  } catch (_) {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
}

module.exports = {
  MULTI_USER,
  hashPassword,
  verifyPassword,
  createToken,
  verifyToken,
  authMiddleware,
};
