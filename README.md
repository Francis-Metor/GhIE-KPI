# ClubPoint

Club attendance, member performance and KPI points management. Full specification: `docs/CLUBPOINT_MASTER_SPECIFICATION.docx`. Built one phase at a time; progress is in `docs/DEVELOPMENT_LOG.md`, choices in `docs/DECISIONS.md`.

## Setup
1. Node 18+ and MongoDB (local, or a free MongoDB Atlas cluster).
2. `npm install`
3. Copy `.env.example` to `.env` and set `MONGODB_URI` if you are not using the local default.
4. `npm run db:check`, then `npm run db:sync`, then `npm run seed:dev`
5. Create the first administrator:
   `npm run admin:create -- --email you@example.com --reference YOUR-REFERENCE --name "Your Name"`
6. `npm start` and open http://localhost:3000

In production set `SESSION_SECRET` (see `.env.example`). Members sign in at `/auth/login.html` with the email and reference number (Member ID) from the Excel data; administrators at `/admin/login.html`. For testing, `npm run seed:dev` creates members you can sign in as: email `dev001@clubpoint.local`, reference `DEV-001` (likewise dev002 to dev004).

Email verification uses `APP_URL` (or `FRONTEND_URL`) for the verification link and Brevo's transactional email API for delivery. Set `BREVO_API_KEY` in the deployment environment; use HTTPS for `APP_URL` in production. Successful paid registrations send a verification email after the member record is committed. The email opens `/member/verify-email.html`, where the member explicitly confirms the link; this avoids consuming verification links when mail security scanners inspect them. That page calls `GET /api/verify-email` to verify the token and offers `POST /api/resend-verification` if the link has expired. Member sign-in requires a verified email address.

To test Brevo delivery without creating a registration or connecting to MongoDB, run `npm run test:email -- recipient@example.com` with `BREVO_API_KEY` set in `.env`. This sends a clearly labeled test email directly to the specified recipient.

## Commands
| Command | What it does |
|---------|--------------|
| `npm start` / `npm run dev` | Run the server (dev restarts on changes) |
| `npm test` | Unit tests (no database needed) |
| `npm run test:integration` | Sign-in tests against a real database. Needs `MONGODB_URI_TEST` pointing at a throwaway database whose name contains `test` |
| `npm run admin:create` | Create an administrator, or `--update` to reset their reference |
| `npm run verify:models` | Print every collection and index (no database needed) |
| `npm run db:check` | Connect and show collections and counts |
| `npm run db:sync` | Create or update indexes to match the models |
| `npm run seed:dev` | Add labelled test data (DEV- member IDs) |
| `npm run seed:reset` | Drop the whole database and seed again (development only) |

## Structure
```
clubpoint/
  server.js            Express entry point (also the Vercel entry)
  routes/              API route files (spec: app/api)
  middleware/          auth (sessions, role guards), CSRF guard, error handling
  models/              Mongoose models, one per collection
  services/            business logic, added per phase
  lib/
    auth/              password hashing, sessions, sign-in throttling
    permissions/ location/ imports/ scoring/   filled in by later phases
    config/            environment settings
    db/                connection, transactions, append-only plugin
    validation/        normalization helpers
  public/              frontend (spec: app, components)
    admin/ member/ attendance/ auth/   screens, one folder per area
    css/ js/components/
  scripts/             db check, model verification, dev seed
  tests/               unit/ integration/ e2e/
  docs/                specification, DEVELOPMENT_LOG.md, DECISIONS.md
```

## Collections
members, users, categories, criteria, venues, activities, attendanceSessions, attendanceRecords, pointTransactions, publicationSettings, auditLogs, importHistory, systemSettings, loginThrottles, registrationFeeSettings, registrationApplications, registrationPayments, welcomePageSettings, executiveProfiles, eventGalleries, institutions, schools.

Application references now target `institutions`; the legacy `schools` collection is preserved during migration. The existing `/api/admin/schools` routes and `Member.school` field name remain for compatibility.

## Deploying (Phase 15)
Use MongoDB Atlas and set `MONGODB_URI` (and optionally `MONGODB_DB`) in Vercel. Run `npm run db:sync` once against the production database to create indexes. Supabase is PostgreSQL and is not used with this Mongo code.

### Paystack registration payments
In Vercel configure `PAYSTACK_PUBLIC_KEY`, `PAYSTACK_SECRET_KEY`, `PAYSTACK_WEBHOOK_SECRET` (include the complete `whsec_` prefix), `PAYSTACK_BASE_URL=https://api.paystack.co`, `PAYSTACK_CURRENCY=GHS`, `FRONTEND_URL=https://<your-domain>`, and `PAYSTACK_CALLBACK_URL=https://<your-domain>/member/payment-result.html`. Do not expose the secret or webhook signing secret to browser code. The webhook URL in Paystack must be `https://<your-domain>/api/webhooks/paystack`; signature validation accepts up to 300 seconds of clock skew and supports comma-separated active signing secrets during rotation.

Run `npm run db:sync` against the production MongoDB database after deployment so the payment-history and registration idempotency indexes are present. Vercel uses the existing `server.js` handler. Administrators can edit fees, pause new paid registrations, and review searchable, paginated payment history from **Administration**.

The public registration flow first creates a pending application with `POST /api/members/register/pending`, then initializes hosted checkout with `POST /api/payments/initialize` using `{ "registrationId": "<id>" }`. The server loads the saved fee snapshot; any client-supplied amount is ignored. The callback page verifies through `GET /api/payments/verify/:reference`. Successful payment is finalized only after Paystack verification or a valid signed webhook.

### GhIE-UMaT welcome page
The public institutional page is available at `/ghie-umat/`; the existing ClubPoint homepage at `/` remains in place and links to it. Administrators can open **Welcome Page Settings** from the admin navigation after signing in at `/admin/login.html`.

The welcome page is not public until an administrator has completed the required chapter name, welcome heading, and welcome description, saved the draft, and selected **Publish changes**. General and About edits remain draft-only until publication. Executive profiles and events have their own active/published controls. Public APIs only return published page content, active published executives, and published events:

- `GET /api/welcome-page`
- `GET /api/welcome-page/executives`
- `GET /api/welcome-page/events`
- `GET /api/welcome-page/events/:id`

Authenticated administrator APIs are under `/api/admin/welcome-page` for settings, publishing, executive management, and event/gallery management. Writes use the existing admin role middleware, CSRF guard, and audit log. Run `npm run db:sync` against the target database to create the new settings, executive, and event indexes.

There is no persistent image upload provider in the current project, and Vercel's function filesystem must not be used for stored uploads. For now, administrators upload photographs to a persistent HTTPS image host (Cloudinary is a suitable option), then paste the public image URL and descriptive alt text into the relevant Welcome Page Settings field. The page requests only the logo/hero images and explicitly selected cover/sample images; gallery images are lazy-loaded. No image-storage credentials or additional environment variables are required by this URL-based implementation. Do not store image binaries in MongoDB.

For each event's full album, paste a Google Drive folder URL. Set the folder's Drive sharing permissions so the intended visitors can view it; the welcome page shows only the sample image URLs explicitly entered by the administrator and does not download the Drive folder. External portfolio, social, event, and image links must use HTTPS. The page content is plain text and is rendered through DOM text nodes rather than HTML.

Use **Preview draft page** to open `/ghie-umat/?preview=1`. This preview calls an administrator-protected API and includes draft page content and unpublished records; visitors without an administrator session cannot access it. The regular `/ghie-umat/` URL only shows published content and displays a setup message until publication. Use **Publish changes** only after reviewing the draft, image URLs, and Drive sharing settings. **Unpublish page** hides the welcome page and its executive/event APIs without deleting the saved content.
