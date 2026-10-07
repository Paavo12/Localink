// backend/clear-data.js
require('dotenv').config({ path: require('path').join(__dirname, '../.env') });

// DESTRUCTIVE: deletes every client, provider, booking, review and quote.
// Requires an explicit confirmation flag so it can't be run by accident
// (e.g. against the production DATABASE_URL in .env).
if (!process.argv.includes('--yes-delete-all-data')) {
  console.error('Refusing to run: this deletes ALL clients, providers and their data.');
  console.error('Re-run with:  node backend/clear-data.js --yes-delete-all-data');
  process.exit(1);
}

process.env.SKIP_STARTUP_MIGRATIONS = '1';
const pool = require('./db/pool');

async function clearData() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    
    // Tables that reference appointments / users without ON DELETE CASCADE.
    for (const table of ['dispute_messages', 'disputes', 'messages', 'message_conversations']) {
      console.log(`Deleting ${table}...`);
      await client.query(`DELETE FROM ${table}`);
    }

    console.log('Deleting appointments...');
    await client.query('DELETE FROM appointments');
    
    console.log('Deleting quote requests...');
    await client.query('DELETE FROM quote_requests');
    
    console.log('Deleting reviews...');
    await client.query('DELETE FROM reviews');
    
    console.log('Deleting anonymous comments...');
    await client.query('DELETE FROM anonymous_comments');
    
    console.log('Deleting reports...');
    await client.query('DELETE FROM reports');
    
    console.log('Deleting profile views...');
    await client.query('DELETE FROM profile_views');
    
    console.log('Deleting business hours...');
    await client.query('DELETE FROM business_hours');
    
    console.log('Deleting services...');
    await client.query('DELETE FROM services');
    
    console.log('Deleting provider profiles...');
    await client.query('DELETE FROM provider_profiles');
    
    console.log('Deleting clients (role = client)...');
    await client.query(`DELETE FROM users WHERE role = 'client'`);
    
    console.log('Deleting providers (role = provider)...');
    await client.query(`DELETE FROM users WHERE role = 'provider'`);
    
    await client.query('COMMIT');
    console.log('✅ All clients, providers, and related data deleted. Admin users remain.');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('❌ Error clearing data:', err.message);
  } finally {
    client.release();
    pool.end();
  }
}

clearData();