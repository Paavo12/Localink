const jwt = require('jsonwebtoken');
const pool = require('../db/pool');

// Verifies the JWT, then confirms the account still exists and is active.
// The DB check matters: a token stays cryptographically valid for 7 days,
// so without it a deactivated (or deleted) user kept full API access until
// their token happened to expire.
// Invalid/expired tokens return 401 (not 403) so the frontend's apiFetch
// recognises them and sends the user back to the login page.
function authenticateToken(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'Access denied. No token provided.' });

  jwt.verify(token, process.env.JWT_SECRET, async (err, user) => {
    if (err || !user || user.purpose) {
      return res.status(401).json({ error: 'Invalid or expired token.' });
    }
    try {
      const result = await pool.query('SELECT role, is_active FROM users WHERE id = $1', [user.id]);
      const row = result.rows[0];
      if (!row || !row.is_active) {
        return res.status(401).json({ error: 'Account not found or deactivated.' });
      }
      // Trust the DB role over the token's role, so a role change by an
      // admin takes effect immediately.
      req.user = { ...user, role: row.role };
      next();
    } catch (dbErr) {
      console.error('Auth lookup failed:', dbErr);
      res.status(500).json({ error: 'Server error' });
    }
  });
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) return res.status(403).json({ error: 'Forbidden' });
    next();
  };
}

module.exports = { authenticateToken, requireRole };
