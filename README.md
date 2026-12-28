# app.selinebeci.com

Selin Ebeci's admin site. Plain HTML, CSS and JavaScript, no build step.

- `index.html`, `app.js`, `app.css`: sign-in page and the Calendar.
- `campaigns.js`, `creative/`: the Ads tab (UTM links, results per ad) and its small ad pictures. The names avoid the word "ads" because ad blockers
  hide such files. Visits are recorded by the `campaign-visit` function (source in the selin-ebeci-website repo).
- `leadforms.js`: Ads → Leads, people from Meta instant forms (`meta_leads`, written by the `meta-leadgen` function).
- `calbook.js`: Calendar → Book a session (any client, any type, any time; uses the booking function's `admin_book`).
- `vendor/`: the Supabase browser library (v2.120.0), kept here so the site doesn't depend on a CDN.
- Data and sign-in live in Supabase (project tcglzmwtmkylvhrxxosg). Only accounts listed in `admin_users` can read anything,
  enforced by row level security, and new sign-ups are blocked in the database. The key in `app.js` is the publishable key,
  which is meant to be public. No passwords or secret keys are stored in this repository.
- Attended/No show and the offers email go through the Supabase `offers` function (source in the selin-ebeci-website repo, `supabase/functions/offers`).

Publishing: every push to `main` is published to app.selinebeci.com by GitHub Pages (`.github/workflows/deploy.yml`).
