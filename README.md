# DeepLead Collector

[Open the public app](https://bhuvanbhuvi043.github.io/Deep-Lead-Collector/)

Search for local businesses and export a directory with contact details and source links. The public GitHub Pages build runs in the browser. Try **Hotels in Chennai** or **Hospitals in Tondiarpet, Chennai**. Map View opens on Chennai and fits the pins to each search. Select a pin for a listing or select the map icon in its directory row. Search coverage depends on what has been mapped. Completed runs are saved in the same browser.

## GitHub Pages build

Pages uses Photon for location and listing searches, then reads published contact tags from OpenStreetMap. Each row links back to its map record. Search depth controls the radius and result limit. Available fields can include name, website, phone, email and address. Exports include Excel, CSV and clipboard text.

With Node.js 24 and npm installed, run:

```sh
npm ci
npm run build:pages
npm run preview
```

The static site is in `dist/` and supports subdirectory hosting. The published build is served from the root of the `gh-pages` branch. After building, publish the contents of `dist/` to that branch.

## Full Node application

The included Express server supports Gemini research planning, Google Search grounding, and website enrichment. Google Maps visual search additionally uses a browser-restricted Maps key with the required Places and Maps APIs enabled.

1. Run `npm ci`.
2. Copy `.env.example` to `.env` and configure `GEMINI_API_KEY`. For the interactive Google map, configure `VITE_GOOGLE_MAPS_API_KEY` before building.
3. Run `npm run dev` and open <http://localhost:3000>.
4. To run a production build locally, run `npm run build` followed by `npm start`.

Run `npm test` for the regression tests and `npm run lint` for TypeScript checks.

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright). Location search by [Photon](https://photon.komoot.io/).
