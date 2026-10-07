const express = require('express');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const { body, validationResult } = require('express-validator');
const validator = require('validator');
const pool = require('../db/pool');
const { authenticateToken } = require('../middleware/auth');
const { sendProviderWelcomeEmail, sendAdminNotification } = require('../utils/email');

const router = express.Router();

// Minimum password length for new accounts (was 6).
const MIN_PASSWORD_LENGTH = 8;

// normalizeEmail() options used at registration. Login normalizes the same
// way, otherwise e.g. "John.Doe@Gmail.com" (stored as "johndoe@gmail.com")
// could never log in with the address as typed.
const EMAIL_NORMALIZE_OPTS = {};

// ---------- REGISTER (client only) ----------
router.post('/register', [
  body('email').isEmail().normalizeEmail(EMAIL_NORMALIZE_OPTS),
  body('password').isString().isLength({ min: MIN_PASSWORD_LENGTH, max: 128 })
    .withMessage(`Password must be at least ${MIN_PASSWORD_LENGTH} characters`),
  body('full_name').notEmpty().trim().isLength({ max: 255 }),
  body('phone').optional({ nullable: true }).trim().isLength({ max: 50 }),
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array(), error: errors.array()[0].msg });

  const { email, password, full_name, phone } = req.body;

  try {
    const password_hash = await bcrypt.hash(password, 10);
    const result = await pool.query(
      `INSERT INTO users (email, password_hash, full_name, phone, role) 
       VALUES ($1, $2, $3, $4, 'client') RETURNING id, email, role, full_name`,
      [email, password_hash, full_name, phone]
    );
    const user = result.rows[0];
    const token = jwt.sign(
      { id: user.id, email: user.email, role: user.role },
      process.env.JWT_SECRET,
      { expiresIn: '7d' }
    );
    res.json({ token, user });
  } catch (err) {
    if (err.code === '23505') return res.status(400).json({ error: 'Email already exists' });
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ---------- REGISTER PROVIDER (with services & hours in one call) ----------
router.post('/register-provider', [
  body('email').isEmail().normalizeEmail(EMAIL_NORMALIZE_OPTS),
  body('password').isString().isLength({ min: MIN_PASSWORD_LENGTH, max: 128 })
    .withMessage(`Password must be at least ${MIN_PASSWORD_LENGTH} characters`),
  body('full_name').notEmpty().trim().isLength({ max: 255 }),
  body('business_name').notEmpty().trim().isLength({ max: 255 }),
  body('category').optional().trim(),
  body('financial_specialization').optional().trim(),
  body('description').optional().trim(),
  body('address').optional().trim(),
  body('whatsapp_number').optional().trim(),
  body('services').optional().isArray(),
  body('hours').optional().isArray(),
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array(), error: errors.array()[0].msg });

  const {
    email, password, full_name, phone,
    business_name, category, financial_specialization, description, address, whatsapp_number,
    services = [],
    hours = []
  } = req.body;

  // Only accept a recognized specialization, and only when the category
  // actually is Financial Services -- otherwise silently drop it.
  const FINANCIAL_SPECIALIZATIONS = ['Cash Loans', 'Microlenders', 'Insurance', 'Accounting', 'Financial Advice'];
  const finSpec = (category === 'Financial Services' && FINANCIAL_SPECIALIZATIONS.includes(financial_specialization))
    ? financial_specialization
    : null;

  // Services/hours arrive as arbitrary JSON -- cap them so one request
  // can't insert thousands of rows.
  if (services.length > 50 || hours.length > 7) {
    return res.status(400).json({ error: 'Too many services or hours in one registration' });
  }

  const password_hash = await bcrypt.hash(password, 10);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // 1. Insert user
    const userResult = await client.query(
      `INSERT INTO users (email, password_hash, full_name, phone, role)
       VALUES ($1, $2, $3, $4, 'provider') RETURNING id, email, role, full_name`,
      [email, password_hash, full_name, phone]
    );
    const user = userResult.rows[0];

    // 2. Insert provider profile
    await client.query(
      `INSERT INTO provider_profiles (user_id, business_name, category, financial_specialization, description, address, whatsapp_number, is_verified, subscription_tier)
       VALUES ($1, $2, $3, $4, $5, $6, $7, false, 'basic')`,
      [user.id, business_name, category || null, finSpec, description || null, address || null, whatsapp_number || null]
    );

    // 3. Insert services (if any)
    for (const svc of services) {
      if (svc && svc.name && !isNaN(parseFloat(svc.price)) && parseInt(svc.duration_minutes) > 0) {
        await client.query(
          `INSERT INTO services (provider_id, name, description, price, duration_minutes)
           VALUES ($1, $2, $3, $4, $5)`,
          [user.id, svc.name, svc.description || null, parseFloat(svc.price), parseInt(svc.duration_minutes)]
        );
      }
    }

    // 4. Insert hours (if any)
    for (const hr of hours) {
      const day = parseInt(hr && hr.day_of_week, 10);
      if (!isNaN(day) && day >= 0 && day <= 6 && hr.open_time && hr.close_time) {
        await client.query(
          `INSERT INTO business_hours (provider_id, day_of_week, open_time, close_time, is_closed)
           VALUES ($1, $2, $3, $4, $5)`,
          [user.id, day, hr.open_time, hr.close_time, false]
        );
      }
    }

    await client.query('COMMIT');

    // Generate token
    const token = jwt.sign(
      { id: user.id, email: user.email, role: user.role },
      process.env.JWT_SECRET,
      { expiresIn: '7d' }
    );

    res.json({ token, user });

    // Emails go out only after COMMIT. Previously they were sent inside the
    // open transaction: a welcome email could go out for a registration that
    // then rolled back, and the transaction stayed open for the whole SMTP
    // round-trip. Fire-and-forget; both helpers log their own errors.
    sendProviderWelcomeEmail(email, full_name, business_name).catch(() => {});
    pool.query('SELECT email FROM users WHERE role = $1 AND is_active = true LIMIT 1', ['admin'])
      .then((r) => r.rows[0] && sendAdminNotification(r.rows[0].email, full_name, business_name, email))
      .catch((e) => console.error('Admin notification failed:', e.message));
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (err.code === '23505') return res.status(400).json({ error: 'Email already exists' });
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  } finally {
    client.release();
  }
});

// ---------- LOGIN ----------
router.post('/login', [
  body('email').isString().trim().notEmpty(),
  body('password').isString().notEmpty(),
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ error: 'Email and password are required' });

  const rawEmail = req.body.email.trim();
  const { password } = req.body;
  // Accounts created via /register are stored normalized; accounts created
  // by scripts (e.g. reset-admin.js) may be stored as typed. Match either.
  const normalized = validator.normalizeEmail(rawEmail, EMAIL_NORMALIZE_OPTS) || rawEmail;
  try {
    const result = await pool.query(
      'SELECT * FROM users WHERE email = $1 OR email = $2 OR LOWER(email) = LOWER($1) ORDER BY (email = $1) DESC LIMIT 1',
      [rawEmail, normalized]
    );
    if (result.rows.length === 0) return res.status(401).json({ error: 'Invalid credentials' });

    const user = result.rows[0];
    if (!user.is_active) return res.status(401).json({ error: 'Account deactivated' });

    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) return res.status(401).json({ error: 'Invalid credentials' });

    const token = jwt.sign(
      { id: user.id, email: user.email, role: user.role },
      process.env.JWT_SECRET,
      { expiresIn: '7d' }
    );
    res.json({ token, user: { id: user.id, email: user.email, role: user.role, full_name: user.full_name } });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ---------- GET CURRENT USER (protected) ----------
router.get('/me', authenticateToken, async (req, res) => {
  try {
    const result = await pool.query('SELECT id, email, role, full_name, phone, is_active FROM users WHERE id = $1', [req.user.id]);
    if (result.rows.length === 0) return res.status(404).json({ error: 'User not found' });
    res.json(result.rows[0]);
  } catch (err) {
    console.error('Get current user error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;