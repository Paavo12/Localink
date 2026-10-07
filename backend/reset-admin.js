// reset-admin.js -- create or reset the admin account.
// Usage: ADMIN_EMAIL=you@example.com ADMIN_PASSWORD='a-strong-password' node backend/reset-admin.js
require('dotenv').config({ path: require('path').join(__dirname, '../.env') });
process.env.SKIP_STARTUP_MIGRATIONS = '1';
const bcrypt = require('bcrypt');
const pool = require('./db/pool');

async function resetAdmin() {
  // No hard-coded fallback password: the old default ('Admin123!') was
  // public in this repository, and the script printed the password to the
  // console/deploy logs.
  const adminEmail = process.env.ADMIN_EMAIL;
  const adminPassword = process.env.ADMIN_PASSWORD;
  const adminFullName = 'Super Admin';

  if (!adminEmail || !adminPassword || adminPassword.length < 12) {
    console.error('❌ Set ADMIN_EMAIL and ADMIN_PASSWORD (at least 12 characters) before running this script.');
    await pool.end();
    process.exit(1);
  }

  try {
    const hashedPassword = await bcrypt.hash(adminPassword, 10);
    await pool.query(
      `INSERT INTO users (email, password_hash, full_name, role, is_active)
       VALUES ($1, $2, $3, 'admin', true)
       ON CONFLICT (email) DO UPDATE SET password_hash = $2, full_name = $3, role = 'admin', is_active = true`,
      [adminEmail, hashedPassword, adminFullName]
    );
    console.log(`✅ Admin user created/updated: ${adminEmail}`);
    console.log(`\nYou can now log in at /admin.html`);
  } catch (err) {
    console.error('❌ Error:', err.message);
  } finally {
    await pool.end();
  }
}

resetAdmin();
