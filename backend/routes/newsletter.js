const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const validator = require('validator');
const { authenticateToken, requireRole } = require('../middleware/auth');
const pool = require('../db/pool');
const { getTransporter, esc } = require('../utils/email');

// Stateless unsubscribe token: HMAC of the email, so a link can unsubscribe
// exactly one address and can't be forged for someone else's.
function unsubscribeToken(email) {
  return crypto.createHmac('sha256', process.env.JWT_SECRET).update(`newsletter:${email}`).digest('hex').slice(0, 32);
}

// Subscribe (public – no auth required)
router.post('/subscribe', async (req, res) => {
  const raw = typeof req.body.email === 'string' ? req.body.email.trim() : '';
  if (!raw || !validator.isEmail(raw)) return res.status(400).json({ error: 'A valid email is required' });
  const email = raw.toLowerCase();

  try {
    // Re-subscribing after unsubscribing reactivates the row.
    await pool.query(
      `INSERT INTO newsletter_subscribers (email) VALUES ($1)
       ON CONFLICT (email) DO UPDATE SET is_active = true`,
      [email]
    );
    res.json({ message: 'Subscribed successfully!' });
  } catch (err) {
    console.error('Newsletter subscribe error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// Unsubscribe link included in every newsletter (public).
router.get('/unsubscribe', async (req, res) => {
  const email = typeof req.query.email === 'string' ? req.query.email.toLowerCase() : '';
  const token = typeof req.query.token === 'string' ? req.query.token : '';
  const expected = email ? unsubscribeToken(email) : '';
  if (!email || token.length !== expected.length
      || !crypto.timingSafeEqual(Buffer.from(token), Buffer.from(expected))) {
    return res.status(400).send('This unsubscribe link is invalid.');
  }
  try {
    await pool.query('UPDATE newsletter_subscribers SET is_active = false WHERE email = $1', [email]);
    res.send('You have been unsubscribed from the LocalLink newsletter.');
  } catch (err) {
    console.error('Newsletter unsubscribe error:', err);
    res.status(500).send('Something went wrong. Please try again later.');
  }
});

// Admin: Send newsletter (requires auth + admin role)
router.post('/send', authenticateToken, requireRole('admin'), async (req, res) => {
  const { subject, content } = req.body;
  if (!process.env.SMTP_USER || !process.env.SMTP_PASS) {
    return res.status(503).json({ error: 'Email is not configured (SMTP_USER / SMTP_PASS missing)' });
  }
  try {
    const subscribers = await pool.query('SELECT email FROM newsletter_subscribers WHERE is_active = true');
    if (subscribers.rows.length === 0) {
      return res.status(400).json({ error: 'No subscribers' });
    }

    const transporter = getTransporter();
    const baseUrl = process.env.FRONTEND_URL || `${req.protocol}://${req.get('host')}`;
    const body = content || '<h2>Check out this week\'s featured providers!</h2>';

    // One email per subscriber (instead of BCC batches) so each one carries
    // its own working unsubscribe link. Gmail caps sending at roughly
    // 500 recipients/day -- beyond that, move to a bulk email provider.
    let sent = 0;
    for (const { email } of subscribers.rows) {
      const link = `${baseUrl}/api/newsletter/unsubscribe?email=${encodeURIComponent(email)}&token=${unsubscribeToken(email)}`;
      try {
        await transporter.sendMail({
          from: `"LocalLink" <${process.env.SMTP_USER}>`,
          to: email,
          subject: subject || 'Weekly LocalLink Update',
          html: `${body}<hr><p style="font-size:12px;color:#888">You are receiving this because you subscribed to LocalLink updates. <a href="${esc(link)}">Unsubscribe</a></p>`,
          headers: { 'List-Unsubscribe': `<${link}>` },
        });
        sent++;
      } catch (mailErr) {
        console.error(`Newsletter to ${email} failed:`, mailErr.message);
      }
    }

    res.json({ message: `Newsletter sent to ${sent} of ${subscribers.rows.length} subscribers` });
  } catch (err) {
    console.error('Newsletter error:', err);
    res.status(500).json({ error: 'Failed to send newsletter' });
  }
});

// Admin: Get subscriber count
router.get('/subscribers', authenticateToken, requireRole('admin'), async (req, res) => {
  try {
    const result = await pool.query('SELECT COUNT(*) FROM newsletter_subscribers WHERE is_active = true');
    res.json({ count: parseInt(result.rows[0].count) });
  } catch (err) {
    console.error('Newsletter subscriber count error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;
