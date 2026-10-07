// In-app notifications (shown in the dashboard's notifications list).
// For real device push, integrate a service like OneSignal or Firebase and
// deliver to the tokens in push_tokens here as well.

const pool = require('../db/pool');

// Previously this returned early unless the user had a row in push_tokens --
// but nothing in the app ever writes push_tokens, so every quote and message
// notification was silently dropped. The in-app notification is now always
// stored. Never throws.
async function sendPushNotification(userId, title, body, data = {}) {
  try {
    await pool.query(
      `INSERT INTO notifications (user_id, title, message, type, is_read)
       VALUES ($1, $2, $3, $4, false)`,
      [userId, title, body, data.type || 'general']
    );
  } catch (err) {
    console.error('Notification error:', err.message);
  }
}

module.exports = { sendPushNotification };
