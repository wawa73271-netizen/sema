# SEMA — Deriv Volatility Trading System

SEMA is a browser-based application for analyzing Deriv Volatility Indices and configuring trading bots.

## Product areas

- **Analyzer** — live market view, tick history, digit distribution, Even/Odd statistics and strategy analysis.
- **Bot Builder** — strategy configuration, continuous RUN mode, STOP controls, trade journal and performance views.

## Planned stack

- Next.js App Router, React and TypeScript
- Tailwind CSS
- Vercel Hobby for deployment
- Supabase for persistence and authentication support
- Deriv API over WebSocket for market data and trading

## Development

```bash
npm install
npm run dev
```

Open http://localhost:3000.

## Initial project defaults

- Market family: Deriv Volatility Indices only
- Initial market: Volatility 75 (1s), subject to confirmation against Deriv's active-symbols API
- Analyzer observation window: 1,000 ticks
- Default and minimum stake: 0.35 (account currency must be selected from the connected Deriv account)
- Trading execution: browser-session only; closing the app stops new purchase requests, while already purchased contracts may continue until settlement

## Safety and implementation notes

The initial milestone is a read-only Analyzer. Live purchases must remain disabled until Deriv authentication, proposal/buy handling, duplicate-purchase protection, contract monitoring, and independent risk controls are implemented and tested on a demo account.

Never commit API tokens, OAuth secrets, Supabase service-role keys, or environment files. Use deployment environment variables and keep privileged keys on the server.

## Environment variables

A template will be added as integrations are implemented. Do not put real credentials in source control.
