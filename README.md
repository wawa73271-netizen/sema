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
- Manual authenticated Even/Odd purchases using a fresh proposal ID and its ask price as the maximum buy price; only one unresolved/open contract is allowed at a time.
- Uncertain-buy recovery through the Deriv account statement, including recovery of pending and open contract records after reconnect.
- Open-contract streaming through settlement, followed by subscription cleanup and Supabase persistence of contract outcomes, buy/settlement transactions, and balance snapshots.
- Live read-only Even/Odd proposal previews using the selected account currency, configured stake, and 1-tick duration. Proposal IDs and quoted prices are displayed for inspection; no buy request is sent.
- Typed Even/Odd proposal, proposal-buy and open-contract request builders, plus a guard that prevents a second purchase while a previous buy is pending or uncertain.
- Deriv-to-Supabase identity bridge: the server verifies the selected account against the active Deriv OAuth session, provisions a private Supabase Auth identity, and issues a one-time magic-link token to establish the browser session.
- Supabase database schema deployed for profiles, bot configurations, bot sessions, trading contracts, trade transactions, strategy events and session performance reporting; all six application tables have RLS enabled.

## Trading configuration

- Contract duration: 1 tick.
- Amount basis: stake.
- Default/minimum configured stake: 0.35 (account currency is read from the connected Deriv account).
- Strategy confirmation trigger: undecided.

The interface and operating modes remain available. The authenticated Deriv trading workflow (contract verification, proposal, buy, monitoring, and reconciliation) is a separate implementation milestone; the current RUN/Strategy controls select the operating mode but do not yet submit orders.

## Development

```bash
npm install
npm run dev
```

Copy `.env.example` to `.env.local` and configure:

### Supabase

- `NEXT_PUBLIC_SUPABASE_URL`: the Supabase project URL.
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`: the project's publishable key (starts with `sb_publishable_`).
- `SUPABASE_SECRET_KEY`: server-only Supabase secret key (starts with `sb_secret_`). This is used only by the server-side Deriv identity bridge to provision Auth users and issue one-time sign-in tokens. Never put it in a `NEXT_PUBLIC_*` variable or browser bundle.

The publishable key is intended for public application code. Never expose the secret key in browser code. The database schema snapshot is in `supabase/schema.sql`. All six application tables have RLS enabled. Deriv OAuth is the only intended sign-in flow; the server verifies the chosen account against the active Deriv authorization before issuing a Supabase Auth session. A selected Deriv account maps to its own SEMA identity.

### Deriv

- `DERIV_CLIENT_ID`: registered Deriv OAuth application ID.
- `DERIV_REDIRECT_URI`: register this exact callback URL in the Deriv app dashboard (for local development, `http://localhost:3000/api/deriv/auth/callback`).
- `DERIV_SESSION_SECRET`: a random secret of at least 32 characters; generate one with `openssl rand -base64 48`.
- `NEXT_PUBLIC_APP_URL`: local or deployed app origin.

Set the matching environment variables in Vercel for production. The OAuth callback exchanges the authorization code server-side and stores the access token in an encrypted, HttpOnly cookie. Deriv OAuth tokens are not exposed to client JavaScript. Deriv does not issue refresh tokens, so users must reconnect after token expiry. Never expose OAuth secrets or Supabase secret credentials in browser code.

The authenticated WebSocket subscribes to balance and requests the current market's `contracts_for` list. The app checks whether Even and Odd contracts are listed and reports whether the response metadata confirms 1-tick support. If duration metadata is absent, SEMA reports that support is unconfirmed. The Bot Builder can request fresh Even and Odd proposal quotes using the selected account currency and configured stake. A user can manually confirm a purchase; real-account purchases require an additional browser confirmation. SEMA buys by proposal ID and passes the quoted ask price as the maximum price. Quotes older than 10 seconds are rejected, and only one unresolved or open contract is allowed at a time. If the buy response is uncertain, SEMA checks the account `statement`, matching the authorized app ID, stake, side description and transaction time, and blocks another purchase until the outcome is reconciled. Pending and open contract rows are checked after reconnect. Confirmed contracts are monitored with `proposal_open_contract`; on settlement SEMA saves the outcome, profit/payout, transaction and balance snapshot through the user's RLS-scoped Supabase session, then forgets the stream. The RUN and Strategy controls still select the operating mode; automatic continuous RUN and signal-triggered Strategy scheduling are not yet connected. No purchase is made merely by connecting or previewing quotes.

## Saved configurations and account history

Once signed in through Deriv, the Bot Builder can:
- Save multiple named Even/Odd bot configurations to `bot_configs`.
- Restore a saved configuration's stake, operating mode and selected Volatility market.
- Create the user's profile row on first authenticated access.
- Read the latest bot session records from `bot_sessions`.

These reads and writes use the browser's Supabase Auth session and the existing owner-scoped RLS policies. The UI does not use a server secret key for database access. Session history will remain empty until the bot execution lifecycle starts creating sessions. Trading contracts, transactions and performance reporting are already represented in the database schema, but no live order or settlement data is generated yet.

