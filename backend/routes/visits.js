// LocalLink Client Tracking & Verification.
//
// Flow:
//   1. The provider opens checkin-display.html on a phone/tablet at the
//      counter. It shows a QR code that changes every 30 seconds
//      (GET /qr-code). Each code is an HMAC of the current time window under
//      a per-provider secret, so a photo of it is useless a minute later.
//   2. The customer scans it. verify-visit.html immediately exchanges the
//      short-lived code for a 2-hour "claim" token (POST /claim) -- that
//      leaves time to log in or register without the code expiring.
//   3. The logged-in customer, with a confirmed email, taps "Yes, I received
//      a service" (POST /confirm). Each claim can be used once.
//
// Fraud controls: rotating code (must be physically present), one-time
// claim, verified-email account required, no confirming your own business,
// one visit per client per business per cooldown window, and soft flags
// (far from the business's map pin, or many businesses in a short time)
// that an admin can review and reject.
const express = require('express');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const QRCode = require('qrcode');
const { body, validationResult } = require('express-validator');
const { authenticateToken, requireRole } = require('../middleware/auth');
const pool = require('../db/pool');
const { isUUID, asyncHandler } = require('../utils/validate');
const { baseUrlFrom, sendFlaggedVisitAlert } = require('../utils/email');
const router = express.Router();

const provider = [authenticateToken, requireRole('provider')];
const admin = [authenticateToken, requireRole('admin')];

const CODE_WINDOW_SECONDS = 30;
const CLAIM_TTL = '2h';
const VISIT_COOLDOWN_HOURS = 12;
const FAR_AWAY_METERS = 2000;
const MANY_BUSINESSES_PER_HOUR = 3;
const TZ = 'Africa/Windhoek';

// Monthly/annual reports are a paid-plan perk; the headline numbers on the
// dashboard are free for everyone (every provider's visits still feed the
// admin's platform totals regardless of plan).
const REPORT_TIERS = ['verified', 'premium'];

// ---------- Rotating code helpers ----------
async function getOrCreateSecret(providerId) {
  await pool.query(
    `INSERT INTO visit_qr_secrets (provider_id, secret) VALUES ($1, $2)
     ON CONFLICT (provider_id) DO NOTHING`,
    [providerId, crypto.randomBytes(32).toString('hex')]
  );
  const result = await pool.query('SELECT secret FROM visit_qr_secrets WHERE provider_id = $1', [providerId]);
  return result.rows[0].secret;
}

function currentWindow() {
  return Math.floor(Date.now() / 1000 / CODE_WINDOW_SECONDS);
}

function codeFor(secret, window) {
  return crypto.createHmac('sha256', secret).update(`visit:${window}`).digest('hex').slice(0, 20);
}

// Accept the current window and the one before it, so a code scanned just
// as it rotates still works (effective lifetime 30-60 seconds).
function isValidCode(secret, code) {
  if (typeof code !== 'string' || code.length !== 20) return false;
  const now = currentWindow();
  return [now, now - 1].some((w) =>
    crypto.timingSafeEqual(Buffer.from(codeFor(secret, w)), Buffer.from(code)));
}

function distanceMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(a)));
}

function windhoekNow() {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: 'numeric' }).formatToParts(new Date());
  const get = (type) => parseInt(parts.find((p) => p.type === type).value, 10);
  return { year: get('year'), month: get('month') };
}

// ---------- Reporting ----------
// "New client" = this period contains the client's first-ever verified
// visit to that business; "returning client" = they had visited it before.
// Counted per business and then summed, so platform totals mean the same
// thing as a single provider's numbers (a client new to two businesses
// counts as two new client relationships).
// groupBy is one of the fixed keys below, never user input.
const BUCKETS = {
  month: 'EXTRACT(MONTH FROM local_at)::int',
  year: 'EXTRACT(YEAR FROM local_at)::int',
  provider: 'provider_id',
};

async function visitTotals({ providerId = null, year = null, groupBy }) {
  const result = await pool.query(
    `WITH v AS (
       SELECT provider_id, client_id, (created_at AT TIME ZONE '${TZ}') AS local_at,
              ROW_NUMBER() OVER (PARTITION BY provider_id, client_id ORDER BY created_at) AS rn
       FROM client_visits
       WHERE status = 'verified' AND ($1::uuid IS NULL OR provider_id = $1::uuid)
     ),
     per AS (
       SELECT provider_id, ${BUCKETS[groupBy]} AS bucket,
              COUNT(*) AS visits,
              COUNT(DISTINCT client_id) AS clients,
              COUNT(DISTINCT client_id) FILTER (WHERE rn = 1) AS new_clients
       FROM v
       WHERE ($2::int IS NULL OR EXTRACT(YEAR FROM local_at) = $2::int)
       GROUP BY provider_id, bucket
     )
     SELECT bucket, SUM(visits)::int AS visits, SUM(clients)::int AS clients, SUM(new_clients)::int AS new_clients
     FROM per GROUP BY bucket ORDER BY bucket`,
    [providerId, year]
  );
  return result.rows.map((r) => ({
    bucket: r.bucket,
    visits: r.visits,
    clients: r.clients,
    new_clients: r.new_clients,
    returning_clients: r.clients - r.new_clients,
  }));
}

const EMPTY = { visits: 0, clients: 0, new_clients: 0, returning_clients: 0 };

// Monthly: always 12 rows for the year (zeros included). Annual: one row per
// year from the first year with data through the current year.
// total: unique clients can't be summed across rows (a client seen in March
// and May is one client for the year), so the total is its own query.
// All time, every client is "new" exactly once, so summing new_clients gives
// the all-time unique count; "returning" has no meaning across all time.
async function buildReport({ providerId = null, period, year }) {
  if (period === 'annual') {
    const found = await visitTotals({ providerId, groupBy: 'year' });
    const current = windhoekNow().year;
    const first = found.length ? Math.min(found[0].bucket, current) : current;
    const rows = [];
    for (let y = first; y <= current; y++) {
      const row = found.find((r) => r.bucket === y);
      rows.push({ ...EMPTY, ...row, bucket: y, label: String(y) });
    }
    const allClients = rows.reduce((sum, r) => sum + r.new_clients, 0);
    const total = {
      visits: rows.reduce((sum, r) => sum + r.visits, 0),
      clients: allClients,
      new_clients: allClients,
      returning_clients: null,
    };
    return { rows, total };
  }
  const [found, yearTotal] = await Promise.all([
    visitTotals({ providerId, year, groupBy: 'month' }),
    visitTotals({ providerId, year, groupBy: 'year' }),
  ]);
  const rows = Array.from({ length: 12 }, (_, i) => {
    const row = found.find((r) => r.bucket === i + 1);
    const label = new Date(Date.UTC(year, i, 1)).toLocaleString('en-GB', { month: 'long', timeZone: 'UTC' });
    return { ...EMPTY, ...row, bucket: i + 1, label };
  });
  return { rows, total: { ...EMPTY, ...yearTotal[0], bucket: undefined } };
}

function parseReportQuery(req) {
  const period = req.query.period === 'annual' ? 'annual' : 'monthly';
  const now = windhoekNow().year;
  const year = parseInt(req.query.year, 10);
  return { period, year: year >= 2020 && year <= now + 1 ? year : now };
}

// ---------- Provider: rotating QR ----------
router.get('/qr-code', provider, asyncHandler(async (req, res) => {
  const secret = await getOrCreateSecret(req.user.id);
  const window = currentWindow();
  const url = `${baseUrlFrom(req).replace(/\/+$/, '')}/verify-visit.html?p=${req.user.id}&c=${codeFor(secret, window)}`;
  const svg = await QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
  const profile = await pool.query('SELECT business_name FROM provider_profiles WHERE user_id = $1', [req.user.id]);
  res.set('Cache-Control', 'no-store');
  res.json({
    svg,
    businessName: profile.rows[0]?.business_name || '',
    // Milliseconds until this code rotates, so the display can refresh exactly then.
    refreshInMs: (window + 1) * CODE_WINDOW_SECONDS * 1000 - Date.now(),
  });
}));

// ---------- Customer: exchange a scanned code for a claim ----------
router.post('/claim', [
  body('p').custom(isUUID),
  body('c').isString(),
], asyncHandler(async (req, res) => {
  if (!validationResult(req).isEmpty()) {
    return res.status(400).json({ error: 'This QR code link is incomplete. Please scan it again.' });
  }
  const { p: providerId, c: code } = req.body;
  const result = await pool.query(
    `SELECT pp.business_name, s.secret FROM provider_profiles pp
     JOIN visit_qr_secrets s ON s.provider_id = pp.user_id
     WHERE pp.user_id = $1`,
    [providerId]
  );
  const row = result.rows[0];
  if (!row || !isValidCode(row.secret, code)) {
    return res.status(400).json({ error: 'This QR code has expired. Please scan the code on the business\'s screen again.' });
  }
  const claimToken = jwt.sign(
    { purpose: 'visit-claim', pid: providerId, cid: crypto.randomUUID() },
    process.env.JWT_SECRET,
    { expiresIn: CLAIM_TTL }
  );
  res.json({ claimToken, providerId, businessName: row.business_name });
}));

// ---------- Customer: confirm the visit ----------
router.post('/confirm', authenticateToken, [
  body('claimToken').isString().notEmpty(),
  body('lat').optional({ nullable: true }).isFloat({ min: -90, max: 90 }),
  body('lng').optional({ nullable: true }).isFloat({ min: -180, max: 180 }),
], asyncHandler(async (req, res) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Invalid request' });

  let claim;
  try {
    claim = jwt.verify(req.body.claimToken, process.env.JWT_SECRET);
  } catch (e) {
    claim = null;
  }
  if (!claim || claim.purpose !== 'visit-claim' || !isUUID(claim.pid) || !isUUID(claim.cid)) {
    return res.status(400).json({ error: 'This check-in has expired. Please scan the QR code at the business again.' });
  }

  const clientId = req.user.id;
  if (req.user.role === 'admin') {
    return res.status(403).json({ error: 'Admin accounts cannot confirm visits.' });
  }
  if (claim.pid === clientId) {
    return res.status(400).json({ error: 'You cannot confirm a visit to your own business.' });
  }

  const userRes = await pool.query('SELECT email_verified FROM users WHERE id = $1', [clientId]);
  if (!userRes.rows[0]?.email_verified) {
    return res.status(403).json({ error: 'Please confirm your email address first.', code: 'EMAIL_NOT_VERIFIED' });
  }

  const providerRes = await pool.query('SELECT business_name, lat, lng FROM provider_profiles WHERE user_id = $1', [claim.pid]);
  const biz = providerRes.rows[0];
  if (!biz) return res.status(404).json({ error: 'Business not found' });

  const flags = [];
  let distance = null;
  const { lat, lng } = req.body;
  if (lat != null && lng != null && biz.lat != null && biz.lng != null) {
    distance = distanceMeters(parseFloat(lat), parseFloat(lng), biz.lat, biz.lng);
    if (distance > FAR_AWAY_METERS) flags.push(`Confirmed ${(distance / 1000).toFixed(1)} km from the business location`);
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Serialize confirmations for this client+business pair, so two taps at
    // once can't both slip past the cooldown check.
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`${clientId}:${claim.pid}`]);

    const recent = await client.query(
      `SELECT 1 FROM client_visits
       WHERE client_id = $1 AND provider_id = $2 AND status = 'verified'
         AND created_at > NOW() - make_interval(hours => $3)
       LIMIT 1`,
      [clientId, claim.pid, VISIT_COOLDOWN_HOURS]
    );
    if (recent.rows.length) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: `You've already confirmed a visit to ${biz.business_name} recently. Thank you!` });
    }

    const prior = await client.query(
      `SELECT 1 FROM client_visits WHERE client_id = $1 AND provider_id = $2 AND status = 'verified' LIMIT 1`,
      [clientId, claim.pid]
    );
    const isNewClient = prior.rows.length === 0;

    const burst = await client.query(
      `SELECT COUNT(DISTINCT provider_id)::int AS n FROM client_visits
       WHERE client_id = $1 AND provider_id <> $2 AND created_at > NOW() - INTERVAL '1 hour'`,
      [clientId, claim.pid]
    );
    if (burst.rows[0].n >= MANY_BUSINESSES_PER_HOUR) {
      flags.push(`Client confirmed ${burst.rows[0].n + 1} different businesses within an hour`);
    }

    // Alert the admin only when this flag starts a new review backlog.
    let alertAdmin = false;
    if (flags.length) {
      const pending = await client.query(
        'SELECT 1 FROM client_visits WHERE flag_reason IS NOT NULL AND reviewed_at IS NULL LIMIT 1'
      );
      alertAdmin = pending.rows.length === 0;
    }

    const inserted = await client.query(
      `INSERT INTO client_visits (provider_id, client_id, claim_id, distance_m, flag_reason, ip_address)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (claim_id) DO NOTHING
       RETURNING id`,
      [claim.pid, clientId, claim.cid, distance, flags.length ? flags.join('; ') : null, (req.ip || '').slice(0, 64)]
    );
    if (!inserted.rows.length) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'This check-in has already been used. Please scan the QR code again.' });
    }
    await client.query('COMMIT');
    if (alertAdmin) {
      // Fire-and-forget, after commit, so SMTP never holds the transaction open.
      pool.query('SELECT email FROM users WHERE role = $1 AND is_active = true LIMIT 1', ['admin'])
        .then((r) => r.rows[0] && sendFlaggedVisitAlert(r.rows[0].email, biz.business_name, flags.join('; '), baseUrlFrom(req)))
        .catch((e) => console.error('Flagged visit alert failed:', e.message));
    }
    res.status(201).json({ message: 'Visit confirmed', businessName: biz.business_name, providerId: claim.pid, isNewClient });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}));

// ---------- Provider: stats ----------
router.get('/my-stats', provider, asyncHandler(async (req, res) => {
  const pid = req.user.id;
  const now = windhoekNow();
  const [monthly, annual, recent, profileRes] = await Promise.all([
    buildReport({ providerId: pid, period: 'monthly', year: now.year }),
    buildReport({ providerId: pid, period: 'annual' }),
    pool.query(
      `SELECT v.created_at, u.full_name,
              NOT EXISTS (SELECT 1 FROM client_visits e
                          WHERE e.provider_id = v.provider_id AND e.client_id = v.client_id
                            AND e.status = 'verified' AND e.created_at < v.created_at) AS is_new_client
       FROM client_visits v JOIN users u ON u.id = v.client_id
       WHERE v.provider_id = $1 AND v.status = 'verified'
       ORDER BY v.created_at DESC LIMIT 10`,
      [pid]
    ),
    pool.query('SELECT business_name, subscription_tier FROM provider_profiles WHERE user_id = $1', [pid]),
  ]);
  const profile = profileRes.rows[0] || {};
  res.json({
    businessName: profile.business_name || '',
    reportsEnabled: REPORT_TIERS.includes(profile.subscription_tier || 'basic'),
    thisMonth: monthly.rows[now.month - 1],
    thisYear: monthly.total,
    allTime: annual.total,
    years: annual.rows.map((r) => r.bucket),
    recent: recent.rows,
  });
}));

router.get('/report', provider, asyncHandler(async (req, res) => {
  const tierRes = await pool.query('SELECT subscription_tier FROM provider_profiles WHERE user_id = $1', [req.user.id]);
  if (!REPORT_TIERS.includes(tierRes.rows[0]?.subscription_tier || 'basic')) {
    return res.status(403).json({ error: 'Monthly and annual visit reports are available on Verified and Premium plans.' });
  }
  const { period, year } = parseReportQuery(req);
  res.json({ period, year, ...(await buildReport({ providerId: req.user.id, period, year })) });
}));

// ---------- Admin: platform-wide ----------
router.get('/admin/overview', admin, asyncHandler(async (req, res) => {
  const now = windhoekNow();
  const [monthly, annual, flagged, providers] = await Promise.all([
    buildReport({ period: 'monthly', year: now.year }),
    buildReport({ period: 'annual' }),
    pool.query('SELECT COUNT(*)::int AS n FROM client_visits WHERE flag_reason IS NOT NULL AND reviewed_at IS NULL'),
    pool.query(
      `SELECT COUNT(DISTINCT provider_id)::int AS n FROM client_visits
       WHERE status = 'verified' AND created_at > NOW() - INTERVAL '30 days'`
    ),
  ]);
  res.json({
    thisMonth: monthly.rows[now.month - 1],
    thisYear: monthly.total,
    allTime: annual.total,
    years: annual.rows.map((r) => r.bucket),
    flaggedPending: flagged.rows[0].n,
    activeProviders30d: providers.rows[0].n,
  });
}));

router.get('/admin/report', admin, asyncHandler(async (req, res) => {
  const { period, year } = parseReportQuery(req);
  const [report, byProvider] = await Promise.all([
    buildReport({ period, year }),
    // Per-business breakdown: for the selected year (monthly view) or all time (annual view).
    visitTotals({ year: period === 'monthly' ? year : null, groupBy: 'provider' }),
  ]);
  const names = byProvider.length
    ? (await pool.query(
        'SELECT user_id, business_name, category FROM provider_profiles WHERE user_id = ANY($1::uuid[])',
        [byProvider.map((r) => r.bucket)]
      )).rows
    : [];
  const providers = byProvider
    .map((r) => {
      const p = names.find((n) => n.user_id === r.bucket) || {};
      return { provider_id: r.bucket, business_name: p.business_name || '(deleted)', category: p.category || '', ...r, bucket: undefined };
    })
    .sort((a, b) => b.visits - a.visits);
  res.json({ period, year, ...report, providers });
}));

router.get('/admin/flagged', admin, asyncHandler(async (req, res) => {
  const result = await pool.query(
    `SELECT v.id, v.created_at, v.distance_m, v.flag_reason, v.ip_address,
            pp.business_name, u.full_name AS client_name, u.email AS client_email, u.created_at AS client_joined
     FROM client_visits v
     JOIN provider_profiles pp ON pp.user_id = v.provider_id
     JOIN users u ON u.id = v.client_id
     WHERE v.flag_reason IS NOT NULL AND v.reviewed_at IS NULL
     ORDER BY v.created_at DESC LIMIT 100`
  );
  res.json(result.rows);
}));

// Keep = the flag was a false alarm (visit stays counted). Reject = fraud
// (visit no longer counts in any stats or report).
router.put('/admin/visits/:id/review', admin, asyncHandler(async (req, res) => {
  if (!isUUID(req.params.id)) return res.status(400).json({ error: 'Invalid id' });
  const action = req.body && req.body.action;
  if (action !== 'keep' && action !== 'reject') return res.status(400).json({ error: 'Action must be keep or reject' });
  const result = await pool.query(
    `UPDATE client_visits SET reviewed_at = NOW(), status = $2 WHERE id = $1 RETURNING id`,
    [req.params.id, action === 'reject' ? 'rejected' : 'verified']
  );
  if (!result.rows.length) return res.status(404).json({ error: 'Visit not found' });
  res.json({ message: action === 'reject' ? 'Visit rejected' : 'Visit kept' });
}));

module.exports = router;
