// init-db.js -- create the base schema on a brand-new, empty database.
// Usage: DATABASE_URL=... node backend/init-db.js
// (The server adds the remaining tables/columns itself on startup.)
require('dotenv').config({ path: require('path').join(__dirname, '../.env') });
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');

// Previously this read DB_HOST/DB_USER/... which nothing else uses -- the
// app (and Railway) use DATABASE_URL.
if (!process.env.DATABASE_URL) {
  console.error('❌ DATABASE_URL is not set.');
  process.exit(1);
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false,
});

async function initDb() {
  const sql = fs.readFileSync(path.join(__dirname, 'sql', 'schema.sql'), 'utf8');
  try {
    await pool.query(sql);
    console.log('✅ Tables created successfully!');
  } catch (err) {
    console.error('❌ Error:', err.message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

initDb();
