const express = require('express');
const cors = require('cors');
const path = require('path');
const rateLimit = require('express-rate-limit');

require('dotenv').config();

console.log('Starting server...');
console.log('NODE_ENV:', process.env.NODE_ENV);
console.log('PORT from env:', process.env.PORT);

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

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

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
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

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

// Fallback – SPA
app.get('*', (req, res) => {
  res.sendFile(path.join(frontendPath, 'index.html'));
});

// Global error handler
app.use((err, req, res, next) => {
  // Multer file-filter rejections (e.g. "Only images are allowed", file too
  // large) land here as a generic error. Recognize them and return the
  // actual reason with a proper 400, instead of a confusing generic 500 --
  // this is what's uploading a photo, so the person needs to know *why*
  // their file was rejected, not just that "something went wrong".
  if (err && (err.name === 'MulterError' || /only images are allowed/i.test(err.message || ''))) {
    console.warn('File upload rejected:', err.message);
    return res.status(400).json({ error: err.message || 'Invalid file upload' });
  }
  console.error('Unhandled error in request:', err);
  res.status(500).json({ error: 'Internal server error' });
});

// ----- Start Server -----
const PORT = process.env.PORT || 5000;
const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`✅ Server running on http://0.0.0.0:${PORT}`);
});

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