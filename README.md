# FishZone

Fishing forecast app for Sri Lanka: bite index, live weather and waves, best hours, Smart Bait tips and a map of 30 fishing spots.

- Live weather: [Open-Meteo](https://open-meteo.com) forecast and marine APIs (free for non-commercial use, CC BY 4.0).
- Map: [MapLibre GL](https://maplibre.org) with [OpenFreeMap](https://openfreemap.org) tiles, © OpenStreetMap contributors.
- Hosting: GitHub Pages, no build step. Installable as an app (PWA).

Files: `index.html` (layout and styles), `app.js` (scoring, weather, map), `spots.js` (spots and sources), `sw.js` (offline).

Phase 3: sign-in (Google or email link), catch reports with photos, AI fish scanner, personal log, private pins and community (Supabase).

- `supabase/schema.sql`: tables, security rules and photo storage. Run it once in the Supabase SQL Editor.
- `supabase/functions/identify-fish`: AI species identification. Needs the secret `ANTHROPIC_API_KEY`.
- `config.js`: the Supabase project URL and anon public key.
