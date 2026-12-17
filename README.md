# SEMA

SEMA is a browser-based Deriv Volatility Indices analyzer and bot-builder workspace.

## Current implementation

- Next.js, React, TypeScript and Tailwind CSS.
- Analyzer and Bot Builder tabs.
- Public Deriv WebSocket market-data connection.
- Volatility market discovery through `active_symbols`.
- Rolling 1,000-tick buffer and last-digit extraction using market pip precision.
- Digit frequency and Even/Odd statistics.
- RUN and Strategy mode selection in the Bot Builder interface.
- Deriv OAuth 2.0 Authorization Code + PKCE routes, encrypted HttpOnly session cookies, account discovery, OTP generation and authenticated balance subscription.
- Read-only contract availability checks for `DIGITEVEN` and `DIGITODD` on the selected market.
- Authenticated manual Even/Odd purchases and automatic RUN/Strategy execution using fresh proposals; only one unresolved/open contract is allowed at a time.
- Uncertain-buy recovery through the Deriv account statement, including recovery of pending and open contract records after reconnect.
- Open-contract streaming through settlement, followed by subscription cleanup and Supabase persistence of contract outcomes, buy/settlement transactions, and balance snapshots.
- Deriv sign-in requests the OpenID Connect `openid` scope, verifies the stable subject through Deriv's UserInfo endpoint, and uses that subject for one Supabase Auth identity across all of the user's trading accounts.
- Demo and Real accounts are stored as linked accounts under the same SEMA profile. The user chooses an active trading account after login; its account-scoped OTP is used for the WebSocket connection.
- Supabase profiles are created automatically when Auth users are created. `supabase/migrations/20261206001952_add_deriv_account_to_profiles.sql` links existing account profiles, and `supabase/migrations/20261206001953_link_deriv_accounts_to_subjects.sql` links all Deriv accounts to the OIDC subject and merges existing account history into one profile on the user's next login.
- Supabase Auth sessions persist in secure browser cookies and refresh automatically, so reconnecting a Deriv identity reuses the same SEMA profile.
- The selected account's Demo/Real status and live balance stay visible in the header across Analyzer and Bot Builder tabs.
- Supabase schema for profiles, linked Deriv accounts, bot configurations, bot sessions, trading contracts, trade transactions, strategy events and session performance reporting; all user-owned tables have RLS enabled.
- Historical Even/Odd research reports actual settlement win rates, break-even rates, win-rate edge, net P/L, profit factor, average P/L and drawdown by market and saved entry context. Scanner scores are not win probabilities.

## Trading configuration

- Contract duration: configurable from 1 to 100 ticks, subject to the selected market's reported contract-duration range.
- Amount basis: stake.
- Default/minimum configured stake: 0.35 (account currency is read from the connected Deriv account).
- RUN repeatedly trades the selected Even/Odd side.
- Strategy waits for the complete initial 1,000-tick direction assessment and uses 200/100/50-tick dominance plus shorter entry-timing windows. Entries require exactly 3 or 4 consecutive opposite-parity digits followed immediately by the locked side; 2 and 5+ are rejected. The direction lock remains authoritative until the separately confirmed extreme-imbalance reversal rule changes it.
- Stake 1 is used first; configured Stake 2 follows a loss and Stake 1 resumes after a win. Balanced risk limits the next stake to at most 2x the base stake and enforces the selected consecutive-loss limit.
- Target profit and stop loss are configurable. Before automated proposals and purchases, the balanced risk guard checks live balance, open and pending exposure, session P/L, the remaining stop-loss budget, and consecutive losses. These safeguards limit exposure; they do not guarantee profitability.

Starting automation requires one explicit confirmation; real accounts clearly identify that real money will be traded. No per-trade confirmation is requested after start. Runs are browser-session only and stop when the authenticated connection is lost; they do not resume after reload or reconnect.

## Development

```bash
npm install
npm run dev
```

Copy `.env.example` to `.env.local` and configure:

### Supabase

- `NEXT_PUBLIC_SUPABASE_URL`: the Supabase project URL.
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`: the project's publishable key (starts with `sb_publishable_`).
- `SUPABASE_SECRET_KEY`: server-only Supabase secret key (starts with `sb_secret_`). This is used only by the server-side Deriv sign-in flow to provision Auth users and profiles. Never put it in a `NEXT_PUBLIC_*` variable or browser bundle.

The publishable key is intended for public application code. Never expose the secret key in browser code. The database schema snapshot is in `supabase/schema.sql`. All user-owned application tables have RLS enabled. Deriv OAuth is the only intended sign-in flow; the server verifies the OIDC subject and links all accounts returned by the active Deriv authorization before issuing a Supabase Auth session.

### Deriv

- `DERIV_CLIENT_ID`: registered Deriv OAuth application ID.
- `DERIV_REDIRECT_URI`: register this exact callback URL in the Deriv app dashboard (for local development, `http://localhost:3000/api/deriv/auth/callback`).
- `DERIV_SESSION_SECRET`: a random secret of at least 32 characters; generate one with `openssl rand -base64 48`.
- `NEXT_PUBLIC_APP_URL`: local or deployed app origin.

The registered OAuth application must permit the `openid` and `trade` scopes. SEMA uses the OIDC subject to identify the person and the Options accounts endpoint to load their Demo/Real accounts.

Set the matching environment variables in your deployment environment for production. The OAuth callback exchanges the authorization code server-side, verifies the account, creates the matching Supabase session, and stores the Deriv access token in an encrypted, HttpOnly cookie. Tokens are not exposed to client JavaScript. Deriv does not issue refresh tokens, so users must log in again after token expiry. Never expose OAuth secrets or Supabase secret credentials in browser code.

### Cloudflare Workers deployment

This Next.js app uses the OpenNext Cloudflare adapter. In the Cloudflare Worker build settings, use:

- Build command: `npm run cf:build`
- Deploy command: `npm run cf:deploy`
- Root directory: repository root

The Worker configuration is in `wrangler.jsonc`. Keep runtime secrets in Cloudflare's Production secrets (never commit them): `DERIV_SESSION_SECRET` and `SUPABASE_SECRET_KEY`. Configure `DERIV_CLIENT_ID` as a Production runtime variable, and set `DERIV_REDIRECT_URI` and `NEXT_PUBLIC_APP_URL` to the deployed Worker origin. Register the exact redirect URI in the Deriv app.

Set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` in the Cloudflare build environment as well, because Next.js embeds these public values into the browser bundle at build time. Add the same variables to Preview build/runtime environments if preview deployments need to use authentication.

For local Worker-runtime testing, put local credentials in an ignored `.dev.vars` file and run `npm run cf:preview`. Wrangler loads those values as Worker bindings; shell environment variables alone are not supplied to the local Worker runtime.

The authenticated WebSocket subscribes to balance and requests the current market's `contracts_for` list. SEMA verifies that the chosen duration is in the market's reported range before requesting a proposal. Manual purchases require a fresh proposal; automated runs request a new proposal before each trade. SEMA buys by proposal ID and passes the quoted ask price as the maximum price. Quotes older than 10 seconds are rejected, and only one unresolved or open contract is allowed at a time. If the buy response is uncertain, SEMA checks the account `statement`, matching the authorized app ID, stake, side description and transaction time, and blocks another purchase until the outcome is reconciled. Pending and open contract rows are checked after reconnect; automatic trading itself is never resumed. Confirmed contracts are monitored with `proposal_open_contract`; on settlement SEMA saves the outcome, profit/payout and transactions through the user's RLS-scoped Supabase session. A bot session is created when automation starts or a manual purchase is made.

Existing Supabase deployments with the earlier migrations applied should apply `supabase/migrations/20261206001953_link_deriv_accounts_to_subjects.sql` and `supabase/migrations/20261206014615_grant_server_profile_access.sql`. Fresh databases should apply `supabase/schema.sql`, then both migrations.

## Saved configurations and account history

Once signed in through Deriv, the Bot Builder can:
- Save multiple named Even/Odd bot configurations to `bot_configs`.
- Restore a saved configuration's stake, risk limits, duration, operating mode, contract side and selected Volatility market.
- Create the user's profile row on first authenticated access.
- Read the latest bot session records from `bot_sessions`.

These reads and writes use the browser's Supabase Auth session and the existing owner-scoped RLS policies. The UI does not use a server secret key for database access. Bot sessions and contract, buy transaction, settlement and balance-snapshot records are written through the signed-in user session and owner-scoped RLS policies. Pending purchases, open contracts and missing settlement ledger entries are reconciled after reconnect.

