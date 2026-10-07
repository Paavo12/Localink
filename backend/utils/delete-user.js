// Permanently deletes a user and every row that references them, inside the
// caller's transaction (`client` must be a dedicated pool client that has
// already run BEGIN).
//
// Several tables reference users/provider_profiles WITHOUT ON DELETE CASCADE
// (appointments, reviews, reports, disputes, messages, message_conversations,
// anonymous_comments, quote_requests), so those rows must be removed first,
// in dependency order. Tables that do cascade (services -> blocked_dates,
// payment_requests, subscription_payments, notifications, calendar_tokens,
// push_tokens, verification_documents, quote_recipients, portfolio_items,
// business_hours, profile_views) are cleaned up by the final DELETEs.
async function deleteUserCascade(client, userId) {
  const q = (sql) => client.query(sql, [userId]);

  // Disputes involving the user (as client or provider), and their messages.
  await q(`DELETE FROM dispute_messages
           WHERE user_id = $1
              OR dispute_id IN (SELECT id FROM disputes WHERE client_id = $1 OR provider_id = $1)`);
  // Disputes attached to any of this user's bookings, whichever side filed them.
  await q(`DELETE FROM dispute_messages WHERE dispute_id IN (
             SELECT d.id FROM disputes d JOIN appointments a ON d.booking_id = a.id
             WHERE a.client_id = $1 OR a.provider_id = $1)`);
  await q(`DELETE FROM disputes WHERE client_id = $1 OR provider_id = $1
             OR booking_id IN (SELECT id FROM appointments WHERE client_id = $1 OR provider_id = $1)`);

  // Direct messages and conversations.
  await q(`DELETE FROM messages
           WHERE sender_id = $1 OR receiver_id = $1
              OR conversation_id IN (SELECT id FROM message_conversations WHERE client_id = $1 OR provider_id = $1)
              OR booking_id IN (SELECT id FROM appointments WHERE client_id = $1 OR provider_id = $1)`);
  await q(`DELETE FROM message_conversations
           WHERE client_id = $1 OR provider_id = $1
              OR booking_id IN (SELECT id FROM appointments WHERE client_id = $1 OR provider_id = $1)`);

  // Bookings made by or with the user.
  await q(`DELETE FROM appointments WHERE client_id = $1 OR provider_id = $1`);

  // Reviews written by or about the user, reports filed by or about them.
  await q(`DELETE FROM reviews WHERE client_id = $1 OR provider_id = $1`);
  await q(`DELETE FROM reports WHERE reporter_user_id = $1 OR provider_id = $1`);

  // Provider-only data without cascades.
  await q(`DELETE FROM anonymous_comments WHERE provider_id = $1`);
  await q(`DELETE FROM quote_requests WHERE provider_id = $1`);

  // Profile (cascades services, business_hours, portfolio, profile_views,
  // quote_recipients), then the user (cascades the rest).
  await q(`DELETE FROM provider_profiles WHERE user_id = $1`);
  const result = await q(`DELETE FROM users WHERE id = $1 RETURNING id`);
  return result.rowCount > 0;
}

module.exports = { deleteUserCascade };
