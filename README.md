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

Configure Vercel and Supabase before adding server-side OAuth credentials. Never expose Deriv OAuth secrets, access tokens, or Supabase service-role credentials in browser code.
