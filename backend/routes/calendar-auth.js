const express = require('express');
const router = express.Router();
const { authenticateToken, requireRole } = require('../middleware/auth');
const pool = require('../db/pool');
const { getAuthUrl, getTokensFromCode, verifyState } = require('../utils/google-calendar');

// Google redirects the browser to this same server, so a missing
// FRONTEND_URL (as on Railway) must not fall back to localhost -- that sent
// providers to a dead page after connecting. An empty base makes the
// redirect relative to the site they're already on.
const frontendUrl = () => (process.env.FRONTEND_URL || '').replace(/\/+$/, '');

// Step 1: User clicks "Connect Calendar" – redirect to Google
router.get('/connect', authenticateToken, requireRole('provider'), (req, res) => {
  res.json({ authUrl: getAuthUrl(req.user.id) });
});

// Step 2: Google redirects back here after user authorizes
router.get('/callback', async (req, res) => {
  const { code, state, error } = req.query;

  if (error) {
    // User clicked "Cancel" on Google's consent screen.
    return res.redirect(`${frontendUrl()}/dashboard.html?calendar=cancelled`);
  }
  if (!code) {
    return res.status(400).send('Authorization code missing');
  }
  // state is a signed, 10-minute token created by /connect for the logged-in user.
  const userId = verifyState(state);
  if (!userId) {
    return res.status(400).send('Calendar connection link is invalid or expired. Please try connecting again from your dashboard.');
  }
  
  try {
    // Exchange code for tokens
    const tokens = await getTokensFromCode(code);
    
    // Store tokens in database
    await pool.query(
      `INSERT INTO calendar_tokens (user_id, access_token, refresh_token, token_expiry)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (user_id) DO UPDATE 
       SET access_token = $2, refresh_token = COALESCE($3, calendar_tokens.refresh_token),
           token_expiry = $4, updated_at = NOW()`,
      [userId, tokens.access_token, tokens.refresh_token || null, tokens.expiry_date ? new Date(tokens.expiry_date) : null]
    );
    
    // Redirect back to dashboard with success message
    res.redirect(`${frontendUrl()}/dashboard.html?calendar=connected`);
  } catch (error) {
    console.error('Calendar auth error:', error);
    res.status(500).send('Failed to connect calendar. Please try again.');
  }
});

// Check if user has calendar connected
router.get('/status', authenticateToken, async (req, res) => {
  const userId = req.user.id;
  try {
    const result = await pool.query(
      'SELECT user_id, calendar_id FROM calendar_tokens WHERE user_id = $1',
      [userId]
    );
    res.json({ connected: result.rows.length > 0 });
  } catch (error) {
    console.error('Calendar status error:', error);
    res.status(500).json({ error: 'Server error' });
  }
});

// Disconnect calendar
router.delete('/disconnect', authenticateToken, async (req, res) => {
  const userId = req.user.id;
  try {
    await pool.query('DELETE FROM calendar_tokens WHERE user_id = $1', [userId]);
    res.json({ message: 'Calendar disconnected' });
  } catch (error) {
    console.error('Calendar disconnect error:', error);
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;