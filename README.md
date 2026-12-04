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
- Supabase browser/server client foundations using the project URL and publishable key.

## Trading configuration

- Contract duration: 1 tick.
- Amount basis: stake.
- Default/minimum configured stake: 0.35 (account currency is read from the connected Deriv account).
- Strategy confirmation trigger: undecided.

The interface and operating modes remain available. The authenticated Deriv trading workflow (OAuth, account selection, contract verification, proposal, buy, monitoring, and reconciliation) is a separate implementation milestone; the current RUN/Strategy controls select the operating mode but do not yet submit orders.

## Development

```bash
npm install
npm run dev
```

Copy `.env.example` to `.env.local` and configure:

### Supabase

- `NEXT_PUBLIC_SUPABASE_URL`: the Supabase project URL.
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`: the project's publishable key (starts with `sb_publishable_`).

The publishable key is intended for public application code. Never put a Supabase secret key or legacy service-role key in a `NEXT_PUBLIC_*` variable or browser bundle. Private tables must have appropriate Row Level Security (RLS) policies. Supabase clients are wired, but SEMA's application tables and persistence workflows still need to be defined and migrated.

### Deriv

- `DERIV_CLIENT_ID`: registered Deriv OAuth application ID.
- `DERIV_REDIRECT_URI`: register this exact callback URL in the Deriv app dashboard (for local development, `http://localhost:3000/api/deriv/auth/callback`).
- `DERIV_SESSION_SECRET`: a random secret of at least 32 characters; generate one with `openssl rand -base64 48`.
- `NEXT_PUBLIC_APP_URL`: local or deployed app origin.

Set the matching environment variables in Vercel for production. The OAuth callback exchanges the authorization code server-side and stores the access token in an encrypted, HttpOnly cookie. Deriv OAuth tokens are not exposed to client JavaScript. Deriv does not issue refresh tokens, so users must reconnect after token expiry. Never expose OAuth secrets or Supabase secret/service-role credentials in browser code.

The authenticated account WebSocket currently subscribes to balance updates only. No proposal or buy requests are sent by this milestone.
