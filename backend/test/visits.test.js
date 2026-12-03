// Tests for the client visit fraud controls in routes/visits.js.
// Run with: npm test
//
// No database needed: the pg pool and the email helpers are swapped for
// in-memory fakes before the route is loaded, and the real Express router is
// exercised over HTTP. The fake pool only understands the queries this route
// (and the auth middleware) actually send, matched by a distinctive fragment
// of each SQL string -- if a query in visits.js changes shape, the fake
// throws "Unhandled query" so the test fails loudly rather than passing.
const { test, beforeEach, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const path = require('path');
const express = require('express');
const jwt = require('jsonwebtoken');

process.env.JWT_SECRET = 'test-secret';

// ---------- In-memory database ----------
let db;
function resetDb() {
  db = { users: new Map(), providers: new Map(), visits: [] };
}

function hoursAgo(h) {
  return new Date(Date.now() - h * 60 * 60 * 1000);
}

function runQuery(sql, params = []) {
  const rows = (r) => ({ rows: r });
  if (/^(BEGIN|COMMIT|ROLLBACK)$/.test(sql.trim()) || sql.includes('pg_advisory_xact_lock')) return rows([]);

  if (sql.includes('SELECT role, is_active FROM users')) {
    const u = db.users.get(params[0]);
    return rows(u ? [{ role: u.role, is_active: u.is_active }] : []);
  }
  if (sql.includes('SELECT email_verified FROM users')) {
    const u = db.users.get(params[0]);
    return rows(u ? [{ email_verified: u.email_verified }] : []);
  }
  if (sql.includes('SELECT email FROM users WHERE role')) {
    return rows([...db.users.values()].filter((u) => u.role === params[0] && u.is_active).slice(0, 1));
  }
  if (sql.includes('SELECT pp.business_name, s.secret')) {
    const p = db.providers.get(params[0]);
    return rows(p && p.secret ? [{ business_name: p.business_name, secret: p.secret }] : []);
  }
  if (sql.includes('SELECT business_name, lat, lng FROM provider_profiles')) {
    const p = db.providers.get(params[0]);
    return rows(p ? [{ business_name: p.business_name, lat: p.lat, lng: p.lng }] : []);
  }
  if (sql.includes('make_interval(hours => $3)')) {
    const [clientId, providerId, hours] = params;
    return rows(db.visits.filter((v) => v.client_id === clientId && v.provider_id === providerId
      && v.status === 'verified' && v.created_at > hoursAgo(hours)).slice(0, 1));
  }
  if (sql.includes('COUNT(DISTINCT provider_id)::int AS n')) {
    const [clientId, providerId] = params;
    const ids = new Set(db.visits.filter((v) => v.client_id === clientId && v.provider_id !== providerId
      && v.created_at > hoursAgo(1)).map((v) => v.provider_id));
    return rows([{ n: ids.size }]);
  }
  if (sql.includes('flag_reason IS NOT NULL AND reviewed_at IS NULL LIMIT 1')) {
    return rows(db.visits.filter((v) => v.flag_reason && !v.reviewed_at).slice(0, 1));
  }
  if (sql.includes("status = 'verified' LIMIT 1")) {
    const [clientId, providerId] = params;
    return rows(db.visits.filter((v) => v.client_id === clientId && v.provider_id === providerId
      && v.status === 'verified').slice(0, 1));
  }
  if (sql.includes('INSERT INTO client_visits')) {
    const [provider_id, client_id, claim_id, distance_m, flag_reason, ip_address] = params;
    if (db.visits.some((v) => v.claim_id === claim_id)) return rows([]); // ON CONFLICT DO NOTHING
    const visit = {
      id: crypto.randomUUID(), provider_id, client_id, claim_id, distance_m, flag_reason, ip_address,
      status: 'verified', reviewed_at: null, created_at: new Date(),
    };
    db.visits.push(visit);
    return rows([{ id: visit.id }]);
  }
  throw new Error(`Unhandled query in fake pool: ${sql.trim().slice(0, 80)}`);
}

const fakePool = {
  query: async (sql, params) => runQuery(sql, params),
  connect: async () => ({ query: async (sql, params) => runQuery(sql, params), release() {} }),
};

// ---------- Fake email helpers ----------
let alerts;
const fakeEmail = {
  baseUrlFrom: () => 'https://test.local',
  sendFlaggedVisitAlert: async (...args) => { alerts.push(args); },
};

function stubModule(relPath, exports) {
  const file = require.resolve(path.join(__dirname, '..', relPath));
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
}
stubModule('db/pool.js', fakePool);
stubModule('utils/email.js', fakeEmail);
const visitsRouter = require('../routes/visits');

// ---------- Test server ----------
let server;
let baseUrl;
before(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/visits', visitsRouter);
  app.use((err, req, res, next) => res.status(500).json({ error: err.message }));
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

beforeEach(() => {
  resetDb();
  alerts = [];
});

// ---------- Helpers ----------
const WINDHOEK = { lat: -22.5609, lng: 17.0658 };

function addUser({ role = 'client', email_verified = true, is_active = true } = {}) {
  const id = crypto.randomUUID();
  db.users.set(id, { id, role, email_verified, is_active, email: `${id.slice(0, 8)}@example.com` });
  return id;
}

function addProvider({ lat = WINDHOEK.lat, lng = WINDHOEK.lng } = {}) {
  const id = addUser({ role: 'provider' });
  db.providers.set(id, { business_name: `Business ${id.slice(0, 4)}`, lat, lng, secret: crypto.randomBytes(32).toString('hex') });
  return id;
}

const loginToken = (userId) => jwt.sign({ id: userId }, process.env.JWT_SECRET);
const claimToken = (providerId, overrides = {}) => jwt.sign(
  { purpose: 'visit-claim', pid: providerId, cid: crypto.randomUUID(), ...overrides },
  process.env.JWT_SECRET,
  { expiresIn: '2h' }
);

async function confirm(userId, token, extra = {}) {
  const res = await fetch(`${baseUrl}/api/visits/confirm`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${loginToken(userId)}` },
    body: JSON.stringify({ claimToken: token, ...extra }),
  });
  return { status: res.status, body: await res.json() };
}

// Same derivation as codeFor() in visits.js.
function currentCode(secret) {
  const window = Math.floor(Date.now() / 1000 / 30);
  return crypto.createHmac('sha256', secret).update(`visit:${window}`).digest('hex').slice(0, 20);
}

// ---------- Claiming a scanned code ----------
test('a current QR code can be exchanged for a claim token', async () => {
  const providerId = addProvider();
  const res = await fetch(`${baseUrl}/api/visits/claim`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ p: providerId, c: currentCode(db.providers.get(providerId).secret) }),
  });
  assert.equal(res.status, 200);
  const claim = jwt.verify((await res.json()).claimToken, process.env.JWT_SECRET);
  assert.equal(claim.purpose, 'visit-claim');
  assert.equal(claim.pid, providerId);
});

test('a wrong or stale QR code is rejected', async () => {
  const providerId = addProvider();
  const res = await fetch(`${baseUrl}/api/visits/claim`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ p: providerId, c: '0'.repeat(20) }),
  });
  assert.equal(res.status, 400);
});

// ---------- Confirming a visit ----------
test('a verified client can confirm a visit and is counted as a new client', async () => {
  const providerId = addProvider();
  const clientId = addUser();
  const { status, body } = await confirm(clientId, claimToken(providerId));
  assert.equal(status, 201);
  assert.equal(body.isNewClient, true);
  assert.equal(db.visits.length, 1);
  assert.equal(db.visits[0].flag_reason, null);
});

test('an unverified email cannot confirm a visit', async () => {
  const providerId = addProvider();
  const clientId = addUser({ email_verified: false });
  const { status, body } = await confirm(clientId, claimToken(providerId));
  assert.equal(status, 403);
  assert.equal(body.code, 'EMAIL_NOT_VERIFIED');
  assert.equal(db.visits.length, 0);
});

test('a provider cannot confirm a visit to their own business', async () => {
  const providerId = addProvider();
  const { status } = await confirm(providerId, claimToken(providerId));
  assert.equal(status, 400);
  assert.equal(db.visits.length, 0);
});

test('admin accounts cannot confirm visits', async () => {
  const providerId = addProvider();
  const adminId = addUser({ role: 'admin' });
  const { status } = await confirm(adminId, claimToken(providerId));
  assert.equal(status, 403);
  assert.equal(db.visits.length, 0);
});

test('an expired, forged or non-claim token is rejected', async () => {
  const providerId = addProvider();
  const clientId = addUser();
  const expired = jwt.sign({ purpose: 'visit-claim', pid: providerId, cid: crypto.randomUUID() }, process.env.JWT_SECRET, { expiresIn: -10 });
  const forged = jwt.sign({ purpose: 'visit-claim', pid: providerId, cid: crypto.randomUUID() }, 'not-the-secret');
  const wrongPurpose = loginToken(clientId);
  for (const token of [expired, forged, wrongPurpose]) {
    const { status } = await confirm(clientId, token);
    assert.equal(status, 400);
  }
  assert.equal(db.visits.length, 0);
});

test('each claim can only be used once, even by a different account', async () => {
  const providerId = addProvider();
  const token = claimToken(providerId);
  assert.equal((await confirm(addUser(), token)).status, 201);
  const second = await confirm(addUser(), token);
  assert.equal(second.status, 409);
  assert.match(second.body.error, /already been used/);
  assert.equal(db.visits.length, 1);
});

test('a second visit to the same business within the cooldown is refused', async () => {
  const providerId = addProvider();
  const clientId = addUser();
  assert.equal((await confirm(clientId, claimToken(providerId))).status, 201);
  const again = await confirm(clientId, claimToken(providerId));
  assert.equal(again.status, 409);
  assert.match(again.body.error, /recently/);
  assert.equal(db.visits.length, 1);
});

test('after the cooldown the client can confirm again and counts as returning', async () => {
  const providerId = addProvider();
  const clientId = addUser();
  assert.equal((await confirm(clientId, claimToken(providerId))).status, 201);
  db.visits[0].created_at = hoursAgo(13);
  const again = await confirm(clientId, claimToken(providerId));
  assert.equal(again.status, 201);
  assert.equal(again.body.isNewClient, false);
  assert.equal(db.visits.length, 2);
});

test('a rejected earlier visit does not block or count towards the cooldown', async () => {
  const providerId = addProvider();
  const clientId = addUser();
  assert.equal((await confirm(clientId, claimToken(providerId))).status, 201);
  db.visits[0].status = 'rejected';
  const again = await confirm(clientId, claimToken(providerId));
  assert.equal(again.status, 201);
  assert.equal(again.body.isNewClient, true);
});

// ---------- Soft flags ----------
test('confirming far from the business is flagged but still counted', async () => {
  const providerId = addProvider();
  const clientId = addUser();
  // Swakopmund, roughly 280 km from the Windhoek pin.
  const { status } = await confirm(clientId, claimToken(providerId), { lat: -22.6784, lng: 14.5266 });
  assert.equal(status, 201);
  assert.match(db.visits[0].flag_reason, /km from the business location/);
  assert.ok(db.visits[0].distance_m > 2000);
});

test('confirming near the business is not flagged', async () => {
  const providerId = addProvider();
  const clientId = addUser();
  await confirm(clientId, claimToken(providerId), { lat: WINDHOEK.lat + 0.001, lng: WINDHOEK.lng });
  assert.equal(db.visits[0].flag_reason, null);
});

test('confirming many different businesses within an hour is flagged', async () => {
  const clientId = addUser();
  for (let i = 0; i < 3; i++) {
    assert.equal((await confirm(clientId, claimToken(addProvider()))).status, 201);
  }
  assert.ok(db.visits.every((v) => v.flag_reason === null));
  await confirm(clientId, claimToken(addProvider()));
  assert.match(db.visits[3].flag_reason, /4 different businesses within an hour/);
});

test('the admin is alerted once when the review queue starts, not for every flag', async () => {
  addUser({ role: 'admin' });
  const far = { lat: -22.6784, lng: 14.5266 };
  await confirm(addUser(), claimToken(addProvider()), far);
  await confirm(addUser(), claimToken(addProvider()), far);
  await new Promise((resolve) => setImmediate(resolve)); // alert is fire-and-forget
  assert.equal(alerts.length, 1);

  // Once the queue is cleared, the next flag alerts again.
  db.visits.forEach((v) => { v.reviewed_at = new Date(); });
  await confirm(addUser(), claimToken(addProvider()), far);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(alerts.length, 2);
});
