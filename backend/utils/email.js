const nodemailer = require('nodemailer');

// ---------- Configure Transporter ----------
// One shared, pooled transporter (previously a new SMTP connection was
// opened for every single email).
let transporter = null;
function getTransporter() {
  if (!transporter) {
    transporter = nodemailer.createTransport({
      pool: true,
      host: process.env.SMTP_HOST || 'smtp.gmail.com',
      port: parseInt(process.env.SMTP_PORT, 10) || 587,
      secure: false, // true for port 465, false for port 587
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS, // Gmail App Password
      },
    });
  }
  return transporter;
}

// User-supplied values (names, business names, emails) are interpolated into
// HTML emails. Unescaped, a "business name" like <a href="...">Click to
// verify</a> turned the admin notification into a phishing email.
function esc(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// FRONTEND_URL isn't set on Railway, so the old 'https://your-domain.com'
// fallback sent users to a site that doesn't exist ("Go to Dashboard" was
// dead). Callers now pass the request's own origin (baseUrlFrom(req)), the
// same pattern the password-reset and newsletter links use.
function baseUrlFrom(req) {
  return process.env.FRONTEND_URL || `${req.protocol}://${req.get('host')}`;
}
const appUrl = (baseUrl) => (baseUrl || process.env.FRONTEND_URL || '').replace(/\/+$/, '');

// ---------- Send Booking Notification ----------
async function sendBookingNotification(providerEmail, clientName, serviceName, date, baseUrl) {
  if (!providerEmail) return;
  if (!process.env.SMTP_USER || !process.env.SMTP_PASS) {
    console.log('⚠️ Email not sent: SMTP credentials missing in .env');
    return;
  }
  try {
    const transporter = getTransporter();
    await transporter.sendMail({
      from: `"LocalLink" <${process.env.SMTP_USER}>`,
      to: providerEmail,
      subject: 'New Booking Request – LocalLink',
      html: `
        <h2>New Booking Request</h2>
        <p><strong>${esc(clientName)}</strong> booked <strong>${esc(serviceName)}</strong> on <strong>${new Date(date).toLocaleString('en-NA', { timeZone: 'Africa/Windhoek' })}</strong>.</p>
        <p><a href="${appUrl(baseUrl)}/dashboard.html">View in Dashboard</a></p>
        <br>
        <p>– The LocalLink Team</p>
      `,
    });
    console.log(`📧 Booking notification sent to ${providerEmail}`);
  } catch (err) {
    console.error('❌ Email sending failed:', err.message);
  }
}

// ---------- Send Payment Confirmation ----------
async function sendPaymentConfirmationEmail(toEmail, fullName, tier, baseUrl) {
  if (!toEmail) return;
  if (!process.env.SMTP_USER || !process.env.SMTP_PASS) {
    console.log('⚠️ Email not sent: SMTP credentials missing');
    return;
  }

  const subject = `LocalLink – Subscription Activation (${tier})`;
  const html = `
    <h2>Hello ${esc(fullName || 'Valued Provider')},</h2>
    <p>Your payment has been approved and your <strong>${esc(tier)}</strong> subscription is now active!</p>
    <p>You can now enjoy all the benefits of your plan:</p>
    <ul>
      ${tier === 'verified' ? `
        <li>✅ Verified badge on your profile</li>
        <li>🚀 2x search ranking boost</li>
        <li>📊 7-day profile analytics</li>
        <li>📝 Up to 15 services</li>
      ` : `
        <li>⭐ Featured badge</li>
        <li>🚀 5x search ranking boost</li>
        <li>📊 30-day profile analytics</li>
        <li>📝 Unlimited services</li>
        <li>🏠 Homepage feature slot</li>
      `}
    </ul>
    <p>Thank you for choosing LocalLink!</p>
    <p>Visit your <a href="${appUrl(baseUrl)}/dashboard.html">dashboard</a> to manage your business.</p>
    <br>
    <p>– The LocalLink Team</p>
    <p><small>LocalLink – Connecting communities, one service at a time.</small></p>
  `;

  try {
    const transporter = getTransporter();
    await transporter.sendMail({
      from: `"LocalLink" <${process.env.SMTP_USER}>`,
      to: toEmail,
      subject,
      html,
    });
    console.log(`📧 Confirmation email sent to ${toEmail}`);
  } catch (err) {
    console.error('❌ Email failed:', err.message);
  }
}

// ---------- Send Provider Welcome Email ----------
async function sendProviderWelcomeEmail(toEmail, fullName, businessName, baseUrl) {
  if (!toEmail) return;
  if (!process.env.SMTP_USER || !process.env.SMTP_PASS) {
    console.log('⚠️ Email not sent: SMTP credentials missing');
    return;
  }

  const subject = 'Welcome to LocalLink – Your Business is Now Listed!';
  const html = `
    <h2>Hello ${esc(fullName)},</h2>
    <p>Welcome to <strong>LocalLink</strong> – Namibia's trusted local services marketplace!</p>
    <p>Your business <strong>"${esc(businessName)}"</strong> has been successfully registered on our platform.</p>
    <h3>What's Next?</h3>
    <ul>
      <li>✅ <strong>Complete your profile</strong> – Add your logo, cover image, and detailed services.</li>
      <li>✅ <strong>Get verified</strong> – Upgrade to Verified or Premium to get a badge and boost your visibility.</li>
      <li>✅ <strong>Manage bookings</strong> – Monitor and confirm bookings from your dashboard.</li>
    </ul>
    <p><strong>Important:</strong> Your business is currently awaiting admin verification. This process typically takes 24-48 hours. You'll receive an email once your business is approved and visible to customers.</p>
    <p>Log in to your dashboard to get started:</p>
    <p><a href="${appUrl(baseUrl)}/dashboard.html" style="background:#ff921c;color:#fff;padding:10px 20px;border-radius:8px;text-decoration:none;">Go to Dashboard</a></p>
    <br>
    <p>Thank you for choosing LocalLink!</p>
    <p>– The LocalLink Team</p>
  `;

  try {
    const transporter = getTransporter();
    await transporter.sendMail({
      from: `"LocalLink" <${process.env.SMTP_USER}>`,
      to: toEmail,
      subject,
      html,
    });
    console.log(`📧 Welcome email sent to ${toEmail}`);
  } catch (err) {
    console.error('❌ Welcome email failed:', err.message);
  }
}

// ---------- Send Admin Notification ----------
async function sendAdminNotification(adminEmail, providerName, businessName, providerEmail, baseUrl) {
  if (!adminEmail) return;
  if (!process.env.SMTP_USER || !process.env.SMTP_PASS) {
    console.log('⚠️ Email not sent: SMTP credentials missing');
    return;
  }

  const subject = '🔔 New Provider Registration – LocalLink';
  const html = `
    <h2>New Provider Registered</h2>
    <p>A new provider has just registered on LocalLink:</p>
    <ul>
      <li><strong>Business Name:</strong> ${esc(businessName)}</li>
      <li><strong>Provider Name:</strong> ${esc(providerName)}</li>
      <li><strong>Email:</strong> ${esc(providerEmail)}</li>
    </ul>
    <p>Log in to the admin panel to review and verify this provider:</p>
    <p><a href="${appUrl(baseUrl)}/admin.html" style="background:#ff921c;color:#fff;padding:10px 20px;border-radius:8px;text-decoration:none;">Go to Admin Panel</a></p>
    <br>
    <p>– The LocalLink System</p>
  `;

  try {
    const transporter = getTransporter();
    await transporter.sendMail({
      from: `"LocalLink" <${process.env.SMTP_USER}>`,
      to: adminEmail,
      subject,
      html,
    });
    console.log(`📧 Admin notification sent to ${adminEmail}`);
  } catch (err) {
    console.error('❌ Admin notification failed:', err.message);
  }
}

// ---------- Send Flagged Visit Alert ----------
// Sent only when the review queue goes from empty to non-empty, so the admin
// gets one nudge per batch rather than one email per suspicious scan.
async function sendFlaggedVisitAlert(adminEmail, businessName, reason, baseUrl) {
  if (!adminEmail) return;
  if (!process.env.SMTP_USER || !process.env.SMTP_PASS) {
    console.log('⚠️ Email not sent: SMTP credentials missing');
    return;
  }

  const html = `
    <h2>A client visit needs review</h2>
    <p>A visit confirmation on LocalLink was flagged as possibly not genuine:</p>
    <ul>
      <li><strong>Business:</strong> ${esc(businessName)}</li>
      <li><strong>Reason:</strong> ${esc(reason)}</li>
    </ul>
    <p>It still counts in stats until you reject it. Open the admin panel and look under Client Visits to keep or reject it. You won't get another one of these emails until the review list is cleared.</p>
    <p><a href="${appUrl(baseUrl)}/admin.html" style="background:#ff921c;color:#fff;padding:10px 20px;border-radius:8px;text-decoration:none;">Review flagged visits</a></p>
    <br>
    <p>– The LocalLink System</p>
  `;

  try {
    const transporter = getTransporter();
    await transporter.sendMail({
      from: `"LocalLink" <${process.env.SMTP_USER}>`,
      to: adminEmail,
      subject: '⚠️ Flagged client visit – LocalLink',
      html,
    });
    console.log(`📧 Flagged visit alert sent to ${adminEmail}`);
  } catch (err) {
    console.error('❌ Flagged visit alert failed:', err.message);
  }
}

// ---------- Send Password Reset ----------
async function sendPasswordResetEmail(toEmail, fullName, resetUrl) {
  if (!toEmail) return;
  if (!process.env.SMTP_USER || !process.env.SMTP_PASS) {
    console.log('⚠️ Email not sent: SMTP credentials missing in .env');
    return;
  }
  try {
    const transporter = getTransporter();
    await transporter.sendMail({
      from: `"LocalLink" <${process.env.SMTP_USER}>`,
      to: toEmail,
      subject: 'Reset your LocalLink password',
      html: `
        <h2>Password Reset Request</h2>
        <p>Hi ${esc(fullName || 'there')},</p>
        <p>We received a request to reset your LocalLink password. Click the button below to choose a new one. This link expires in 1 hour.</p>
        <p><a href="${esc(resetUrl)}" style="display:inline-block;padding:10px 20px;background:#063577;color:#fff;border-radius:6px;text-decoration:none;">Reset Password</a></p>
        <p>If you didn't request this, you can safely ignore this email — your password won't be changed.</p>
        <br>
        <p>– The LocalLink Team</p>
      `,
    });
    console.log(`📧 Password reset email sent to ${toEmail}`);
  } catch (err) {
    console.error('❌ Password reset email failed:', err.message);
  }
}

// ---------- Send Email Verification ----------
// Returns true if the email was handed to SMTP, so bulk senders
// (send-verification-emails.js) can count failures. existingUser switches the
// intro for accounts created before email verification existed.
async function sendVerificationEmail(toEmail, fullName, verifyUrl, { expiresText = '24 hours', existingUser = false } = {}) {
  if (!toEmail) return false;
  if (!process.env.SMTP_USER || !process.env.SMTP_PASS) {
    console.log('⚠️ Email not sent: SMTP credentials missing in .env');
    return false;
  }
  const intro = existingUser
    ? `LocalLink now lets you confirm your visits to businesses by scanning their check-in QR code. To use it, please confirm your email address. This link expires in ${esc(expiresText)}.`
    : `Please confirm this is your email address. You'll need a confirmed email to verify visits to businesses on LocalLink. This link expires in ${esc(expiresText)}.`;
  try {
    const transporter = getTransporter();
    await transporter.sendMail({
      from: `"LocalLink" <${process.env.SMTP_USER}>`,
      to: toEmail,
      subject: 'Confirm your LocalLink email address',
      html: `
        <h2>Confirm your email</h2>
        <p>Hi ${esc(fullName || 'there')},</p>
        <p>${intro}</p>
        <p><a href="${esc(verifyUrl)}" style="display:inline-block;padding:10px 20px;background:#063577;color:#fff;border-radius:6px;text-decoration:none;">Confirm Email</a></p>
        <p>If you didn't create a LocalLink account, you can safely ignore this email.</p>
        <br>
        <p>– The LocalLink Team</p>
      `,
    });
    console.log(`📧 Verification email sent to ${toEmail}`);
    return true;
  } catch (err) {
    console.error('❌ Verification email failed:', err.message);
    return false;
  }
}

// ---------- Export ----------
module.exports = {
  getTransporter,
  esc,
  baseUrlFrom,
  sendBookingNotification,
  sendPaymentConfirmationEmail,
  sendProviderWelcomeEmail,
  sendAdminNotification,
  sendFlaggedVisitAlert,
  sendPasswordResetEmail,
  sendVerificationEmail,
};