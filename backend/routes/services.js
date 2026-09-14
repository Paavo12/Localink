const express = require('express');
const { authenticateToken } = require('../middleware/auth');
const pool = require('../db/pool');
const router = express.Router();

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
    const bookedRanges = await pool.query(
      `SELECT start_time, end_time FROM appointments 
       WHERE service_id = $1 AND status != 'cancelled'`,
      [id]
    );
    const bookedDates = new Set();
    for (const row of bookedRanges.rows) {
      const cur = new Date(row.start_time);
      const end = new Date(row.end_time);
      while (cur <= end) {
        bookedDates.add(cur.toISOString().slice(0, 10));
        cur.setDate(cur.getDate() + 1);
      }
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
    const check = await pool.query('SELECT provider_id FROM services WHERE id = $1', [id]);
    if (check.rows.length === 0 || check.rows[0].provider_id !== req.user.id) {
      return res.status(403).json({ error: 'Not authorized' });
    }
    const result = await pool.query('SELECT date FROM blocked_dates WHERE service_id = $1 ORDER BY date', [id]);
    res.json(result.rows.map(r => new Date(r.date).toISOString().slice(0, 10)));
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// Provider: block a specific date on one of their own services
router.post('/:id/blocked-dates', authenticateToken, async (req, res) => {
  const { id } = req.params;
  const { date } = req.body;
  if (!date) return res.status(400).json({ error: 'date is required' });
  try {
    const check = await pool.query('SELECT provider_id FROM services WHERE id = $1', [id]);
    if (check.rows.length === 0 || check.rows[0].provider_id !== req.user.id) {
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
  try {
    const check = await pool.query('SELECT provider_id FROM services WHERE id = $1', [id]);
    if (check.rows.length === 0 || check.rows[0].provider_id !== req.user.id) {
      return res.status(403).json({ error: 'Not authorized' });
    }
    await pool.query('DELETE FROM blocked_dates WHERE service_id = $1 AND date = $2', [id, date]);
    res.json({ message: 'Date unblocked' });
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// Get all services for my business
router.get('/my', authenticateToken, async (req, res) => {
  const result = await pool.query('SELECT * FROM services WHERE provider_id = $1', [req.user.id]);
  res.json(result.rows);
});

// Create service
router.post('/', authenticateToken, async (req, res) => {
  const { name, description, price, duration_minutes } = req.body;
  const result = await pool.query(
    `INSERT INTO services (provider_id, name, description, price, duration_minutes)
     VALUES ($1, $2, $3, $4, $5) RETURNING *`,
    [req.user.id, name, description, price, duration_minutes]
  );
  res.status(201).json(result.rows[0]);
});

// Update service
router.put('/:id', authenticateToken, async (req, res) => {
  const { id } = req.params;
  const { name, description, price, duration_minutes } = req.body;
  await pool.query(
    `UPDATE services SET name=$1, description=$2, price=$3, duration_minutes=$4 WHERE id=$5 AND provider_id=$6`,
    [name, description, price, duration_minutes, id, req.user.id]
  );
  res.json({ message: 'Updated' });
});

// Delete service
router.delete('/:id', authenticateToken, async (req, res) => {
  await pool.query('DELETE FROM services WHERE id=$1 AND provider_id=$2', [req.params.id, req.user.id]);
  res.json({ message: 'Deleted' });
});

module.exports = router;