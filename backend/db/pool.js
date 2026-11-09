const { Pool } = require('pg');

// On Railway, DATABASE_URL is automatically provided.
// On local, set it in .env or use individual variables.
const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  console.error('❌ DATABASE_URL environment variable is missing.');
  console.error('   On Railway, make sure your PostgreSQL service is linked to your backend.');
  console.error('   On local, set DATABASE_URL in your .env file.');
  process.exit(1);
}

const pool = new Pool({
  connectionString: connectionString,
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false,
});

// An idle client losing its connection (e.g. a DB restart on Railway) emits
// 'error' on the pool. Unhandled, that is an uncaught exception.
pool.on('error', (err) => {
  console.error('❌ Idle database client error:', err.message);
});

// ===== CREATE SUBSCRIPTION PAYMENTS TABLE ON STARTUP =====
// Each statement runs independently: previously the whole function was one
// try block, so a single failure (e.g. creating an index on the messages
// table before the shareholder migration had created it, on a fresh
// database) silently skipped every ALTER TABLE after it.
async function initializeTables() {
  const client = await pool.connect();
  const run = async (sql) => {
    try {
      await client.query(sql);
    } catch (err) {
      console.error('❌ Startup migration statement failed:', err.message, '| SQL:', sql.trim().split('\n')[0]);
    }
  };
  try {
    // Create subscription_payments table if it doesn't exist
    await run(`
      CREATE TABLE IF NOT EXISTS subscription_payments (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        user_id UUID REFERENCES users(id) ON DELETE CASCADE,
        invoice_id UUID REFERENCES payment_requests(id),
        amount DECIMAL(10,2) NOT NULL,
        tier VARCHAR(20) NOT NULL,
        payment_date TIMESTAMP DEFAULT NOW(),
        expiry_date DATE,
        status VARCHAR(20) DEFAULT 'active',
        created_at TIMESTAMP DEFAULT NOW()
      )
    `);
    console.log('✅ subscription_payments table ensured');

    // Create index for faster queries
    await run(`
      CREATE INDEX IF NOT EXISTS idx_subscription_payments_user ON subscription_payments(user_id)
    `);
    console.log('✅ subscription_payments index ensured');

    // Performance: index every hot-path foreign key / filter column.
    // Postgres does NOT auto-index foreign keys (unlike some other
    // databases), and only one index existed anywhere in this database
    // before this -- every query filtering or joining on provider_id,
    // client_id, category, etc. was doing a full table scan. All of these
    // are safe, additive, and only help query speed as data grows; they
    // don't change any behavior.
    await run(`CREATE INDEX IF NOT EXISTS idx_services_provider ON services(provider_id)`);
    await run(`CREATE INDEX IF NOT EXISTS idx_provider_profiles_category ON provider_profiles(category)`);
    await run(`CREATE INDEX IF NOT EXISTS idx_provider_profiles_tier ON provider_profiles(subscription_tier)`);
    await run(`CREATE INDEX IF NOT EXISTS idx_appointments_provider ON appointments(provider_id)`);
    await run(`CREATE INDEX IF NOT EXISTS idx_appointments_client ON appointments(client_id)`);
    await run(`CREATE INDEX IF NOT EXISTS idx_appointments_service ON appointments(service_id)`);
    await run(`CREATE INDEX IF NOT EXISTS idx_reviews_provider ON reviews(provider_id)`);
    await run(`CREATE INDEX IF NOT EXISTS idx_business_hours_provider ON business_hours(provider_id)`);
    await run(`CREATE INDEX IF NOT EXISTS idx_portfolio_items_provider ON portfolio_items(provider_id)`);
    await run(`CREATE INDEX IF NOT EXISTS idx_profile_views_provider ON profile_views(provider_id)`);
    await run(`CREATE INDEX IF NOT EXISTS idx_anonymous_comments_provider ON anonymous_comments(provider_id)`);
    await run(`CREATE INDEX IF NOT EXISTS idx_reports_provider ON reports(provider_id)`);
    await run(`CREATE INDEX IF NOT EXISTS idx_payment_requests_user ON payment_requests(user_id)`);
    await run(`CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id)`);
    await run(`CREATE INDEX IF NOT EXISTS idx_quote_recipients_provider ON quote_recipients(provider_id)`);
    await run(`CREATE INDEX IF NOT EXISTS idx_quote_recipients_quote ON quote_recipients(quote_id)`);
    await run(`CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id)`);
    await run(`CREATE INDEX IF NOT EXISTS idx_messages_receiver ON messages(receiver_id)`);
    await run(`CREATE INDEX IF NOT EXISTS idx_message_conversations_client ON message_conversations(client_id)`);
    await run(`CREATE INDEX IF NOT EXISTS idx_message_conversations_provider ON message_conversations(provider_id)`);
    await run(`CREATE INDEX IF NOT EXISTS idx_disputes_client ON disputes(client_id)`);
    await run(`CREATE INDEX IF NOT EXISTS idx_disputes_provider ON disputes(provider_id)`);
    console.log('✅ Performance indexes ensured across all hot-path columns');

    // Real per-date availability: blocked_dates lets a provider block a
    // specific date on a car/room directly, on top of dates already
    // covered by an actual booking. Previously the only availability
    // signal was a single is_available on/off flag for the whole listing.
    await run(`
      CREATE TABLE IF NOT EXISTS blocked_dates (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        service_id UUID REFERENCES services(id) ON DELETE CASCADE,
        date DATE NOT NULL,
        created_at TIMESTAMP DEFAULT NOW(),
        UNIQUE(service_id, date)
      )
    `);
    await run(`CREATE INDEX IF NOT EXISTS idx_blocked_dates_service ON blocked_dates(service_id)`);
    console.log('✅ blocked_dates table ensured');

    // Create calendar_tokens table if it doesn't exist (Google Calendar sync)
    await run(`
      CREATE TABLE IF NOT EXISTS calendar_tokens (
        user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        access_token TEXT NOT NULL,
        refresh_token TEXT,
        token_expiry TIMESTAMP,
        calendar_id VARCHAR(255) DEFAULT 'primary',
        created_at TIMESTAMP DEFAULT NOW(),
        updated_at TIMESTAMP DEFAULT NOW()
      )
    `);
    console.log('✅ calendar_tokens table ensured');

    // Add calendar_event_id column to appointments if missing (links a booking to its synced calendar event)
    await run(`
      ALTER TABLE appointments ADD COLUMN IF NOT EXISTS calendar_event_id VARCHAR(255)
    `);
    console.log('✅ appointments.calendar_event_id column ensured');

    // Add is_available column to services (lets providers mark a room/car/etc.
    // as fully booked or unavailable, separate from is_active which controls
    // whether the service is listed at all)
    await run(`
      ALTER TABLE services ADD COLUMN IF NOT EXISTS is_available BOOLEAN DEFAULT true
    `);
    console.log('✅ services.is_available column ensured');

    // Add other services columns that have only ever existed in schema.sql
    // (used for brand-new databases) but were never added via an actual
    // ALTER TABLE migration -- so any database created before these columns
    // were introduced never got them, causing 'column does not exist'
    // errors (e.g. image_urls, hit when uploading a photo for a car/room).
    await run(`ALTER TABLE services ADD COLUMN IF NOT EXISTS image_urls TEXT[]`);
    await run(`ALTER TABLE services ADD COLUMN IF NOT EXISTS is_active BOOLEAN DEFAULT true`);
    await run(`ALTER TABLE services ADD COLUMN IF NOT EXISTS description TEXT`);
    console.log('✅ services.image_urls / is_active / description columns ensured');

    // Structured specs (transmission/seats/fuel type for cars, bedrooms/
    // beds/guests for accommodation) and amenities (WiFi, Parking, Pool,
    // etc.) -- previously cars and rooms only had a free-text description,
    // with no structured fields a client could filter or scan quickly.
    await run(`ALTER TABLE services ADD COLUMN IF NOT EXISTS specs JSONB DEFAULT '{}'::jsonb`);
    await run(`ALTER TABLE services ADD COLUMN IF NOT EXISTS amenities TEXT[] DEFAULT '{}'`);
    console.log('✅ services.specs / amenities columns ensured');

    // Forgot-password flow: a single-use, expiring reset token. Only the
    // SHA-256 hash of the token is stored (like a password), so a database
    // leak alone can't be used to reset anyone's account.
    await run(`ALTER TABLE users ADD COLUMN IF NOT EXISTS password_reset_token_hash TEXT`);
    await run(`ALTER TABLE users ADD COLUMN IF NOT EXISTS password_reset_expires TIMESTAMP`);
    console.log('✅ users.password_reset_token_hash / password_reset_expires columns ensured');

    // Same class of bug, swept across every other table with nullable/
    // defaulted columns that may have been added to schema.sql after the
    // live database was first created. All of these are safe no-ops if the
    // column already exists.
    await run(`ALTER TABLE provider_profiles ADD COLUMN IF NOT EXISTS cover_image_url TEXT`);
    await run(`ALTER TABLE provider_profiles ADD COLUMN IF NOT EXISTS whatsapp_number VARCHAR(50)`);
    await run(`ALTER TABLE provider_profiles ADD COLUMN IF NOT EXISTS lat DOUBLE PRECISION`);
    await run(`ALTER TABLE provider_profiles ADD COLUMN IF NOT EXISTS lng DOUBLE PRECISION`);
    await run(`ALTER TABLE provider_profiles ADD COLUMN IF NOT EXISTS is_verified BOOLEAN DEFAULT false`);
    await run(`ALTER TABLE provider_profiles ADD COLUMN IF NOT EXISTS subscription_tier VARCHAR(20) DEFAULT 'basic'`);
    await run(`ALTER TABLE provider_profiles ADD COLUMN IF NOT EXISTS subscription_end DATE`);
    await run(`ALTER TABLE provider_profiles ADD COLUMN IF NOT EXISTS boosted_until TIMESTAMP`);
    await run(`ALTER TABLE provider_profiles ADD COLUMN IF NOT EXISTS owner_photo_url TEXT`);
    await run(`ALTER TABLE provider_profiles ADD COLUMN IF NOT EXISTS financial_specialization VARCHAR(50)`);

    await run(`ALTER TABLE business_hours ADD COLUMN IF NOT EXISTS created_at TIMESTAMP DEFAULT NOW()`);

    // reviews.response / responded_at back the review-reply feature (a
    // provider replying publicly to a review) -- these were never added
    // via a live migration either, so replying would hit this exact same
    // error until now.
    await run(`ALTER TABLE reviews ADD COLUMN IF NOT EXISTS response TEXT`);
    await run(`ALTER TABLE reviews ADD COLUMN IF NOT EXISTS responded_at TIMESTAMP`);
    await run(`ALTER TABLE reviews ADD COLUMN IF NOT EXISTS is_anonymous BOOLEAN DEFAULT false`);

    await run(`ALTER TABLE anonymous_comments ADD COLUMN IF NOT EXISTS sentiment VARCHAR(20)`);

    await run(`ALTER TABLE payment_requests ADD COLUMN IF NOT EXISTS proof_image_url TEXT`);
    await run(`ALTER TABLE payment_requests ADD COLUMN IF NOT EXISTS admin_notes TEXT`);
    await run(`ALTER TABLE payment_requests ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP DEFAULT NOW()`);

    await run(`ALTER TABLE portfolio_items ADD COLUMN IF NOT EXISTS sort_order INT DEFAULT 0`);

    console.log('✅ Defensive column sweep complete across provider_profiles, business_hours, reviews, anonymous_comments, payment_requests, portfolio_items');

    // Add service_type column to quote_requests (this was already being
    // inserted into by quotes.js but the column never actually existed,
    // so every quote request was failing with a 500 error)
    await run(`
      ALTER TABLE quote_requests ADD COLUMN IF NOT EXISTS service_type VARCHAR(255)
    `);
    console.log('✅ quote_requests.service_type column ensured');

    // Create quote_recipients table if it doesn't exist (broadcast quote
    // requests: one quote_requests row can fan out to many providers)
    await run(`
      CREATE TABLE IF NOT EXISTS quote_recipients (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        quote_id UUID REFERENCES quote_requests(id) ON DELETE CASCADE,
        provider_id UUID REFERENCES provider_profiles(user_id) ON DELETE CASCADE,
        priority_rank INT DEFAULT 0,
        is_read BOOLEAN DEFAULT false,
        notified_at TIMESTAMP DEFAULT NOW()
      )
    `);
    console.log('✅ quote_recipients table ensured');

    // Add conversation_id column to messages (messages.js has always
    // inserted into this column, but it never actually existed on the
    // table -- every message send was failing with a DB error).
    await run(`
      ALTER TABLE messages ADD COLUMN IF NOT EXISTS conversation_id UUID
    `);
    console.log('✅ messages.conversation_id column ensured');

    // business_hours upserts (POST /api/dashboard/hours) use
    // ON CONFLICT (provider_id, day_of_week), which errors unless this unique
    // constraint exists. It was only ever added by manual one-off scripts, so a
    // fresh database could not save business hours at all.
    await run(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'unique_provider_day') THEN
          ALTER TABLE business_hours ADD CONSTRAINT unique_provider_day UNIQUE (provider_id, day_of_week);
        END IF;
      END $$;
    `);

    // One conversation per client/provider pair (the start-conversation
    // endpoint relies on this to avoid duplicates under concurrent clicks).
    // If duplicates already exist this logs an error and is skipped.
    await run(`CREATE UNIQUE INDEX IF NOT EXISTS uniq_message_conversations_pair ON message_conversations(client_id, provider_id)`);

    // A provider's invoice is approved at most once into subscription_payments.
    await run(`CREATE UNIQUE INDEX IF NOT EXISTS uniq_subscription_payments_invoice ON subscription_payments(invoice_id) WHERE invoice_id IS NOT NULL`);

    // Hot-path lookups not covered above.
    await run(`CREATE INDEX IF NOT EXISTS idx_subscription_payments_created ON subscription_payments(created_at)`);
    await run(`CREATE INDEX IF NOT EXISTS idx_reviews_client ON reviews(client_id)`);
    await run(`CREATE INDEX IF NOT EXISTS idx_appointments_service_time ON appointments(service_id, start_time)`);
    await run(`CREATE INDEX IF NOT EXISTS idx_dispute_messages_dispute ON dispute_messages(dispute_id)`);

    // Email verification. Only the SHA-256 hash of the emailed token is
    // stored, same as password reset. Existing accounts start unverified;
    // nothing blocks login on this -- it gates confirming client visits.
    await run(`ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified BOOLEAN DEFAULT false`);
    await run(`ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verify_token_hash TEXT`);
    await run(`ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verify_expires TIMESTAMP`);
    console.log('✅ users email verification columns ensured');

    // Client Tracking & Verification. The QR secret lives in its own table,
    // not on provider_profiles, so no existing SELECT * / pp.* query can
    // ever leak it to the public (anyone holding it could mint valid codes).
    await run(`
      CREATE TABLE IF NOT EXISTS visit_qr_secrets (
        provider_id UUID PRIMARY KEY REFERENCES provider_profiles(user_id) ON DELETE CASCADE,
        secret TEXT NOT NULL,
        created_at TIMESTAMP DEFAULT NOW()
      )
    `);
    await run(`
      CREATE TABLE IF NOT EXISTS client_visits (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        provider_id UUID NOT NULL REFERENCES provider_profiles(user_id) ON DELETE CASCADE,
        client_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        claim_id UUID NOT NULL UNIQUE,
        status VARCHAR(20) NOT NULL DEFAULT 'verified' CHECK (status IN ('verified', 'rejected')),
        distance_m INT,
        flag_reason TEXT,
        reviewed_at TIMESTAMPTZ,
        ip_address VARCHAR(64),
        created_at TIMESTAMPTZ DEFAULT NOW()
      )
    `);
    await run(`CREATE INDEX IF NOT EXISTS idx_client_visits_provider_created ON client_visits(provider_id, created_at)`);
    await run(`CREATE INDEX IF NOT EXISTS idx_client_visits_client_created ON client_visits(client_id, created_at)`);
    await run(`CREATE INDEX IF NOT EXISTS idx_client_visits_flagged ON client_visits(created_at) WHERE flag_reason IS NOT NULL AND reviewed_at IS NULL`);
    console.log('✅ visit_qr_secrets / client_visits tables ensured');

  } catch (err) {
    console.error('❌ Failed to initialize tables:', err.message);
  } finally {
    client.release();
  }
}

// Startup migrations, run in order (non-blocking for the HTTP server).
// The shareholder-features migration creates banners, disputes, messages,
// message_conversations, newsletter_subscribers, push_tokens,
// verification_documents, etc. It must finish BEFORE initializeTables(),
// which creates indexes on several of those tables -- the two used to run
// concurrently, so on a fresh database the index creation raced ahead and
// failed. Both are idempotent, so they are safe to run on every boot.
// Skipped when a one-off script sets SKIP_STARTUP_MIGRATIONS=1.
const migrateShareholderFeatures = require('../migrations/add-shareholder-features');
pool.ready = process.env.SKIP_STARTUP_MIGRATIONS === '1'
  ? Promise.resolve()
  : migrateShareholderFeatures(pool)
      .catch(() => {}) // errors already logged inside
      .then(() => initializeTables())
      .catch((err) => console.error('❌ Startup migrations failed:', err.message));

// Test the connection
pool.connect((err, client, release) => {
  if (err) {
    console.error('❌ Database connection failed:', err.message);
  } else {
    console.log('✅ Database connected successfully');
    release();
  }
});

module.exports = pool;