// send-verification-emails.js -- email a confirm-your-email link to accounts
// created before email verification existed, so customers aren't stopped at
// the counter the first time they scan a check-in QR code.
//
// Dry run by default: lists who would be emailed and sends nothing.
//   node backend/send-verification-emails.js
//   node backend/send-verification-emails.js --send --limit=400
//
// Gmail caps sending (about 500/day on a normal account), so use --limit and
// run it again the next day. Anyone who already has an unexpired link is
// skipped, so re-running never emails the same person twice in a week.
// BASE_URL overrides the site address used in the links.
require('dotenv').config({ path: require('path').join(__dirname, '../.env') });
process.env.SKIP_STARTUP_MIGRATIONS = '1';
const crypto = require('crypto');
const pool = require('./db/pool');
const { sendVerificationEmail, getTransporter } = require('./utils/email');

const LINK_TTL_DAYS = 7;
const DELAY_MS = 1500;

const args = process.argv.slice(2);
const send = args.includes('--send');
const limitArg = args.find((a) => a.startsWith('--limit='));
const limit = limitArg ? parseInt(limitArg.split('=')[1], 10) : null;
const baseUrl = (process.env.BASE_URL || 'https://locallink.com.na').replace(/\/+$/, '');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  if (limitArg && !(limit > 0)) {
    console.error('❌ --limit must be a positive number');
    process.exitCode = 1;
    return;
  }

  // Admins can't confirm visits, so they don't need this.
  const result = await pool.query(
    `SELECT id, email, full_name FROM users
     WHERE is_active = true AND role <> 'admin'
       AND COALESCE(email_verified, false) = false
       AND (email_verify_expires IS NULL OR email_verify_expires < NOW())
     ORDER BY created_at
     ${limit ? 'LIMIT $1' : ''}`,
    limit ? [limit] : []
  );
  const users = result.rows;

  console.log(`Links will point to: ${baseUrl}`);
  console.log(`${users.length} unverified account(s)${limit ? ` (limit ${limit})` : ''}.`);
  if (!send) {
    users.forEach((u) => console.log(`  - ${u.email}`));
    console.log('\nDry run: nothing was sent. Add --send to email them.');
    return;
  }

  let sent = 0;
  let failed = 0;
  for (const user of users) {
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const expires = new Date(Date.now() + LINK_TTL_DAYS * 24 * 60 * 60 * 1000);
    await pool.query(
      'UPDATE users SET email_verify_token_hash = $1, email_verify_expires = $2 WHERE id = $3',
      [tokenHash, expires, user.id]
    );
    const ok = await sendVerificationEmail(
      user.email,
      user.full_name,
      `${baseUrl}/verify-email.html?token=${rawToken}`,
      { expiresText: `${LINK_TTL_DAYS} days`, existingUser: true }
    );
    if (ok) {
      sent++;
    } else {
      failed++;
      // Clear the token so the next run picks this person up again.
      await pool.query(
        'UPDATE users SET email_verify_token_hash = NULL, email_verify_expires = NULL WHERE id = $1',
        [user.id]
      );
    }
    await sleep(DELAY_MS);
  }
  console.log(`\n✅ Sent ${sent}, failed ${failed}.`);
  if (failed) process.exitCode = 1;
}

main()
  .catch((err) => {
    console.error('❌ Error:', err.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    getTransporter().close();
    await pool.end();
  });
