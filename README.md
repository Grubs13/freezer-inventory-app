# Frostbox

A shared inventory for a deep freeze. Use it from any phone or computer, and add or take out food by voice.

- Households hold one or more freezers. A household invite always adds a member to that one household. Only app admins can invite people new to Frostbox, either as a member of one of their households or as a new owner, who gets a fresh account and sets up their own household. Other household owners can add people who already have an account to their own household.
- People see only the households they belong to. The database enforces this, not just the app.
- Say or type "add two packs of ground turkey and 1.5 pounds of venison" or "took out a frozen pizza". The app shows what it understood, and you confirm before anything changes.
- Browse by category (meat, poultry, seafood, frozen meals, vegetables, fruit, bread and baked goods, desserts, other).
- Each pack keeps the date it went in, and adding twice on one day goes into that day's pack. Taking food out uses the oldest pack first, unless you name one ("the chicken from October") or use that pack's own stepper.
- Every item shows Fresh, Use soon or Past best, worked out from its category's typical freezer life. You can set a pack's own best-by date instead, for example from the package.
- Made a mistake? On an item's page, **Edit** fixes its name, category, unit or freezer, and tapping a pack's date fixes the day it went in.
- Every save shows an Undo button for 5 seconds. Undo puts food back into the packs it came from.
- Already keep a list? **Import from file** reads a .csv or .xlsx spreadsheet, one item per row: the food ("3 packs ground beef") then the date it went in ("Oct 19, 2026" or "April 2026"). Columns named Quantity, Unit, Category or Best by are read too. You review every row before it saves, and one Undo takes the whole import back out.

## Stack

| Part | Choice |
|---|---|
| App | Next.js 16 (App Router), React 19, installable as a home-screen app |
| Design | The Frostbox design system: tokens in `design/frostbox/tokens.json`, components in `src/components/frostbox/` |
| Data and sign-in | Supabase: Postgres with row level security, email codes, realtime updates |
| Voice | The phone keyboard's microphone: the mic button opens the command box with the keyboard up, and you dictate into it. A local rules parser (`src/lib/parse.ts`) turns the words into actions. There is no AI service and no API key. |
| Hosting | Vercel (app) and Supabase (database), both on free tiers |

## Design system

The UI follows Frostbox. Its tokens are the only source of color, type, spacing, radius, shadow and size values.

- `design/frostbox/tokens.json` is a copy of the design system's tokens, and `design/frostbox/logos/` holds its logo files. The app icon is the mark.
- `npm run tokens` turns it into `src/app/tokens.css`: CSS variables for light and dark themes, plus `t-*` text styles. Run it again after the tokens change.
- `src/app/frostbox.css` holds the component styles, ported from the design system bundle.
- `src/components/frostbox/` holds the React components: `ui.tsx` (Icon, Button, IconButton, Badge, QuantityStepper, SearchField, CategoryChips, StatCard, VoiceButton), `inventory.tsx` (ItemRow, LotList, InventoryTable, TabBar, Toast) and `VoiceSheet.tsx`.
- The theme follows the device. Settings can force light or dark for one browser.

Phones get a bottom tab bar with the voice button in the middle. From 1024px wide, a sidebar replaces it and the list becomes a table with expandable packs.

## How the data fits together

```
households ─┬─ memberships (user, role: owner | member)
            ├─ invites (email, role)
            └─ freezers ── items (name, category, unit) ─┬─ lots (quantity, frozen_on)
                                                         └─ movements (+/- quantity, who, when)
```

A lot is one pack: what went in on one day. There is at most one per item per day. The quantity of an item is the sum of its lots. Every change also writes a movement, which feeds the Activity page and each item's history. All writes go through `apply_actions` in `supabase/migrations/20261114000000_init.sql`. It runs as the signed-in user, so the access rules apply to it too, and it returns the actions that undo it.

## Run it locally

You need Node 20 or later and Docker.

```sh
npm install
npx supabase start          # starts Postgres, auth, realtime and a mail catcher
cp .env.example .env.local  # fill in the keys printed by `npx supabase status`
npm run dev
```

Sign-up is invite only, so create the first user yourself:

1. Run `node --env-file=.env.local scripts/invite.mjs you@example.com`.
2. Open the mail catcher at http://127.0.0.1:54324 and click the invite link.

### Try it on your phone over Wi-Fi

This is for a quick look only. To use the app properly, deploy it (see below).

1. Find your computer's local IP address, for example `192.168.1.20`.
2. In `.env.local`, set `NEXT_PUBLIC_SUPABASE_URL=http://192.168.1.20:54321`.
3. Run `npm run dev -- -H 0.0.0.0`.
4. On a phone on the same Wi-Fi, open `http://192.168.1.20:3000`.

Sign-in codes go to the local mail catcher at http://127.0.0.1:54324 on the computer, not to a real inbox. Browsers only allow the in-app microphone on HTTPS pages, so the mic button doesn't work this way. The keyboard's microphone still does.

### Tests

| Command | What it checks |
|---|---|
| `npm test` | The voice parser, against real phrasing, including packs from a named month and questions. The spreadsheet importer, against a real freezer list in `src/lib/fixtures/`. |
| `npm run db:test` | Database access rules. Three users, and a stranger cannot read or change another household. |
| `npm run e2e` | The whole app in a browser: invites, the voice flow (with a stand-in for the browser's speech service), packs, undo, questions, live sync between two phones, household isolation, the desktop table and dark mode. Needs `npm run build && npm start` running first. |

GitHub Actions runs all of these on every push and pull request (`.github/workflows/test.yml`). It starts a local Supabase on the runner, so no secrets are needed. When the browser run fails, its screenshots are saved with the run.

## Deploy

1. **Create a Supabase project** at supabase.com. Then link it and push the schema:
   ```sh
   npx supabase link --project-ref <your-project-ref>
   npx supabase db push
   ```
2. **Configure Supabase Auth** in the dashboard:
   - Turn off **Allow new users to sign up**. This makes the app invite only.
   - Set **Site URL** to your Vercel address, for example `https://freezer.vercel.app`.
   - Under **Email Templates**, paste `supabase/templates/invite.html` into *Invite user* and `supabase/templates/magic_link.html` into *Magic Link*. The magic link template is what puts the 6-digit code in the email.
   - Under **SMTP Settings**, connect an email provider. Supabase's built-in sender allows only a few emails an hour and is meant for testing. [Resend](https://resend.com) has a free tier that is plenty for a household.
3. **Deploy to Vercel.** Import the GitHub repository and set the three variables from `.env.example` with your project's values. These are under Project Settings, API Keys.
4. **Invite yourself.** In Supabase, go to Authentication, Users, Invite user. Open the email, tap the link, and create your household.
5. **Make yourself an app admin.** In the Supabase SQL editor, run:
   ```sql
   insert into public.app_admins (user_id) select id from auth.users where email = 'you@example.com';
   ```
   Only app admins can invite people who are new to Frostbox, invite new owners, or make a member a co-owner.

The free Supabase tier pauses a project after about a week with no activity. Regular use keeps it awake. If it does pause, restore it from the dashboard.

## Install on a phone

- **iPhone:** open the site in Safari, tap Share, then **Add to Home Screen**.
- **Android:** open the site in Chrome, open the menu, then **Install app**.

Sign in with your email. The app emails a 6-digit code, which you type into the app itself. A link would open in the browser instead of the installed app.

## Voice

The microphone button opens the command box with the keyboard up. Tap the microphone on the keyboard and speak, then tap Review. The parser reads the words, and you confirm before anything saves. The app doesn't use the browser's speech recognition: on iPhones it hears only the first time a page uses it (WebKit bug 321436).
