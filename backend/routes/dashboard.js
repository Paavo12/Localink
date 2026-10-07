const express = require('express');
const { authenticateToken, requireRole } = require('../middleware/auth');
const pool = require('../db/pool');
const { body, validationResult } = require('express-validator');
const { isUUID, isHttpUrl, asyncHandler } = require('../utils/validate');
const { cancelBookingCalendarEvent } = require('../utils/google-calendar');
const router = express.Router();

// Provider-only routes. Previously any logged-in client could call these
// (e.g. create "services" under their own user id).
const provider = [authenticateToken, requireRole('provider')];

// Helper: clean price string to numeric value
function cleanPrice(price) {
  if (!price) return null;
  const cleaned = price.toString().replace(/[^0-9.-]/g, '');
  const num = parseFloat(cleaned);
  return isNaN(num) ? null : num;
}

// Subscription tier limits -- these back the actual claims on the pricing
// page (basic isn't shown there, so it gets a sensible free-tier default).
// Centralized here so every place that needs to check a limit uses the
// same numbers, rather than each route re-inventing its own.
function getTierLimits(tier) {
  const limits = {
    basic: { maxServices: 5, maxDescriptionLength: 500, analyticsDays: 0 },
    verified: { maxServices: 15, maxDescriptionLength: 1000, analyticsDays: 7 },
    premium: { maxServices: Infinity, maxDescriptionLength: 5000, analyticsDays: 30 },
  };
  return limits[tier] || limits.basic;
}

// Validation chains
const profileValidation = [
  body('business_name').notEmpty().trim().isLength({ max: 255 }).withMessage('Business name is required (max 255 characters)'),
  body('description').optional({ nullable: true }).trim().isLength({ max: 5000 }),
  body('category').optional({ nullable: true }).trim().isLength({ max: 100 }),
  body('address').optional({ nullable: true }).trim().isLength({ max: 500 }),
  body('lat').optional().isFloat({ min: -90, max: 90 }).withMessage('Invalid latitude'),
  body('lng').optional().isFloat({ min: -180, max: 180 }).withMessage('Invalid longitude'),
  body('whatsapp_number').optional({ nullable: true }).trim().isLength({ max: 50 }),
];

const serviceValidation = [
  body('name').notEmpty().trim().isLength({ max: 255 }).withMessage('Service name is required (max 255 characters)'),
  body('description').optional({ nullable: true }).trim(),
  body('price').isNumeric().withMessage('Price must be a number').customSanitizer(value => cleanPrice(value)),
  body('duration_minutes').isInt({ min: 1 }).withMessage('Duration must be a positive integer'),
];

// ---------- Stats ----------
router.get('/stats', provider, asyncHandler(async (req, res) => {
  const pid = req.user.id;
  const [bookings, reviews, quotes, profileViews] = await Promise.all([
    pool.query('SELECT COUNT(*) FROM appointments WHERE provider_id = $1', [pid]),
    pool.query('SELECT COUNT(*) FROM reviews WHERE provider_id = $1', [pid]),
    // Count broadcast quotes this provider received too, not only direct ones.
    pool.query(`SELECT COUNT(*) FROM quote_requests q
                WHERE q.provider_id = $1
                   OR EXISTS (SELECT 1 FROM quote_recipients qr WHERE qr.quote_id = q.id AND qr.provider_id = $1)`, [pid]),
    pool.query('SELECT COUNT(*) FROM profile_views WHERE provider_id = $1', [pid]),
  ]);
  res.json({
    totalBookings: parseInt(bookings.rows[0].count),
    totalReviews: parseInt(reviews.rows[0].count),
    totalQuotes: parseInt(quotes.rows[0].count),
    profileViews: parseInt(profileViews.rows[0].count) || 0
  });
}));

// ---------- Recent bookings ----------
router.get('/recent-bookings', provider, asyncHandler(async (req, res) => {
  const result = await pool.query(
    `SELECT a.*, s.name as service_name, u.full_name as client_name
     FROM appointments a
     LEFT JOIN services s ON a.service_id = s.id
     JOIN users u ON a.client_id = u.id
     WHERE a.provider_id = $1
     ORDER BY a.start_time DESC LIMIT 10`,
    [req.user.id]
  );
  res.json(result.rows);
}));

// ---------- Update booking status ----------
router.put('/bookings/:id/status', provider, asyncHandler(async (req, res) => {
  const { status } = req.body;
  if (!['pending','confirmed','cancelled','completed'].includes(status)) {
    return res.status(400).json({ error: 'Invalid status' });
  }
  if (!isUUID(req.params.id)) return res.status(400).json({ error: 'Invalid booking id' });
  const result = await pool.query(
    'UPDATE appointments SET status = $1 WHERE id = $2 AND provider_id = $3 RETURNING provider_id, calendar_event_id',
    [status, req.params.id, req.user.id]
  );
  if (result.rowCount === 0) return res.status(404).json({ error: 'Booking not found' });
  // Keep the provider's Google Calendar in sync (this used to happen only in
  // an unused duplicate of this route in bookings.js).
  if (status === 'cancelled') cancelBookingCalendarEvent(result.rows[0]);
  res.json({ message: 'Updated' });
}));

// ---------- Get provider profile ----------
router.get('/profile', provider, asyncHandler(async (req, res) => {
  const result = await pool.query('SELECT * FROM provider_profiles WHERE user_id = $1', [req.user.id]);
  res.json(result.rows[0] || {});
}));

// ---------- Update provider profile ----------
router.put('/profile', provider, profileValidation, async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }
  const { business_name, description, category, address, lat, lng, whatsapp_number, financial_specialization } = req.body;
  const FINANCIAL_SPECIALIZATIONS = ['Cash Loans', 'Microlenders', 'Insurance', 'Accounting', 'Financial Advice'];
  const finSpec = (category === 'Financial Services' && FINANCIAL_SPECIALIZATIONS.includes(financial_specialization))
    ? financial_specialization
    : null;
  try {
    await pool.query(
      `UPDATE provider_profiles 
       SET business_name=$1, description=$2, category=$3, address=$4, lat=$5, lng=$6, whatsapp_number=$7, financial_specialization=$8
       WHERE user_id=$9`,
      [business_name, description, category, address, lat || null, lng || null, whatsapp_number, finSpec, req.user.id]
    );
    res.json({ message: 'Profile updated' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ---------- Services CRUD ----------
router.get('/services', provider, asyncHandler(async (req, res) => {
  const result = await pool.query('SELECT * FROM services WHERE provider_id = $1 ORDER BY created_at', [req.user.id]);
  res.json(result.rows);
}));

// Structured specs a client can actually scan/filter on, instead of just a
// free-text description. Different fields make sense for different
// categories, so this validates/coerces based on the provider's own
// category rather than trusting whatever the client sends.
const ALLOWED_AMENITIES = ['WiFi', 'Parking', 'Pool', 'Air Conditioning', 'Kitchen', 'TV', 'Washing Machine', 'Hot Water', 'GPS', 'Bluetooth', 'Child Seat'];

function sanitizeSpecsAndAmenities(category, rawSpecs, rawAmenities) {
  const specs = {};
  if (rawSpecs && typeof rawSpecs === 'object') {
    if (category === 'Car Rental') {
      if (['Manual', 'Automatic'].includes(rawSpecs.transmission)) specs.transmission = rawSpecs.transmission;
      if (['Petrol', 'Diesel', 'Electric', 'Hybrid'].includes(rawSpecs.fuel_type)) specs.fuel_type = rawSpecs.fuel_type;
      if (['Sedan', 'SUV', 'Bakkie', 'Hatchback'].includes(rawSpecs.car_type)) specs.car_type = rawSpecs.car_type;
      const seats = parseInt(rawSpecs.seats, 10);
      if (!isNaN(seats) && seats > 0 && seats <= 20) specs.seats = seats;
    } else if (category === 'Accommodation') {
      for (const field of ['bedrooms', 'beds', 'max_guests', 'bathrooms']) {
        const val = parseInt(rawSpecs[field], 10);
        if (!isNaN(val) && val >= 0 && val <= 50) specs[field] = val;
      }
    }
  }
  let amenities = [];
  if (Array.isArray(rawAmenities)) {
    amenities = rawAmenities.filter(a => ALLOWED_AMENITIES.includes(a));
  }
  return { specs, amenities };
}

router.post('/services', provider, serviceValidation, async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }
  let { name, description, price, duration_minutes, specs: rawSpecs, amenities: rawAmenities } = req.body;
  price = cleanPrice(price);
  if (price === null) {
    return res.status(400).json({ error: 'Invalid price' });
  }
  try {
    // Enforce the actual tier limits promised on the pricing page: Basic
    // gets 5 services, Verified 15, Premium unlimited. Also enforce the
    // description length limit (500 / 1000 / 5000 chars respectively).
    const profileRes = await pool.query('SELECT subscription_tier, category FROM provider_profiles WHERE user_id = $1', [req.user.id]);
    const tier = profileRes.rows[0]?.subscription_tier || 'basic';
    const category = profileRes.rows[0]?.category;
    const limits = getTierLimits(tier);

    if (description && description.length > limits.maxDescriptionLength) {
      return res.status(403).json({
        error: `Description is too long for your ${tier} plan (max ${limits.maxDescriptionLength} characters). Upgrade your plan for a longer description.`
      });
    }

    const countRes = await pool.query('SELECT COUNT(*) FROM services WHERE provider_id = $1 AND is_active = true', [req.user.id]);
    const currentCount = parseInt(countRes.rows[0].count, 10);
    if (currentCount >= limits.maxServices) {
      return res.status(403).json({
        error: `You've reached the ${limits.maxServices} service limit for your ${tier} plan. Upgrade your plan to add more.`
      });
    }

    const { specs, amenities } = sanitizeSpecsAndAmenities(category, rawSpecs, rawAmenities);

    const result = await pool.query(
      `INSERT INTO services (provider_id, name, description, price, duration_minutes, specs, amenities) 
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [req.user.id, name, description, price, duration_minutes, specs, amenities]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

router.put('/services/:id', provider, serviceValidation, async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }
  let { name, description, price, duration_minutes, specs: rawSpecs, amenities: rawAmenities } = req.body;
  price = cleanPrice(price);
  if (price === null) {
    return res.status(400).json({ error: 'Invalid price' });
  }
  try {
    const profileRes = await pool.query('SELECT subscription_tier, category FROM provider_profiles WHERE user_id = $1', [req.user.id]);
    const tier = profileRes.rows[0]?.subscription_tier || 'basic';
    const category = profileRes.rows[0]?.category;
    const limits = getTierLimits(tier);
    if (description && description.length > limits.maxDescriptionLength) {
      return res.status(403).json({
        error: `Description is too long for your ${tier} plan (max ${limits.maxDescriptionLength} characters). Upgrade your plan for a longer description.`
      });
    }

    const { specs, amenities } = sanitizeSpecsAndAmenities(category, rawSpecs, rawAmenities);

    await pool.query(
      `UPDATE services SET name=$1, description=$2, price=$3, duration_minutes=$4, specs=$5, amenities=$6 
       WHERE id=$7 AND provider_id=$8`,
      [name, description, price, duration_minutes, specs, amenities, req.params.id, req.user.id]
    );
    res.json({ message: 'Updated' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

router.delete('/services/:id', provider, async (req, res) => {
  const { id } = req.params;
  try {
    const result = await pool.query('DELETE FROM services WHERE id = $1 AND provider_id = $2 RETURNING id', [id, req.user.id]);
    if (result.rowCount === 0) {
      return res.status(404).json({ error: 'Service not found or not yours' });
    }
    res.json({ message: 'Deleted' });
  } catch (err) {
    // Postgres error code 23503 = foreign key violation. This happens when
    // trying to delete a service/car/room that still has bookings pointing
    // at it -- rather than crash with a raw DB error, tell the provider
    // clearly why the delete was blocked, and let them mark it unavailable
    // instead (which doesn't require deleting anything).
    if (err.code === '23503') {
      return res.status(409).json({
        error: 'This can\'t be permanently deleted because it has existing bookings attached (deleting it would break that booking history). Use "Archive" instead to remove it from view without deleting it.'
      });
    }
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// Toggle availability of a service (e.g. mark a room as fully booked, or a
// rental car as unavailable). Providers can flip this any time.
router.put('/services/:id/availability', provider, async (req, res) => {
  const { id } = req.params;
  const { is_available } = req.body;
  if (typeof is_available !== 'boolean') {
    return res.status(400).json({ error: 'is_available must be true or false' });
  }
  try {
    const result = await pool.query(
      'UPDATE services SET is_available = $1 WHERE id = $2 AND provider_id = $3 RETURNING id, is_available',
      [is_available, id, req.user.id]
    );
    if (result.rowCount === 0) {
      return res.status(404).json({ error: 'Service not found or not yours' });
    }
    res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// Archive a service (hides it from clients entirely, unlike the Available/
// Unavailable toggle which still shows it as "fully booked"). This is the
// real fix for services that can't be deleted because they have existing
// bookings attached -- the database correctly refuses to delete anything
// still referenced by a booking (to protect booking history), so archiving
// is the way to permanently remove it from view without breaking that link.
router.put('/services/:id/archive', provider, async (req, res) => {
  const { id } = req.params;
  try {
    const result = await pool.query(
      'UPDATE services SET is_active = false WHERE id = $1 AND provider_id = $2 RETURNING id',
      [id, req.user.id]
    );
    if (result.rowCount === 0) {
      return res.status(404).json({ error: 'Service not found or not yours' });
    }
    res.json({ message: 'Archived' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ---------- Business hours ----------
router.get('/hours', provider, asyncHandler(async (req, res) => {
  const result = await pool.query('SELECT * FROM business_hours WHERE provider_id = $1 ORDER BY day_of_week', [req.user.id]);
  res.json(result.rows);
}));

router.post('/hours', provider, async (req, res) => {
  const { open_time, close_time, is_closed } = req.body;
  const day_of_week = parseInt(req.body.day_of_week, 10);
  if (isNaN(day_of_week) || day_of_week < 0 || day_of_week > 6) {
    return res.status(400).json({ error: 'Invalid day of week' });
  }
  const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;
  const open = typeof open_time === 'string' && open_time.trim() !== '' ? open_time.trim() : null;
  const close = typeof close_time === 'string' && close_time.trim() !== '' ? close_time.trim() : null;
  if ((open && !TIME_RE.test(open)) || (close && !TIME_RE.test(close))) {
    return res.status(400).json({ error: 'Times must be in HH:MM format' });
  }
  const closed = is_closed === true || is_closed === 'true';
  if (!closed && (!open || !close)) {
    return res.status(400).json({ error: 'Open and close times required if not closed' });
  }
  try {
    await pool.query(
      `INSERT INTO business_hours (provider_id, day_of_week, open_time, close_time, is_closed)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (provider_id, day_of_week) DO UPDATE 
       SET open_time = $3, close_time = $4, is_closed = $5`,
      [req.user.id, day_of_week, open, close, closed]
    );
    res.json({ message: 'Hours saved' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to save hours' });
  }
});

// ---------- Profile views chart ----------
router.get('/profile-views-chart', provider, async (req, res) => {
  try {
    // Actually honor the pricing page's claim: Verified gets 7 days,
    // Premium gets 30. Previously this was hardcoded to 30 for every tier,
    // so Verified and Premium saw identical data despite the price
    // difference. Basic has no access at all (enforced on the frontend by
    // not calling this endpoint for basic, but double-checked here too).
    const profileRes = await pool.query('SELECT subscription_tier FROM provider_profiles WHERE user_id = $1', [req.user.id]);
    const tier = profileRes.rows[0]?.subscription_tier || 'basic';
    const limits = getTierLimits(tier);
    if (limits.analyticsDays === 0) {
      return res.status(403).json({ error: 'Analytics is available on Verified and Premium plans.' });
    }
    const days = limits.analyticsDays; // controlled value from our own lookup table, never user input -- safe to interpolate
    const result = await pool.query(
      `SELECT DATE(viewed_at) as date, COUNT(*) as count 
       FROM profile_views 
       WHERE provider_id = $1 AND viewed_at >= NOW() - INTERVAL '${days} days'
       GROUP BY DATE(viewed_at) ORDER BY date`,
      [req.user.id]
    );
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ---------- Notifications ----------
router.get('/notifications', authenticateToken, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, title, message, type, created_at 
       FROM notifications 
       WHERE user_id = $1 AND is_read = false 
       ORDER BY created_at DESC 
       LIMIT 20`,
      [req.user.id]
    );
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

router.put('/notifications/read', authenticateToken, async (req, res) => {
  try {
    await pool.query(`UPDATE notifications SET is_read = true WHERE user_id = $1`, [req.user.id]);
    res.json({ message: 'Notifications marked as read' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ========== PORTFOLIO MANAGEMENT ==========
// GET all portfolio items for the logged-in provider
router.get('/portfolio', provider, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, image_url, title, description, sort_order, created_at
       FROM portfolio_items
       WHERE provider_id = $1
       ORDER BY sort_order ASC, created_at DESC`,
      [req.user.id]
    );
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// POST a new portfolio item
router.post('/portfolio', provider, async (req, res) => {
  const { image_url, title, description } = req.body;
  if (!image_url || !isHttpUrl(image_url)) {
    return res.status(400).json({ error: 'A valid image URL is required' });
  }
  if ((title && String(title).length > 255) || (description && String(description).length > 2000)) {
    return res.status(400).json({ error: 'Title or description is too long' });
  }
  try {
    const result = await pool.query(
      `INSERT INTO portfolio_items (provider_id, image_url, title, description)
       VALUES ($1, $2, $3, $4)
       RETURNING id, image_url, title, description, created_at`,
      [req.user.id, image_url, title || null, description || null]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// DELETE a portfolio item
router.delete('/portfolio/:id', provider, async (req, res) => {
  const { id } = req.params;
  try {
    const result = await pool.query(
      `DELETE FROM portfolio_items
       WHERE id = $1 AND provider_id = $2
       RETURNING id`,
      [id, req.user.id]
    );
    if (result.rowCount === 0) {
      return res.status(404).json({ error: 'Portfolio item not found' });
    }
    res.json({ message: 'Deleted' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// Public endpoint to get portfolio for a specific provider
router.get('/portfolio/public/:providerId', async (req, res) => {
  const { providerId } = req.params;
  if (!isUUID(providerId)) return res.status(400).json({ error: 'Invalid provider id' });
  try {
    const result = await pool.query(
      `SELECT id, image_url, title, description, sort_order, created_at
       FROM portfolio_items
       WHERE provider_id = $1
       ORDER BY sort_order ASC, created_at DESC
       LIMIT 100`,
      [providerId]
    );
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;