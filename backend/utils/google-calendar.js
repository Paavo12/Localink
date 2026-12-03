const { google } = require('googleapis');
const jwt = require('jsonwebtoken');
const OAuth2 = google.auth.OAuth2;

// A fresh OAuth2 client per call. The previous version shared ONE
// module-level client and called setCredentials() on it for each request,
// so two bookings for different providers processed concurrently could
// create an event (with the client's name and email) in the wrong
// provider's Google Calendar.
function createClient(tokens) {
  const client = new OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.GOOGLE_REDIRECT_URI
  );
  if (tokens) client.setCredentials(tokens);
  return client;
}

// The OAuth `state` parameter is a short-lived signed token, not the raw user
// id. With a raw id, anyone could complete Google's consent screen with their
// OWN Google account and state=<victim id>, binding their calendar to the
// victim's provider account and receiving every future booking's client
// details.
function createState(userId) {
  return jwt.sign({ id: userId, purpose: 'calendar-connect' }, process.env.JWT_SECRET, { expiresIn: '10m' });
}

function verifyState(state) {
  try {
    const payload = jwt.verify(state, process.env.JWT_SECRET);
    return payload.purpose === 'calendar-connect' ? payload.id : null;
  } catch (e) {
    return null;
  }
}

// Generate auth URL for user to connect their calendar. Only event access is
// requested (the full `calendar` scope also grants deleting whole calendars
// and changing sharing settings, which this app never needs).
function getAuthUrl(userId) {
  return createClient().generateAuthUrl({
    access_type: 'offline',
    scope: ['https://www.googleapis.com/auth/calendar.events'],
    state: createState(userId),
    prompt: 'consent',
  });
}

// Exchange code for tokens
async function getTokensFromCode(code) {
  const { tokens } = await createClient().getToken(code);
  return tokens;
}

// Create calendar event
async function createCalendarEvent(tokens, eventDetails) {
  try {
    const calendar = google.calendar({ version: 'v3', auth: createClient(tokens) });

    const event = {
      summary: eventDetails.title || 'LocalLink Booking',
      description: eventDetails.description || 'Booking from LocalLink',
      start: {
        dateTime: new Date(eventDetails.startTime).toISOString(),
        timeZone: 'Africa/Windhoek',
      },
      end: {
        dateTime: new Date(eventDetails.endTime).toISOString(),
        timeZone: 'Africa/Windhoek',
      },
      location: eventDetails.location || '',
      attendees: eventDetails.attendees || [],
      reminders: {
        useDefault: false,
        overrides: [
          { method: 'email', minutes: 24 * 60 },
          { method: 'popup', minutes: 30 },
        ],
      },
    };

    const result = await calendar.events.insert({
      calendarId: 'primary',
      resource: event,
      sendUpdates: 'all',
    });

    return result.data;
  } catch (error) {
    console.error('Google Calendar error:', error.message);
    throw error;
  }
}

// Delete an event
async function deleteCalendarEvent(tokens, eventId) {
  try {
    const calendar = google.calendar({ version: 'v3', auth: createClient(tokens) });

    await calendar.events.delete({
      calendarId: 'primary',
      eventId: eventId,
      sendUpdates: 'all',
    });

    return { success: true };
  } catch (error) {
    console.error('Delete Calendar error:', error.message);
    throw error;
  }
}

// ----- Booking helpers (shared by bookings.js and dashboard.js) -----

async function getUserCalendarTokens(userId) {
  const pool = require('../db/pool');
  const result = await pool.query(
    'SELECT access_token, refresh_token, token_expiry FROM calendar_tokens WHERE user_id = $1',
    [userId]
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    access_token: row.access_token,
    refresh_token: row.refresh_token,
    expiry_date: row.token_expiry ? new Date(row.token_expiry).getTime() : undefined,
  };
}

// If a booking is cancelled, remove the corresponding calendar event (if one
// was created). Never throws.
async function cancelBookingCalendarEvent(booking) {
  try {
    if (!booking || !booking.calendar_event_id) return;
    const tokens = await getUserCalendarTokens(booking.provider_id);
    if (!tokens) return;
    await deleteCalendarEvent(tokens, booking.calendar_event_id);
  } catch (error) {
    console.error('Failed to delete calendar event:', error.message);
  }
}

module.exports = {
  getAuthUrl,
  verifyState,
  getTokensFromCode,
  createCalendarEvent,
  deleteCalendarEvent,
  getUserCalendarTokens,
  cancelBookingCalendarEvent,
};
