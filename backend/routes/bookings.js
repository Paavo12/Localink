const express = require('express');
const { authenticateToken } = require('../middleware/auth');
const pool = require('../db/pool');
const { sendBookingNotification, baseUrlFrom } = require('../utils/email');
const { body, validationResult } = require('express-validator');
const { sendPushNotification } = require('../utils/notifications');
const { createCalendarEvent, getUserCalendarTokens, cancelBookingCalendarEvent } = require('../utils/google-calendar');
const { isUUID } = require('../utils/validate');
const router = express.Router();

// Day-based rentals (car rental / accommodation) store duration_minutes = 1440.
const DAY_MINUTES = 1440;

// Validation rules
const bookingValidation = [
  body('providerId').isUUID().withMessage('Invalid provider ID'),
  body('serviceId').isUUID().withMessage('Invalid service ID'),
  body('startTime').isISO8601().withMessage('Start time must be a valid date').toDate(),
  body('notes').optional({ nullable: true }).isString().trim().isLength({ max: 1000 }).withMessage('Notes are too long'),
];

// Create a Google Calendar event for a new booking, if the provider has connected their calendar.
// Returns the event id (to store on the booking) or null if calendar isn't connected / creation failed.
async function createCalendarEventForBooking(booking, clientName, clientEmail, serviceName, businessName, address) {
  try {
    const tokens = await getUserCalendarTokens(booking.provider_id);
    if (!tokens) return null;

    const eventDetails = {
      title: `${serviceName} - ${clientName}`,
      description: `Booking from ${clientName}\nService: ${serviceName}\nBusiness: ${businessName}\nNotes: ${booking.notes || ''}`,
      startTime: booking.start_time,
      endTime: booking.end_time,
      location: address || '',
      attendees: clientEmail ? [{ email: clientEmail }] : [],
    };

    const event = await createCalendarEvent(tokens, eventDetails);
    return event.id;
  } catch (error) {
    console.error('Failed to create calendar event:', error.message);
    return null;
  }
}

// Create a booking
router.post('/', authenticateToken, bookingValidation, async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array(), error: errors.array()[0].msg });
  }

  const { providerId, serviceId, startTime, notes, days } = req.body;
  const clientId = req.user.id;

  if (providerId === clientId) {
    return res.status(400).json({ error: 'You cannot book your own business' });
  }

  const client = await pool.connect();
  let booking, serviceName;
  try {
    // The service must belong to the provider in the request and still be
    // listed. Previously any serviceId was accepted with any providerId.
    const serviceRes = await client.query(
      `SELECT s.duration_minutes, s.name AS service_name, s.is_available, s.is_active
       FROM services s
       JOIN provider_profiles p ON p.user_id = s.provider_id
       JOIN users u ON u.id = p.user_id
       WHERE s.id = $1 AND s.provider_id = $2 AND u.is_active = true`,
      [serviceId, providerId]
    );
    if (serviceRes.rows.length === 0 || serviceRes.rows[0].is_active === false) {
      return res.status(400).json({ error: 'Invalid service' });
    }
    if (serviceRes.rows[0].is_available === false) {
      return res.status(409).json({ error: 'This is currently unavailable (fully booked). Please choose another option.' });
    }
    let duration = serviceRes.rows[0].duration_minutes;
    if (!duration || duration <= 0) {
      return res.status(400).json({ error: 'This service has no valid duration set' });
    }
    const isDayBased = duration === DAY_MINUTES;
    // For day-based rentals a client can book more than one day at once --
    // multiply the fixed per-day duration by however many days they
    // selected. Ignored for regular time-slot services.
    if (isDayBased && days) {
      const numDays = parseInt(days, 10);
      if (!isNaN(numDays) && numDays >= 1 && numDays <= 90) {
        duration = DAY_MINUTES * numDays;
      }
    }
    serviceName = serviceRes.rows[0].service_name;
    const start = new Date(startTime);
    const endTime = new Date(start.getTime() + duration * 60000);

    // No bookings in the past. Day-based rentals are booked at midday of the
    // chosen date, so allow "today" for those.
    const earliest = isDayBased ? Date.now() - 24 * 60 * 60 * 1000 : Date.now() - 5 * 60 * 1000;
    if (start.getTime() < earliest) {
      return res.status(400).json({ error: 'Cannot book a date or time in the past' });
    }

    await client.query('BEGIN');
    // Serialize concurrent bookings for the same resource so two clients
    // can't both pass the overlap check and double-book the same slot.
    const lockKey = isDayBased ? serviceId : providerId;
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [lockKey]);

    // Overlap check. Day-based rentals are per car/room: one booked car must
    // not block the provider's other cars (the availability calendar was
    // already per service, so the old provider-wide check rejected dates the
    // calendar showed as free). Time-slot services stay provider-wide.
    const overlapCheck = await client.query(
      `SELECT id FROM appointments
       WHERE ${isDayBased ? 'service_id' : 'provider_id'} = $1 AND status NOT IN ('cancelled')
       AND (start_time, end_time) OVERLAPS ($2, $3)`,
      [lockKey, start, endTime]
    );
    if (overlapCheck.rows.length > 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: isDayBased ? 'Some of those dates are already booked' : 'Time slot already booked' });
    }

    // Dates the provider blocked manually were shown as unavailable on the
    // calendar but never enforced here.
    if (isDayBased) {
      const blocked = await client.query(
        `SELECT 1 FROM blocked_dates
         WHERE service_id = $1 AND date >= $2::timestamptz::date AND date < $3::timestamptz::date
         LIMIT 1`,
        [serviceId, start, endTime]
      );
      if (blocked.rows.length > 0) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'Some of those dates are unavailable' });
      }
    }

    const result = await client.query(
      `INSERT INTO appointments (provider_id, client_id, service_id, start_time, end_time, notes)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [providerId, clientId, serviceId, start, endTime, notes || null]
    );
    await client.query('COMMIT');
    booking = result.rows[0];
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('Create booking error:', err);
    return res.status(500).json({ error: 'Server error' });
  } finally {
    client.release();
  }

  // The booking is committed. Everything below is best-effort follow-up: a
  // failure here must not turn a successful booking into a 500 (which made
  // clients retry and double-book).
  try {
    const clientRes = await pool.query('SELECT full_name, email FROM users WHERE id = $1', [clientId]);
    const clientName = clientRes.rows[0]?.full_name || 'A client';
    const clientEmail = clientRes.rows[0]?.email || null;

    const when = new Date(booking.start_time).toLocaleString('en-NA', { timeZone: 'Africa/Windhoek' });
    await sendPushNotification(providerId, 'New Booking Request', `${clientName} booked ${serviceName} on ${when}`, { type: 'booking' });

    const providerUser = await pool.query(
      'SELECT u.email, p.business_name, p.address FROM users u JOIN provider_profiles p ON u.id = p.user_id WHERE u.id = $1',
      [providerId]
    );
    if (providerUser.rows.length > 0) {
      const { email: providerEmail, business_name: businessName, address } = providerUser.rows[0];
      sendBookingNotification(providerEmail, clientName, serviceName, booking.start_time, baseUrlFrom(req)).catch(err => console.error('Email error:', err));

      // Sync to provider's Google Calendar, if connected
      const calendarEventId = await createCalendarEventForBooking(
        booking, clientName, clientEmail, serviceName, businessName, address
      );
      if (calendarEventId) {
        await pool.query('UPDATE appointments SET calendar_event_id = $1 WHERE id = $2', [calendarEventId, booking.id]);
        booking.calendar_event_id = calendarEventId;
      }
    }
  } catch (err) {
    console.error('Post-booking follow-up failed (booking was created):', err);
  }

  res.status(201).json(booking);
});

// Get my bookings (as client)
router.get('/my', authenticateToken, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT a.*, p.business_name, s.name as service_name
       FROM appointments a
       JOIN provider_profiles p ON a.provider_id = p.user_id
       LEFT JOIN services s ON a.service_id = s.id
       WHERE a.client_id = $1
       ORDER BY a.start_time DESC
       LIMIT 500`,
      [req.user.id]
    );
    res.json(result.rows);
  } catch (err) {
    console.error('Get my bookings error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// NOTE: PUT /:id/status was removed -- it duplicated
// PUT /api/dashboard/bookings/:id/status, which is what the dashboard uses
// (that route now also removes the Google Calendar event on cancel).

// Cancel a booking (client only)
router.put('/:id/cancel', authenticateToken, async (req, res) => {
  const { id } = req.params;
  if (!isUUID(id)) return res.status(400).json({ error: 'Invalid booking id' });
  try {
    const booking = await pool.query('SELECT client_id, provider_id, status, calendar_event_id FROM appointments WHERE id = $1', [id]);
    if (booking.rows.length === 0) return res.status(404).json({ error: 'Booking not found' });
    if (booking.rows[0].client_id !== req.user.id) {
      return res.status(403).json({ error: 'Not authorized' });
    }
    if (booking.rows[0].status === 'completed') {
      return res.status(400).json({ error: 'Cannot cancel a completed booking' });
    }
    if (booking.rows[0].status === 'cancelled') {
      return res.json({ message: 'Booking already cancelled' });
    }
    await pool.query('UPDATE appointments SET status = $1 WHERE id = $2', ['cancelled', id]);

    cancelBookingCalendarEvent(booking.rows[0]);

    res.json({ message: 'Booking cancelled' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;
