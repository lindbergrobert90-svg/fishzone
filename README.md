# FishZone

Fishing forecast app for Sri Lanka: bite index, live weather and waves, best hours, Smart Bait tips and a map of 30 fishing spots.

- Live weather: [Open-Meteo](https://open-meteo.com) forecast and marine APIs (free for non-commercial use, CC BY 4.0).
- Map: [MapLibre GL](https://maplibre.org) with [OpenFreeMap](https://openfreemap.org) tiles, © OpenStreetMap contributors.
- Satellite view: [Sentinel-2 cloudless](https://s2maps.eu) 2016 by EOX IT Services GmbH (CC BY 4.0). Newer years are licensed for non-commercial use only.
- Depths: `depth.json`, simplified from the GEBCO 2026 Grid, GEBCO Compilation Group (2026), doi:10.5285/4f68d5c7-45eb-f999-e063-7086abc036fa. Free for commercial use with credit. Not for navigation.
- Hosting: GitHub Pages, no build step. Installable as an app (PWA).

Files: `index.html` (layout and styles), `app.js` (scoring, weather, map), `spots.js` (spots and sources), `sw.js` (offline).

Phase 3: sign-in (Google or email link), catch reports with photos, AI fish scanner, personal log, private pins and community (Supabase).

- `supabase/schema.sql`: tables, security rules and photo storage. Run it once in the Supabase SQL Editor.
- `supabase/hidden-spots.sql`: update for databases created before 25 Dec 2026; keeps hidden spots private.
- `supabase/catch-depth.sql`: adds the optional water depth to catches (run after `hidden-spots.sql`).
- `supabase/functions/identify-fish`: AI species identification. Needs the secret `ANTHROPIC_API_KEY`.
- `config.js`: the Supabase project URL and anon public key.
