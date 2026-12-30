# Dhara

Flutter app for our college research project "Act for Earth, Earn for
Impact" (Aavishkar 2026-27). The idea: students earn green credits for
verified actions like planting trees and returning packaging, and those
credits turn into real rewards.

Built with Flutter + Appwrite (auth, database, functions). There's also a
small web dashboard under `admin/` for the partner NGO and admins, and the
poster files from the zonal round are in the repo root.

## Run it

```sh
flutter pub get
flutter run
```

You'll need your own Appwrite project values — copy `.env.example` and fill
them in first.

## Planting requests (partner NGO)

Members can ask the partner NGO for a place to plant a tree. In the app this is
under **Trees → Need a place to plant?**. The NGO answers from the web dashboard
with a planting site, a date and time, and a meeting point. The member then
confirms or declines in the app.

Status flow: `open` → `scheduled` (NGO replies) → `confirmed` (member accepts) →
`completed` (NGO marks done). A `declined` request goes back to `scheduled` when
the NGO proposes a new time. A member can cancel while a request is open,
scheduled or declined.

### Creating an NGO account

NGO staff sign in to the dashboard with a normal Appwrite email and password
account that carries the `ngo` label. The label can only be set with the server
key, so nobody can give it to themselves.

1. Create the account in the Appwrite console under **Auth** (or have the person
   sign up in the Dhara app).
2. Grant the label:

   ```sh
   cd scripts
   node make_ngo.mjs staff@partner-ngo.org
   ```

   To remove access later, add `--revoke`.
3. They sign in at the dashboard and see only **Planting requests**. The `ngo`
   label does not open any admin page or any `/admin/` route. Accounts that have
   the `admin` label can also open the planting page.

### Deploying changes

```sh
cd scripts
npm run provision      # creates the planting_requests collection (safe to re-run)
npm run deploy         # api function
npm run deploy:admin   # dashboard
node e2e_planting.mjs  # live end-to-end check with throwaway accounts
```

### Credit rules and the analysis report

Credits are minted only in the `api` function, one ledger row per payout with
a unique idempotency key. Three rules guard the money:

- **Vesting**: a tree pays check-in credits for `tree.vesting_months` (12)
  months only. After that the check-in still counts, but mints nothing.
- **Streaks pay once**: the 3/6/12-month streak bonus (30/60/120) is the only
  streak payout; the streak badges are recognition-only.
- **Referral cap**: `referral.max_credits_users` (10) invites pay 25 credits;
  further invites record the link with a zero-delta ledger row.

```sh
cd scripts
npm run report:credits     # docs/credit_analysis.pdf from the live ledger
node credit_report.mjs --sample 50   # PDF from synthetic rows, no network
npm run e2e:credits        # live check of the three rules above
```

The report shows credits by source and month, the spread across members
(median, top-10% share, Gini), what a credit buys from the reward catalog,
and a suspicious-accounts section (masked ids).

Notes:

- There are no push notifications. The member and the NGO get a row in the
  `notifications` collection at each step. The app does not show that list yet,
  so the member finds the reply under **Trees → Planting places** (the card shows
  when a reply is waiting).
- The function's own tests: `cd functions/api && npm test`. The dashboard's:
  `cd admin && npm test`. The app's: `flutter test`.
