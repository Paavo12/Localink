const express = require('express');
const { authenticateToken } = require('../middleware/auth');
const pool = require('../db/pool');
const { isUUID } = require('../utils/validate');
const router = express.Router();

const FINANCIAL_SPECIALIZATIONS = ['Cash Loans', 'Microlenders', 'Insurance', 'Accounting', 'Financial Advice'];
const MAX_PAGE_SIZE = 100;
const MAX_RADIUS_KM = 50;

// Integer spec values are stored as JSON numbers by the dashboard, but older
// rows may hold strings (even ""). A bare ::int cast on such a row made the
// WHERE clause throw and the whole search return 500.
const specInt = (field) => `(CASE WHEN s.specs->>'${field}' ~ '^[0-9]+$' THEN (s.specs->>'${field}')::int END)`;

// Builds the WHERE conditions shared by the search and count endpoints.
// Previously /count only understood search/category/city/rating, so its
// total disagreed with the search results whenever tier, specialization or
// car/room spec filters were used (broken pagination).
function buildFilters(query) {
  const params = [];
  const conditions = [];
  const p = (value) => { params.push(value); return `$${params.length}`; };

  const search = typeof query.search === 'string' ? query.search.trim() : '';
  const category = typeof query.category === 'string' ? query.category.trim() : '';
  const city = typeof query.city === 'string' ? query.city.trim() : '';
  const tier = typeof query.tier === 'string' ? query.tier.trim().toLowerCase() : '';
  const rating = query.rating ? parseFloat(query.rating) : null;
  const { transmission, min_seats, min_bedrooms, min_guests, amenities, financial_specialization } = query;

  // Search by business name, description, or category
  let searchPh = null;
  if (search) {
    searchPh = p(`%${search}%`);
    conditions.push(`(p.business_name ILIKE ${searchPh} OR p.description ILIKE ${searchPh} OR p.category ILIKE ${searchPh})`);
  }
  // Category filter – EXACT MATCH (case-insensitive)
  if (category) conditions.push(`LOWER(p.category) = LOWER(${p(category)})`);
  // City filter
  if (city) conditions.push(`p.address ILIKE ${p(`%${city}%`)}`);
  // Rating filter
  if (rating !== null && !isNaN(rating)) {
    conditions.push(`COALESCE((SELECT AVG(rating) FROM reviews WHERE provider_id = p.user_id), 0) >= ${p(rating)}`);
  }
  // Subscription tier filter (used by the homepage's Premium-only Featured slot)
  if (tier && ['basic', 'verified', 'premium'].includes(tier)) {
    conditions.push(`p.subscription_tier = ${p(tier)}`);
  }
  if (financial_specialization && FINANCIAL_SPECIALIZATIONS.includes(financial_specialization)) {
    conditions.push(`p.financial_specialization = ${p(financial_specialization)}`);
  }
  // Car rental / accommodation spec filters -- matches if the provider has
  // at least one active service satisfying the filter.
  const svc = (cond) => `EXISTS (SELECT 1 FROM services s WHERE s.provider_id = p.user_id AND s.is_active = true AND ${cond})`;
  if (transmission && ['Manual', 'Automatic'].includes(transmission)) {
    conditions.push(svc(`s.specs->>'transmission' = ${p(transmission)}`));
  }
  if (min_seats && !isNaN(parseInt(min_seats))) conditions.push(svc(`${specInt('seats')} >= ${p(parseInt(min_seats))}`));
  if (min_bedrooms && !isNaN(parseInt(min_bedrooms))) conditions.push(svc(`${specInt('bedrooms')} >= ${p(parseInt(min_bedrooms))}`));
  if (min_guests && !isNaN(parseInt(min_guests))) conditions.push(svc(`${specInt('max_guests')} >= ${p(parseInt(min_guests))}`));
  if (typeof amenities === 'string' && amenities) {
    const wanted = amenities.split(',').map(a => a.trim()).filter(Boolean).slice(0, 20);
    if (wanted.length > 0) conditions.push(svc(`s.amenities @> ${p(wanted)}::text[]`));
  }

  // "Near me": only providers that pinned a location on the dashboard map,
  // within radius_km of the visitor's coordinates (great-circle distance).
  let distanceExpr = null;
  const lat = parseFloat(query.lat);
  const lng = parseFloat(query.lng);
  if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
    const latPh = p(lat), lngPh = p(lng);
    distanceExpr = `(6371 * acos(LEAST(1, GREATEST(-1,
      cos(radians(${latPh}::float8)) * cos(radians(p.lat)) * cos(radians(p.lng) - radians(${lngPh}::float8))
      + sin(radians(${latPh}::float8)) * sin(radians(p.lat))))))`;
    const radius = Math.min(Math.max(parseFloat(query.radius_km) || 3, 0.5), MAX_RADIUS_KM);
    conditions.push(`p.lat IS NOT NULL AND p.lng IS NOT NULL AND ${distanceExpr} <= ${p(radius)}`);
  }

  return { params, distanceExpr, searchPh, where: conditions.length ? ' AND ' + conditions.join(' AND ') : '' };
}

// GET /api/businesses – search with tier ranking + filtering (city, rating)
router.get('/', async (req, res) => {
  // Short cache: listings don't change second-to-second. Kept short since
  // availability/price can change.
  res.set('Cache-Control', 'public, max-age=30');
  // Capped: ?limit=1000000 previously loaded every provider with all their
  // correlated subqueries in one request.
  const limit = Math.min(Math.max(parseInt(req.query.limit) || 20, 1), MAX_PAGE_SIZE);
  const offset = Math.max(parseInt(req.query.offset) || 0, 0);
  const { params, where, distanceExpr, searchPh } = buildFilters(req.query);

  // A name hit should outrank a passing mention in someone else's
  // description, and "near me" results read best closest-first.
  const orderBy = [
    searchPh ? `(p.business_name ILIKE ${searchPh}) DESC` : null,
    distanceExpr ? 'distance_km ASC' : null,
    'rank DESC',
    'p.business_name ASC',
    // Unique tie-breaker so LIMIT/OFFSET pages never skip or repeat a row.
    'p.user_id ASC',
  ].filter(Boolean).join(', ');

  const query = `
    SELECT p.user_id as id, p.business_name as name, p.description, p.category,
           p.address, p.lat, p.lng, p.logo_url, p.cover_image_url, p.whatsapp_number,
           p.is_verified, p.subscription_tier, p.boosted_until, p.financial_specialization,
           COALESCE((SELECT AVG(rating) FROM reviews WHERE provider_id = p.user_id), 0) as avg_rating,
           COALESCE((SELECT MIN(price) FROM services WHERE provider_id = p.user_id AND is_active = true), 0) as min_price,
           (SELECT json_agg(json_build_object(
              'day_of_week', day_of_week, 'is_closed', is_closed,
              'open_time', open_time, 'close_time', close_time
            )) FROM business_hours WHERE provider_id = p.user_id) as hours,
           (SELECT COUNT(*) FROM services WHERE provider_id = p.user_id AND is_active = true) as total_services,
           (SELECT COUNT(*) FROM services WHERE provider_id = p.user_id AND is_active = true AND is_available != false) as available_services,
           CASE
             WHEN p.boosted_until > NOW() AND p.subscription_tier = 'premium' THEN 4
             WHEN p.boosted_until > NOW() AND p.subscription_tier = 'verified' THEN 3
             WHEN p.subscription_tier = 'premium' THEN 2
             WHEN p.subscription_tier = 'verified' THEN 1
             ELSE 0
           END as rank,
           ${distanceExpr ? `ROUND(${distanceExpr}::numeric, 2)::float8` : 'NULL::float8'} as distance_km
    FROM provider_profiles p
    JOIN users u ON p.user_id = u.id
    WHERE u.is_active = true AND p.is_verified = true
    ${where}
    ORDER BY ${orderBy}
    LIMIT $${params.length + 1} OFFSET $${params.length + 2}
  `;

  try {
    const result = await pool.query(query, [...params, limit, offset]);
    res.json(result.rows);
  } catch (err) {
    console.error('Search error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/businesses/count – get total count for pagination
router.get('/count', async (req, res) => {
  const { params, where } = buildFilters(req.query);
  const query = `
    SELECT COUNT(*) as total
    FROM provider_profiles p
    JOIN users u ON p.user_id = u.id
    WHERE u.is_active = true AND p.is_verified = true
    ${where}
  `;
  try {
    const result = await pool.query(query, params);
    res.json({ total: parseInt(result.rows[0].total) });
  } catch (err) {
    console.error('Count error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/businesses/:id – full profile
router.get('/:id', async (req, res) => {
  res.set('Cache-Control', 'public, max-age=30');
  const { id } = req.params;
  if (!isUUID(id)) return res.status(404).json({ error: 'Not found' });
  try {
    const business = await pool.query(`
      SELECT p.*, u.email, u.full_name as owner_name
      FROM provider_profiles p
      JOIN users u ON p.user_id = u.id
      WHERE p.user_id = $1 AND u.is_active = true
    `, [id]);
    if (business.rows.length === 0) return res.status(404).json({ error: 'Not found' });

    pool.query('INSERT INTO profile_views (provider_id) VALUES ($1)', [id]).catch(err => console.error('View tracking error:', err));

    const [services, hours, reviews, anonymousComments] = await Promise.all([
      pool.query('SELECT * FROM services WHERE provider_id = $1 AND is_active = true ORDER BY created_at', [id]),
      pool.query('SELECT * FROM business_hours WHERE provider_id = $1 ORDER BY day_of_week', [id]),
      pool.query(`
        SELECT r.*, u.full_name FROM reviews r
        JOIN users u ON r.client_id = u.id
        WHERE r.provider_id = $1 AND r.is_anonymous = false
        ORDER BY r.created_at DESC LIMIT 20
      `, [id]),
      pool.query(`
        SELECT * FROM anonymous_comments WHERE provider_id = $1 ORDER BY created_at DESC LIMIT 10
      `, [id]),
    ]);

    res.json({
      ...business.rows[0],
      services: services.rows,
      hours: hours.rows,
      reviews: reviews.rows,
      anonymousComments: anonymousComments.rows
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/businesses/:id/comment – anonymous comment (rate-limited in server.js)
router.post('/:id/comment', async (req, res) => {
  const { id } = req.params;
  const comment = typeof req.body.comment === 'string' ? req.body.comment.trim() : '';
  if (!isUUID(id)) return res.status(404).json({ error: 'Business not found' });
  if (!comment) return res.status(400).json({ error: 'Comment is required' });
  if (comment.length > 1000) return res.status(400).json({ error: 'Comment is too long (max 1000 characters)' });

  const aliases = ['WanderingSpringbok', 'DesertFox', 'NamibWalker', 'CoastExplorer', 'EtoshaLover'];
  const alias = aliases[Math.floor(Math.random() * aliases.length)];
  let sentiment = 'neutral';
  if (/good|great|excellent|amazing|love|perfect/i.test(comment)) sentiment = 'positive';
  if (/bad|poor|terrible|awful|hate|worst/i.test(comment)) sentiment = 'negative';
  try {
    await pool.query(
      `INSERT INTO anonymous_comments (provider_id, alias, comment, sentiment) VALUES ($1, $2, $3, $4)`,
      [id, alias, comment, sentiment]
    );
    res.json({ message: 'Comment added' });
  } catch (err) {
    if (err.code === '23503') return res.status(404).json({ error: 'Business not found' });
    console.error('Add comment error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/businesses/:id/report – report business (auth required)
router.post('/:id/report', authenticateToken, async (req, res) => {
  const { id } = req.params;
  const reason = typeof req.body.reason === 'string' ? req.body.reason.trim() : '';
  if (!isUUID(id)) return res.status(404).json({ error: 'Business not found' });
  if (!reason) return res.status(400).json({ error: 'Please give a reason for the report' });
  if (reason.length > 2000) return res.status(400).json({ error: 'Reason is too long' });
  try {
    await pool.query(
      `INSERT INTO reports (reporter_user_id, provider_id, reason) VALUES ($1, $2, $3)`,
      [req.user.id, id, reason]
    );
    res.json({ message: 'Reported' });
  } catch (err) {
    if (err.code === '23503') return res.status(404).json({ error: 'Business not found' });
    console.error('Report error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// NOTE: POST /reviews/:reviewId/respond was removed. It duplicated
// PUT /api/reviews/:id/respond (which the dashboard uses) but skipped that
// route's Verified/Premium plan check, so Basic providers could reply anyway.

module.exports = router;
