const express = require('express');
const { authenticateToken } = require('../middleware/auth');
const pool = require('../db/pool');
const { isUUID } = require('../utils/validate');
const router = express.Router();

router.param('id', (req, res, next, id) => (isUUID(id) ? next() : res.status(400).json({ error: 'Invalid id' })));

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// Shared ownership check for the blocked-dates endpoints.
async function ownsService(serviceId, userId) {
  const check = await pool.query('SELECT provider_id FROM services WHERE id = $1', [serviceId]);
  return check.rows.length > 0 && check.rows[0].provider_id === userId;
}

// Get real per-date availability for a service (car/room/etc): combines
// manually blocked dates with dates already covered by an actual booking.
// Public -- clients need this before they even log in, to see which dates
// are open when picking a booking date.
router.get('/:id/availability', async (req, res) => {
  const { id } = req.params;
  try {
    const manualBlocks = await pool.query(
      `SELECT date FROM blocked_dates WHERE service_id = $1`,
      [id]
    );

    // Expand every active (not cancelled) appointment's start/end range
    // into individual calendar dates, since a single booking (e.g. a
    // 3-day car rental) blocks every day in that range, not just the start.
    // Only bookings that haven't ended yet matter for picking a future date
    // (previously every booking ever made was loaded and expanded).
    const bookedRanges = await pool.query(
      `SELECT start_time, end_time FROM appointments
       WHERE service_id = $1 AND status != 'cancelled' AND end_time >= NOW() - INTERVAL '1 day'`,
      [id]
    );
    const bookedDates = new Set();
    for (const row of bookedRanges.rows) {
      const cur = new Date(row.start_time);
      // end_time is exclusive: a 2-day rental from the 5th at 12:00 ends on
      // the 7th at 12:00, and the 7th is free for the next guest. The old
      // `cur <= end` loop also marked the checkout day as booked.
      const end = new Date(new Date(row.end_time).getTime() - 1);
      let guard = 0;
      while (cur <= end && guard++ < 400) {
        bookedDates.add(cur.toISOString().slice(0, 10));
        cur.setUTCDate(cur.getUTCDate() + 1);
      }
      bookedDates.add(end.toISOString().slice(0, 10));
    }
    manualBlocks.rows.forEach(r => bookedDates.add(new Date(r.date).toISOString().slice(0, 10)));

    res.json({ blockedDates: Array.from(bookedDates).sort() });
  } catch (err) {
    console.error('Get availability error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// Provider: list manually-blocked dates for one of their own services
router.get('/:id/blocked-dates', authenticateToken, async (req, res) => {
  const { id } = req.params;
  try {
    if (!(await ownsService(id, req.user.id))) {
      return res.status(403).json({ error: 'Not authorized' });
    }
    const result = await pool.query('SELECT date FROM blocked_dates WHERE service_id = $1 ORDER BY date', [id]);
    res.json(result.rows.map(r => new Date(r.date).toISOString().slice(0, 10)));
  } catch (err) {
    console.error('Blocked dates error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// Provider: block a specific date on one of their own services
router.post('/:id/blocked-dates', authenticateToken, async (req, res) => {
  const { id } = req.params;
  const { date } = req.body;
  if (!date || !DATE_RE.test(date)) return res.status(400).json({ error: 'date is required (YYYY-MM-DD)' });
  try {
    if (!(await ownsService(id, req.user.id))) {
      return res.status(403).json({ error: 'Not authorized' });
    }
    await pool.query(
      `INSERT INTO blocked_dates (service_id, date) VALUES ($1, $2) ON CONFLICT (service_id, date) DO NOTHING`,
      [id, date]
    );
    res.status(201).json({ message: 'Date blocked' });
  } catch (err) {
    console.error('Block date error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// Provider: unblock a specific date on one of their own services
router.delete('/:id/blocked-dates/:date', authenticateToken, async (req, res) => {
  const { id, date } = req.params;
  if (!DATE_RE.test(date)) return res.status(400).json({ error: 'Invalid date (YYYY-MM-DD)' });
  try {
    if (!(await ownsService(id, req.user.id))) {
      return res.status(403).json({ error: 'Not authorized' });
    }
    await pool.query('DELETE FROM blocked_dates WHERE service_id = $1 AND date = $2', [id, date]);
    res.json({ message: 'Date unblocked' });
  } catch (err) {
    console.error('Blocked dates error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// NOTE: GET /my, POST /, PUT /:id and DELETE /:id were removed. They
// duplicated /api/dashboard/services without its validation, its
// subscription-tier service limits, or any error handling (any provider
// could exceed the Basic plan's 5-service limit through them). The
// dashboard UI only ever used /api/dashboard/services.

module.exports = router;