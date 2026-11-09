const express = require('express');
const cors = require('cors');
const path = require('path');
const rateLimit = require('express-rate-limit');

require('dotenv').config();

console.log('Starting server...');
console.log('NODE_ENV:', process.env.NODE_ENV);
console.log('PORT from env:', process.env.PORT);

// Fail fast on a missing JWT secret. Without it, jwt.sign() throws on every
// login and jwt.verify() rejects every token, so the site looks "up" but
// nobody can log in.
if (!process.env.JWT_SECRET) {
  console.error('❌ JWT_SECRET environment variable is missing. Refusing to start.');
  process.exit(1);
}

// Global safety net: Node.js (v15+) terminates the ENTIRE process on any
// uncaught exception or unhandled promise rejection by default. With this
// much async code across the app (notifications, email, Cloudinary
// uploads, etc.), a single unguarded rejection anywhere -- even in code
// that isn't directly part of a request -- would silently kill the whole
// server. This is almost certainly why Railway shows "Deployment
// successful" (the server did start fine) followed by a "Deploy Crashed"
// email sometime later (something threw, unhandled, during normal
// operation, and Node exited).
// These handlers don't fix whatever specific bug throws -- they log it
// clearly so it's actually diagnosable next time, and keep the server
// running instead of taking the whole site down for one bad async call.
process.on('uncaughtException', (err) => {
  console.error('❌ UNCAUGHT EXCEPTION (server stayed up):', err);
});
process.on('unhandledRejection', (reason) => {
  console.error('❌ UNHANDLED PROMISE REJECTION (server stayed up):', reason);
});

const app = express();

// ===== FIX: Trust proxy (for Railway) =====
app.set('trust proxy', 1);

// ----- Rate Limiting -----
// General API limiter. Raised from 100 -> 300 per window: a single admin
// dashboard load alone fires ~9 parallel requests, so 100/15min was easy
// to exhaust with completely normal usage (a few page reloads), which then
// blocked every API call -- including login -- for the rest of the window.
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  // express-rate-limit's default handler responds with plain text, which
  // crashes any frontend code that assumes every API response is JSON
  // (that's what caused "Unexpected token 'T', "Too many r"... is not
  // valid JSON"). Return JSON instead so the frontend can show a normal
  // error message.
  handler: (req, res) => {
    res.status(429).json({ error: 'Too many requests. Please wait a few minutes and try again.' });
  },
});
app.use('/api/', limiter);

// Separate, more generous limiter specifically for login/register, so a
// locked-out admin isn't blocked by unrelated traffic elsewhere on the site,
// while still guarding against brute-force password guessing.
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => {
    res.status(429).json({ error: 'Too many login attempts. Please wait a few minutes and try again.' });
  },
});
app.use('/api/auth/login', authLimiter);
app.use('/api/auth/register', authLimiter);
app.use('/api/auth/register-provider', authLimiter);
app.use('/api/auth/forgot-password', authLimiter);
app.use('/api/auth/reset-password', authLimiter);
app.use('/api/auth/verify-email', authLimiter);
app.use('/api/auth/resend-verification', authLimiter);

// Public, unauthenticated write endpoints (quote requests fan out to every
// provider in a category; anonymous comments and newsletter sign-ups need
// no account). A tighter limit keeps a single IP from spamming them.
const publicWriteLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => {
    res.status(429).json({ error: 'Too many submissions. Please try again later.' });
  },
});
app.post('/api/quotes', publicWriteLimiter);
app.post('/api/quotes/broadcast', publicWriteLimiter);
app.post('/api/businesses/:id/comment', publicWriteLimiter);
app.post('/api/newsletter/subscribe', publicWriteLimiter);

// Visit check-ins. Looser than publicWriteLimiter: many customers of one
// business can share its Wi-Fi (one IP), but one IP claiming dozens of
// check-ins in 15 minutes is not normal use.
const visitLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => {
    res.status(429).json({ error: 'Too many check-in attempts. Please try again later.' });
  },
});
app.post('/api/visits/claim', visitLimiter);
app.post('/api/visits/confirm', visitLimiter);

// ----- CORS -----
const allowedOrigins = process.env.ALLOWED_ORIGINS
  ? process.env.ALLOWED_ORIGINS.split(',')
  : null;

app.use(cors({
  origin: (origin, callback) => {
    if (!origin) return callback(null, true);
    if (allowedOrigins) {
      if (allowedOrigins.includes(origin)) {
        callback(null, true);
      } else {
        callback(new Error('Not allowed by CORS'));
      }
    } else {
      callback(null, true);
    }
  },
  credentials: true,
}));

app.use(express.json({ limit: '100kb' }));
app.use(express.urlencoded({ extended: true, limit: '100kb' }));

// Basic security headers (no extra dependency needed).
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  if (process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});

// Enforce HTTPS in production. Railway terminates TLS at its proxy and
// passes the original scheme in X-Forwarded-Proto. /health is exempt so
// internal health checks over plain HTTP keep working.
if (process.env.NODE_ENV === 'production') {
  app.use((req, res, next) => {
    if (req.path === '/health' || req.secure) return next();
    if (req.headers['x-forwarded-proto'] === 'http') {
      return res.redirect(301, `https://${req.headers.host}${req.originalUrl}`);
    }
    next();
  });
}

// Prevent caching of HTML files
app.use((req, res, next) => {
  if (req.path.endsWith('.html') || req.path === '/') {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
  }
  next();
});

// Static folders
const frontendPath = path.join(__dirname, '../frontend');
console.log(`Serving static files from: ${frontendPath}`);
app.use(express.static(frontendPath));

// Health check
app.get('/health', (req, res) => res.status(200).send('OK'));

// ----- Routes -----
const routes = [
  { path: './routes/auth', mount: '/api/auth' },
  { path: './routes/admin', mount: '/api/admin' },
  { path: './routes/bookings', mount: '/api/bookings' },
  { path: './routes/businesses', mount: '/api/businesses' },
  { path: './routes/dashboard', mount: '/api/dashboard' },
  { path: './routes/quotes', mount: '/api/quotes' },
  { path: './routes/reviews', mount: '/api/reviews' },
  { path: './routes/services', mount: '/api/services' },
  { path: './routes/subscriptions', mount: '/api/subscriptions' },
  { path: './routes/payments', mount: '/api/payments' },
  { path: './routes/upload', mount: '/api/upload' },
  // NEW ROUTES:
  { path: './routes/banners', mount: '/api/banners' },
  { path: './routes/newsletter', mount: '/api/newsletter' },
  { path: './routes/disputes', mount: '/api/disputes' },
  { path: './routes/messages', mount: '/api/messages' },
  { path: './routes/calendar-auth', mount: '/api/calendar' },
  { path: './routes/visits', mount: '/api/visits' },
];

routes.forEach(({ path: routePath, mount }) => {
  try {
    console.log(`Loading ${mount} from ${routePath}...`);
    const router = require(routePath);
    app.use(mount, router);
    console.log(`✓ ${mount} loaded`);
  } catch (err) {
    console.error(`❌ Failed to load ${mount}:`, err.message);
  }
});

// Unknown API routes must return a JSON 404. Without this, the SPA fallback
// below answered GET /api/<typo> with index.html and a 200, which the
// frontend then failed to parse as JSON.
app.use('/api', (req, res) => {
  res.status(404).json({ error: 'Not found' });
});

// robots.txt / sitemap.xml, built from the request's own origin so they're
// correct on the Railway URL and on a custom domain without extra config.
const PUBLIC_PAGES = [
  'index.html', 'search.html', 'accommodation.html', 'pricing.html', 'about.html',
  'how-it-works.html', 'contact.html', 'register-provider.html', 'terms.html', 'privacy.html',
];
const siteOrigin = (req) => (process.env.FRONTEND_URL || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');

app.get('/robots.txt', (req, res) => {
  res.type('text/plain').send([
    'User-agent: *',
    'Disallow: /api/',
    ...['admin', 'dashboard', 'checkout', 'messages', 'my-bookings', 'my-invoices', 'reset-password',
      'verify-email', 'verify-visit', 'checkin-display']
      .map((page) => `Disallow: /${page}.html`),
    `Sitemap: ${siteOrigin(req)}/sitemap.xml`,
  ].join('\n') + '\n');
});

app.get('/sitemap.xml', (req, res) => {
  const origin = siteOrigin(req);
  const urls = PUBLIC_PAGES.map((page) =>
    `  <url><loc>${origin}/${page === 'index.html' ? '' : page}</loc></url>`);
  res.type('application/xml').send([
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls,
    '</urlset>',
  ].join('\n') + '\n');
});

// Unknown pages get a real 404 page. The old SPA-style fallback answered
// every mistyped URL with the homepage and a 200, so broken links were
// invisible and search engines indexed duplicates of the homepage.
app.use((req, res) => {
  res.status(404).sendFile(path.join(frontendPath, '404.html'));
});

// Global error handler
app.use((err, req, res, next) => {
  // Multer file-filter rejections (e.g. "Only images are allowed", file too
  // large) land here as a generic error. Recognize them and return the
  // actual reason with a proper 400, instead of a confusing generic 500 --
  // this is what's uploading a photo, so the person needs to know *why*
  // their file was rejected, not just that "something went wrong".
  // (The regex previously looked for "only images are allowed", which never
  // matched upload.js's actual message "Only image files are allowed", so
  // every rejected file still came back as a generic 500.)
  if (err && (err.name === 'MulterError' || err.isUploadRejection)) {
    console.warn('File upload rejected:', err.message);
    return res.status(400).json({ error: err.message || 'Invalid file upload' });
  }
  if (err && err.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Request body too large' });
  }
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid JSON body' });
  }
  if (err && err.message === 'Not allowed by CORS') {
    return res.status(403).json({ error: 'Origin not allowed' });
  }
  // Malformed UUID passed to a query (Postgres 22P02) -- a bad id, not a server fault.
  if (err && err.code === '22P02') {
    return res.status(400).json({ error: 'Invalid id' });
  }
  console.error('Unhandled error in request:', err);
  if (res.headersSent) return next(err);
  res.status(500).json({ error: 'Internal server error' });
});

// ----- Start Server -----
const PORT = process.env.PORT || 5000;
const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`✅ Server running on http://0.0.0.0:${PORT}`);
});

// ----- Subscription expiry -----
// Nothing ever downgraded a provider whose paid month ran out: one approved
// invoice meant Verified/Premium (badge, ranking, service limits) forever.
// Downgrade expired paid tiers to basic once at startup and then hourly.
// Profiles with no subscription_end (tier set manually by an admin) are left alone.
async function expireSubscriptions() {
  try {
    const pool = require('./db/pool');
    await pool.ready;
    const result = await pool.query(
      `UPDATE provider_profiles SET subscription_tier = 'basic'
       WHERE subscription_tier <> 'basic' AND subscription_end IS NOT NULL AND subscription_end < CURRENT_DATE`
    );
    if (result.rowCount > 0) console.log(`⏳ Downgraded ${result.rowCount} expired subscription(s) to basic`);
  } catch (err) {
    console.error('Subscription expiry job failed:', err.message);
  }
}
expireSubscriptions();
setInterval(expireSubscriptions, 60 * 60 * 1000).unref();

// Graceful shutdown
// NOTE on the SIGTERM/'npm error signal SIGTERM' log you may see on Railway:
// server.close(callback) does NOT fire its callback until every open
// connection closes on its own -- including idle keep-alive HTTP
// connections, which can sit open indefinitely. If that happens during a
// redeploy, this handler used to hang, Railway would eventually force-kill
// the container after its grace period expired, and THAT forced kill is
// what showed up as "npm error signal SIGTERM" -- not an application crash.
// Fixed by (1) proactively closing idle connections instead of waiting on
// them, and (2) a hard timeout that guarantees we call process.exit()
// ourselves well before Railway's own grace period runs out.
function gracefulShutdown(signal) {
  console.log(`${signal} received, closing server...`);

  // Safety net: no matter what happens above, force-exit after 8s so we
  // never hang past Railway's shutdown grace period and get force-killed.
  const forceExitTimer = setTimeout(() => {
    console.warn('Graceful shutdown did not complete in time, forcing exit.');
    process.exit(0);
  }, 8000);
  forceExitTimer.unref();

  // Stop accepting new connections, and proactively close any idle/open
  // ones instead of waiting for them to close on their own.
  server.close(() => {
    console.log('HTTP server closed');
    try {
      const pool = require('./db/pool');
      pool.end(() => {
        console.log('Database pool closed');
        clearTimeout(forceExitTimer);
        process.exit(0);
      });
    } catch (err) {
      console.error('Error closing database pool:', err);
      clearTimeout(forceExitTimer);
      process.exit(0);
    }
  });

  // Node 18.2+: immediately close idle keep-alive connections so
  // server.close()'s callback above doesn't wait on them.
  if (typeof server.closeIdleConnections === 'function') {
    server.closeIdleConnections();
  }
  // Give active in-flight requests a moment to finish, then force-close
  // anything still open so we don't wait indefinitely on lingering sockets.
  if (typeof server.closeAllConnections === 'function') {
    setTimeout(() => server.closeAllConnections(), 3000).unref();
  }
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));