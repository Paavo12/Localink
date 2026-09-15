const express = require('express');
const { authenticateToken } = require('../middleware/auth');
const pool = require('../db/pool');
const router = express.Router();

// GET /api/businesses – search with tier ranking + filtering (city, rating)
router.get('/', async (req, res) => {
  // Short cache: this data (business listings) doesn't change second-to-
  // second, so browsers/proxies can safely reuse an identical search
  // result for a brief window instead of hitting the DB on every repeat
  // request. Kept short since availability/price can change.
  res.set('Cache-Control', 'public, max-age=30');
  let { search, category, city, rating, tier, limit, offset } = req.query;
  search = search ? search.trim() : '';
  category = category ? category.trim() : '';
  city = city ? city.trim() : '';
  tier = tier ? tier.trim().toLowerCase() : '';
  rating = rating ? parseFloat(rating) : null;
  limit = parseInt(limit) || 20;
  offset = parseInt(offset) || 0;

  let query = `
    SELECT p.user_id as id, p.business_name as name, p.description, p.category, 
           p.address, p.lat, p.lng, p.logo_url, p.cover_image_url, p.whatsapp_number,
           p.is_verified, p.subscription_tier, p.boosted_until, p.financial_specialization,
           COALESCE((SELECT AVG(rating) FROM reviews WHERE provider_id = p.user_id), 0) as avg_rating,
           COALESCE((SELECT MIN(price) FROM services WHERE provider_id = p.user_id), 0) as min_price,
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
           END as rank
    FROM provider_profiles p
    JOIN users u ON p.user_id = u.id
    WHERE u.is_active = true AND p.is_verified = true
  `;
  
  const params = [];
  const conditions = [];

  // Search by business name, description, or category
  if (search) {
    conditions.push(`(p.business_name ILIKE $${params.length+1} OR p.description ILIKE $${params.length+1} OR p.category ILIKE $${params.length+1})`);
    params.push(`%${search}%`);
  }

  // Category filter – EXACT MATCH (case-insensitive)
  if (category) {
    conditions.push(`LOWER(p.category) = LOWER($${params.length+1})`);
    params.push(category);
  }

  // City filter
  if (city) {
    conditions.push(`p.address ILIKE $${params.length+1}`);
    params.push(`%${city}%`);
  }

  // Rating filter
  if (rating !== null && !isNaN(rating)) {
    conditions.push(`COALESCE((SELECT AVG(rating) FROM reviews WHERE provider_id = p.user_id), 0) >= $${params.length+1}`);
    params.push(rating);
  }

  // Subscription tier filter (used by the homepage's Premium-only Featured slot)
  if (tier && ['basic', 'verified', 'premium'].includes(tier)) {
    conditions.push(`p.subscription_tier = $${params.length+1}`);
    params.push(tier);
  }

  // Car rental / accommodation spec filters -- matches if the provider has
  // at least one active service satisfying the filter (e.g. "has an
  // automatic car with 5+ seats", "has a room with 2+ bedrooms and WiFi").
  const { transmission, min_seats, min_bedrooms, min_guests, amenities: amenitiesFilter, financial_specialization } = req.query;
  const FINANCIAL_SPECIALIZATIONS = ['Cash Loans', 'Microlenders', 'Insurance', 'Accounting', 'Financial Advice'];
  if (financial_specialization && FINANCIAL_SPECIALIZATIONS.includes(financial_specialization)) {
    conditions.push(`p.financial_specialization = $${params.length+1}`);
    params.push(financial_specialization);
  }
  if (transmission && ['Manual', 'Automatic'].includes(transmission)) {
    conditions.push(`EXISTS (SELECT 1 FROM services s WHERE s.provider_id = p.user_id AND s.is_active = true AND s.specs->>'transmission' = $${params.length+1})`);
    params.push(transmission);
  }
  if (min_seats && !isNaN(parseInt(min_seats))) {
    conditions.push(`EXISTS (SELECT 1 FROM services s WHERE s.provider_id = p.user_id AND s.is_active = true AND (s.specs->>'seats')::int >= $${params.length+1})`);
    params.push(parseInt(min_seats));
  }
  if (min_bedrooms && !isNaN(parseInt(min_bedrooms))) {
    conditions.push(`EXISTS (SELECT 1 FROM services s WHERE s.provider_id = p.user_id AND s.is_active = true AND (s.specs->>'bedrooms')::int >= $${params.length+1})`);
    params.push(parseInt(min_bedrooms));
  }
  if (min_guests && !isNaN(parseInt(min_guests))) {
    conditions.push(`EXISTS (SELECT 1 FROM services s WHERE s.provider_id = p.user_id AND s.is_active = true AND (s.specs->>'max_guests')::int >= $${params.length+1})`);
    params.push(parseInt(min_guests));
  }
  if (amenitiesFilter) {
    const wanted = amenitiesFilter.split(',').map(a => a.trim()).filter(Boolean);
    if (wanted.length > 0) {
      conditions.push(`EXISTS (SELECT 1 FROM services s WHERE s.provider_id = p.user_id AND s.is_active = true AND s.amenities @> $${params.length+1}::text[])`);
      params.push(wanted);
    }
  }

  if (conditions.length > 0) {
    query += ' AND ' + conditions.join(' AND ');
  }

  query += ` ORDER BY rank DESC, p.business_name ASC LIMIT $${params.length+1} OFFSET $${params.length+2}`;
  params.push(limit, offset);

  try {
    const result = await pool.query(query, params);
    res.json(result.rows);
  } catch (err) {
    console.error('Search error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/businesses/count – get total count for pagination
router.get('/count', async (req, res) => {
  let { search, category, city, rating } = req.query;
  search = search ? search.trim() : '';
  category = category ? category.trim() : '';
  city = city ? city.trim() : '';
  rating = rating ? parseFloat(rating) : null;

  let query = `
    SELECT COUNT(*) as total
    FROM provider_profiles p
    JOIN users u ON p.user_id = u.id
    WHERE u.is_active = true AND p.is_verified = true
  `;
  
  const params = [];
  const conditions = [];

  if (search) {
    conditions.push(`(p.business_name ILIKE $${params.length+1} OR p.description ILIKE $${params.length+1} OR p.category ILIKE $${params.length+1})`);
    params.push(`%${search}%`);
  }

  if (category) {
    conditions.push(`LOWER(p.category) = LOWER($${params.length+1})`);
    params.push(category);
  }

  if (city) {
    conditions.push(`p.address ILIKE $${params.length+1}`);
    params.push(`%${city}%`);
  }

  if (rating !== null && !isNaN(rating)) {
    conditions.push(`COALESCE((SELECT AVG(rating) FROM reviews WHERE provider_id = p.user_id), 0) >= $${params.length+1}`);
    params.push(rating);
  }

  if (conditions.length > 0) {
    query += ' AND ' + conditions.join(' AND ');
  }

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
  try {
    const business = await pool.query(`
      SELECT p.*, u.email, u.full_name as owner_name
      FROM provider_profiles p
      JOIN users u ON p.user_id = u.id
      WHERE p.user_id = $1 AND u.is_active = true
    `, [id]);
    if (business.rows.length === 0) return res.status(404).json({ error: 'Not found' });

    pool.query('INSERT INTO profile_views (provider_id) VALUES ($1)', [id]).catch(err => console.error('View tracking error:', err));

    const services = await pool.query('SELECT * FROM services WHERE provider_id = $1 AND is_active = true', [id]);
    const hours = await pool.query('SELECT * FROM business_hours WHERE provider_id = $1', [id]);
    const reviews = await pool.query(`
      SELECT r.*, u.full_name FROM reviews r
      JOIN users u ON r.client_id = u.id
      WHERE r.provider_id = $1 AND r.is_anonymous = false
      ORDER BY r.created_at DESC LIMIT 20
    `, [id]);
    const anonymousComments = await pool.query(`
      SELECT * FROM anonymous_comments WHERE provider_id = $1 ORDER BY created_at DESC LIMIT 10
    `, [id]);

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

// POST /api/businesses/:id/comment – anonymous comment
router.post('/:id/comment', async (req, res) => {
  const { id } = req.params;
  const { comment } = req.body;
  const aliases = ['WanderingSpringbok', 'DesertFox', 'NamibWalker', 'CoastExplorer', 'EtoshaLover'];
  const alias = aliases[Math.floor(Math.random() * aliases.length)];
  let sentiment = 'neutral';
  if (/good|great|excellent|amazing|love|perfect/i.test(comment)) sentiment = 'positive';
  if (/bad|poor|terrible|awful|hate|worst/i.test(comment)) sentiment = 'negative';
  await pool.query(
    `INSERT INTO anonymous_comments (provider_id, alias, comment, sentiment) VALUES ($1, $2, $3, $4)`,
    [id, alias, comment, sentiment]
  );
  res.json({ message: 'Comment added' });
});

// POST /api/businesses/:id/report – report business (auth required)
router.post('/:id/report', authenticateToken, async (req, res) => {
  const { id } = req.params;
  const { reason } = req.body;
  await pool.query(
    `INSERT INTO reports (reporter_user_id, provider_id, reason) VALUES ($1, $2, $3)`,
    [req.user.id, id, reason]
  );
  res.json({ message: 'Reported' });
});

// POST /api/businesses/reviews/:reviewId/respond – provider reply to review (auth)
router.post('/reviews/:reviewId/respond', authenticateToken, async (req, res) => {
  const { reviewId } = req.params;
  const { response } = req.body;
  // Check ownership
  const reviewCheck = await pool.query(
    `SELECT r.provider_id FROM reviews r 
     JOIN provider_profiles p ON r.provider_id = p.user_id 
     WHERE r.id = $1 AND p.user_id = $2`,
    [reviewId, req.user.id]
  );
  if (reviewCheck.rows.length === 0) {
    return res.status(403).json({ error: 'You are not allowed to respond to this review' });
  }
  await pool.query(
    `UPDATE reviews SET response = $1, responded_at = NOW() WHERE id = $2`,
    [response, reviewId]
  );
  res.json({ message: 'Response added' });
});

module.exports = router;