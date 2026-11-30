# TutorLog

TutorLog is a responsive tuition-management app for independent teachers. It includes student profiles, class logging and WhatsApp bulk import, a calendar, payment tracking, earnings reports, CSV export, and JSON backup/restore.

## Supabase setup

1. Copy `.env.example` to `.env.local`.
2. Set `VITE_SUPABASE_ANON_KEY` to your public anon/publishable key. Never use a secret/service-role key in the frontend.
3. Run [`supabase/schema.sql`](./supabase/schema.sql) in the Supabase SQL Editor. This creates the app tables, signup profile trigger, and row-level security policies.
4. In Supabase, open **Authentication → Sign In / Providers → Email** and turn off **Confirm email**. Hosted projects enable confirmation by default; TutorLog does not collect an email address.
5. Install and start the app:

   ```sh
   npm install
   npm run dev
   ```

Teachers create accounts and sign in with a username and password. TutorLog maps each username to an internal, non-deliverable address because Supabase password auth requires an email or phone identifier; the app never asks for an email or sends confirmation messages when confirmations are disabled. Passwords cannot be recovered without an email address. Data remains protected by RLS policies scoped to the authenticated teacher ID.

Accounts created with the previous access-key flow are not automatically converted to username/password accounts.

## Build

```sh
npm run build
npm run lint
```

Deploy the frontend with the same `VITE_SUPABASE_URL` and public `VITE_SUPABASE_ANON_KEY` environment values.
