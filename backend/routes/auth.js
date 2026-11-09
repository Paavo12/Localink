const express = require('express');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { body, validationResult } = require('express-validator');
const validator = require('validator');
const pool = require('../db/pool');
const { authenticateToken } = require('../middleware/auth');
const { sendProviderWelcomeEmail, sendAdminNotification, sendPasswordResetEmail, sendVerificationEmail, baseUrlFrom } = require('../utils/email');

const router = express.Router();

// Minimum password length for new accounts (was 6).
const MIN_PASSWORD_LENGTH = 8;

// Issues a fresh email-verification token (replacing any earlier one) and
// emails the link. Same scheme as password reset: the raw token only ever
// exists in the email, the database holds its SHA-256 hash.
async function issueEmailVerification(userId, email, fullName, req) {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
  const expires = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 hours
  await pool.query(
    'UPDATE users SET email_verify_token_hash = $1, email_verify_expires = $2 WHERE id = $3',
    [tokenHash, expires, userId]
  );
  const verifyUrl = `${baseUrlFrom(req).replace(/\/+$/, '')}/verify-email.html?token=${rawToken}`;
  sendVerificationEmail(email, fullName, verifyUrl).catch(err => console.error('Verification email error:', err));
}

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
    issueEmailVerification(user.id, user.email, user.full_name, req)
      .catch(e => console.error('Issue verification failed:', e.message));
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
    sendProviderWelcomeEmail(email, full_name, business_name, baseUrlFrom(req)).catch(() => {});
    issueEmailVerification(user.id, user.email, full_name, req)
      .catch(e => console.error('Issue verification failed:', e.message));
    pool.query('SELECT email FROM users WHERE role = $1 AND is_active = true LIMIT 1', ['admin'])
      .then((r) => r.rows[0] && sendAdminNotification(r.rows[0].email, full_name, business_name, email, baseUrlFrom(req)))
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

// ---------- FORGOT PASSWORD ----------
// There's no separate "username" in this app -- login is by email, so
// email recovery isn't something we can offer (if you don't remember the
// address you signed up with, there's no second identifier to look it up
// by). This covers the actual recoverable case: a forgotten password.
//
// Always returns the same generic message whether or not the email is
// registered, so this endpoint can't be used to check who has an account
// (account enumeration).
router.post('/forgot-password', [
  body('email').isEmail(),
], async (req, res) => {
  const errors = validationResult(req);
  const genericResponse = { message: 'If that email is registered, a password reset link has been sent.' };
  if (!errors.isEmpty()) return res.json(genericResponse);

  const rawEmail = req.body.email.trim();
  const normalized = validator.normalizeEmail(rawEmail, EMAIL_NORMALIZE_OPTS) || rawEmail;

  try {
    const result = await pool.query(
      'SELECT id, email, full_name FROM users WHERE email = $1 OR LOWER(email) = LOWER($1) OR email = $2 LIMIT 1',
      [rawEmail, normalized]
    );
    const user = result.rows[0];
    if (user) {
      // Raw token goes in the email link; only its hash is stored, same as
      // a password -- so a database leak alone can't be replayed to reset
      // anyone's account.
      const rawToken = crypto.randomBytes(32).toString('hex');
      const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
      const expires = new Date(Date.now() + 60 * 60 * 1000); // 1 hour

      await pool.query(
        'UPDATE users SET password_reset_token_hash = $1, password_reset_expires = $2 WHERE id = $3',
        [tokenHash, expires, user.id]
      );

      // FRONTEND_URL isn't set on Railway, so falling back to an empty
      // string produced a broken link with no domain at all
      // (reset-password.html?token=... with nothing in front of it).
      // Fall back to the actual request's own host instead, same as the
      // newsletter unsubscribe link already does.
      const baseUrl = process.env.FRONTEND_URL || `${req.protocol}://${req.get('host')}`;
      const resetUrl = `${baseUrl}/reset-password.html?token=${rawToken}`;
      sendPasswordResetEmail(user.email, user.full_name, resetUrl).catch(err => console.error('Password reset email error:', err));
    }
    res.json(genericResponse);
  } catch (err) {
    console.error('Forgot password error:', err);
    // Still return the generic message -- don't leak server errors to a
    // potential account-enumeration probe.
    res.json(genericResponse);
  }
});

// ---------- RESET PASSWORD ----------
router.post('/reset-password', [
  body('token').isString().notEmpty(),
  body('password').isString().isLength({ min: MIN_PASSWORD_LENGTH, max: 128 })
    .withMessage(`Password must be at least ${MIN_PASSWORD_LENGTH} characters`),
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array(), error: errors.array()[0].msg });

  const { token, password } = req.body;
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');

  try {
    const result = await pool.query(
      'SELECT id FROM users WHERE password_reset_token_hash = $1 AND password_reset_expires > NOW()',
      [tokenHash]
    );
    if (result.rows.length === 0) {
      return res.status(400).json({ error: 'This reset link is invalid or has expired. Please request a new one.' });
    }

    const password_hash = await bcrypt.hash(password, 10);
    await pool.query(
      'UPDATE users SET password_hash = $1, password_reset_token_hash = NULL, password_reset_expires = NULL WHERE id = $2',
      [password_hash, result.rows[0].id]
    );
    res.json({ message: 'Password updated. You can now log in with your new password.' });
  } catch (err) {
    console.error('Reset password error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ---------- VERIFY EMAIL ----------
// Public: the token from the emailed link is the proof of ownership, so the
// person doesn't need to be logged in on the device they open it on.
router.post('/verify-email', [
  body('token').isString().notEmpty(),
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ error: 'Missing verification token' });

  const tokenHash = crypto.createHash('sha256').update(req.body.token).digest('hex');
  try {
    const result = await pool.query(
      `UPDATE users SET email_verified = true, email_verify_token_hash = NULL, email_verify_expires = NULL
       WHERE email_verify_token_hash = $1 AND email_verify_expires > NOW()
       RETURNING id`,
      [tokenHash]
    );
    if (result.rows.length === 0) {
      return res.status(400).json({ error: 'This verification link is invalid or has expired. Log in and request a new one.' });
    }
    res.json({ message: 'Email confirmed.' });
  } catch (err) {
    console.error('Verify email error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ---------- RESEND VERIFICATION EMAIL (protected) ----------
router.post('/resend-verification', authenticateToken, async (req, res) => {
  try {
    const result = await pool.query('SELECT id, email, full_name, email_verified FROM users WHERE id = $1', [req.user.id]);
    const user = result.rows[0];
    if (!user) return res.status(404).json({ error: 'User not found' });
    if (user.email_verified) return res.json({ message: 'Your email is already confirmed.', alreadyVerified: true });
    await issueEmailVerification(user.id, user.email, user.full_name, req);
    res.json({ message: `Verification email sent to ${user.email}.` });
  } catch (err) {
    console.error('Resend verification error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ---------- GET CURRENT USER (protected) ----------
router.get('/me', authenticateToken, async (req, res) => {
  try {
    const result = await pool.query('SELECT id, email, role, full_name, phone, is_active, email_verified FROM users WHERE id = $1', [req.user.id]);
    if (result.rows.length === 0) return res.status(404).json({ error: 'User not found' });
    res.json(result.rows[0]);
  } catch (err) {
    console.error('Get current user error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;