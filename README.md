# Civic Visibility

Nx monorepo with an Angular frontend (`web`) and Node/Express backend (`api`) for:

- 5-digit U.S. ZIP validation and verification
- ZIP-to-congressional-district mapping
- district officials lookup (U.S. House + Senate)
- pending and recently passed federal legislation lookup
- LLM-powered bill summaries (with fallback mode)

## UI Preview

![District Insight by ZIP Code](docs/images/district-insight-by-zip.png)

## Current Stack

- Nx `22.7.4`
- Angular `21.2.x`
- Node `20.x`

## Data Sources in This Phase

- ZIP verification: `api.zippopotam.us`
- district mapping: U.S. Census Geocoder API
- officials + legislation: GovTrack public API
- bill summaries: OpenAI JS SDK when `OPENAI_API_KEY` is provided, otherwise deterministic fallback summaries

## Getting Started in Two Simple Steps

Install npm packages:

```sh
npm install
```

Serve both apps together (recommended):

```sh
npx nx serve web
```

The `web` app depends on `api:serve`, so both start together. Angular proxies `/api/*` to `http://localhost:3333`.

Serve API only:

```sh
npx nx serve api
```

## Optional Environment Variables

Set these for higher-quality bill summaries:

```sh
OPENAI_API_KEY=...
OPENAI_MODEL=gpt-4.1-mini
```

Without `OPENAI_API_KEY`, the app still works and returns fallback summaries.

## Firebase Note

No personal data is stored. The backend currently caches only district-legislation payloads in memory for performance (30-minute TTL).

This cache layer is intentionally isolated so it can be replaced by Firebase (Firestore/RTDB) in the next phase once Firebase project details are provided.

## License

This project is licensed under the MIT License. See [LICENSE](./LICENSE).
