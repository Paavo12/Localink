const express = require('express');
const { authenticateToken } = require('../middleware/auth');
const pool = require('../db/pool');
const router = express.Router();

// NOTE: POST /upgrade and POST /boost were removed. Both were "demo"
// endpoints that granted any logged-in provider a paid tier / 30-day boost
// for free, bypassing the invoice + admin-approval flow entirely. Nothing in
// the frontend called them. Tier changes now only happen through
// /api/payments (invoice) -> /api/admin/invoices/:id/approve, or an admin
// editing the provider directly.

// Get current subscription info
router.get('/me', authenticateToken, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT subscription_tier, subscription_end FROM provider_profiles WHERE user_id = $1`,
      [req.user.id]
    );
    res.json(result.rows[0] || { subscription_tier: 'basic', subscription_end: null });
  } catch (err) {
    console.error('Get subscription error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});
module.exports = router;