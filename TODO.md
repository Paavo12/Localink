# LocalLink – To-do

What's left to do, most important first. Tick items off (`- [x]`) as they're done
and add new ones as they come up.

## Now

- [ ] **Send confirmation emails to older accounts.** Accounts made before email
  confirmation existed haven't had a link yet. Run against the **live (Railway)**
  database, not the local one:
  1. Dry run (sends nothing, lists who would get one):
     `node backend/send-verification-emails.js`
  2. Send in batches under Gmail's ~500/day cap, repeating on later days until
     the count is 0: `node backend/send-verification-emails.js --send --limit=400`

  Safe to re-run: anyone with an unexpired link is skipped.
- [ ] **Test on a real phone.** Sign up as a test business and tap the (i) icons,
  book a service as a customer, and scan the check-in QR code.
- [ ] **Check light mode.** Look at the sign-up page and dashboard (especially the
  (i) popovers) with the phone or computer set to light mode.

## Next

- [ ] **List the first real businesses.** Aim for 3–5 in the strongest categories
  before promoting the site to customers.

## Decisions

- **Keep the 11 categories** (Dec 2026). Example services per category live in
  `frontend/info-tips.js` (`CATEGORY_SERVICE_IDEAS`) as suggestions for
  businesses, not as extra categories. Add a category only when a whole type of
  business doesn't fit any existing one.

## Done

- [x] (i) info tips with example services per category (PR #5)
- [x] Views chart heading shows 7 or 30 days by plan; sign-up page nav error (PR #6)
