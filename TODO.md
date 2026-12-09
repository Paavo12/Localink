# LocalLink – To-do

What's left to do, most important first. Tick items off (`- [x]`) as they're done
and add new ones as they come up.

## Now

- [ ] **Test on a real phone.** Sign up as a test business and tap the (i) icons,
  book a service as a customer, and scan the check-in QR code.
- [ ] **Check light mode.** Look at the sign-up page and dashboard (especially the
  (i) popovers) with the phone or computer set to light mode.
- [ ] **Lock down the database.** Turn off Public access on the Railway Postgres
  service, then regenerate its password (Credentials) and check the site still
  works. The password was exposed while sending the confirmation emails.

## Next

- [ ] **List the first real businesses.** Aim for 3–5 in the strongest categories
  before promoting the site to customers.

## Decisions

- **Keep the 11 categories** (Dec 2026). Example services per category live in
  `frontend/info-tips.js` (`CATEGORY_SERVICE_IDEAS`) as suggestions for
  businesses, not as extra categories. Add a category only when a whole type of
  business doesn't fit any existing one.

## Done

- [x] Confirmation emails sent to the 5 accounts made before email confirmation
  existed (9 Dec 2026). To repeat later against the live database, set
  `DATABASE_URL` to Railway's `DATABASE_PUBLIC_URL` and run
  `node backend/send-verification-emails.js` (dry run), then add `--send`.
- [x] (i) info tips with example services per category (PR #5)
- [x] Views chart heading shows 7 or 30 days by plan; sign-up page nav error (PR #6)
