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

Copy `.env.example` to `.env.local` and configure the Deriv OAuth app:

- `DERIV_CLIENT_ID`: registered Deriv OAuth application ID.
- `DERIV_REDIRECT_URI`: register this exact callback URL in the Deriv app dashboard (for local development, `http://localhost:3000/api/deriv/auth/callback`).
- `DERIV_SESSION_SECRET`: a random secret of at least 32 characters; generate one with `openssl rand -base64 48`.
- `NEXT_PUBLIC_APP_URL`: local or deployed app origin.

Set the matching environment variables in Vercel for production. The OAuth callback exchanges the authorization code server-side and stores the access token in an encrypted, HttpOnly cookie. Deriv OAuth tokens are not exposed to client JavaScript. Deriv does not issue refresh tokens, so users must reconnect after token expiry. Never expose OAuth secrets or Supabase service-role credentials in browser code.

The authenticated account WebSocket currently subscribes to balance updates only. No proposal or buy requests are sent by this milestone.
