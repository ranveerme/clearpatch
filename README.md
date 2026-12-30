# Clearpatch

**Try it: [clearpatch.live](https://clearpatch.live)**

Find out what you can photograph in the night sky from your own back garden, with the trees and houses in the way.

![Garden view: Andromeda setting towards the trees, with some cloud about](docs/garden.jpg)

Planetarium apps tell you what is above the horizon. In a garden, the real horizon is next door's roof and a big oak. Clearpatch measures that skyline from open map data, then lists the galaxies, nebulae and star clusters that clear it tonight: when to start, where to point, and what ends the session.

## Run it

You need [Node.js](https://nodejs.org) 22.19 or later. There are no accounts or API keys.

```bash
npm install
npm run dev
```

Open http://localhost:5173.

## Use it

1. **Find your garden.** Type your full address and pick it from the list, or share your location. Then click the exact spot where your tripod stands. A few metres matter when there is a house beside you.
2. **Check the map.** Trees are green and buildings are blue. If a tree has gone, or a new shed has appeared, use *Clear an area*, *Add tree* or *Add building*.
3. **Look at tonight.** The strip runs from sunset to sunrise and shows when it is properly dark, when the Moon is up, and how much cloud is forecast. The further the cloud hangs down, the more of the sky it covers. The same strip sits under every target, so you can compare them.
4. **Set your camera and focal length** under *Your camera*, so targets that suit your framing come first.
5. **Pick a target.** It opens to show the session step by step, and an infrared survey picture of that patch of sky with your camera frame drawn on it. If your lens doesn't suit the target, it suggests a focal length that would.
6. **Open the garden view** to stand at your tripod and look up. Drag to look around, scroll to zoom, and press Play to run through the night.

*Skyline* shows the same thing flattened out, and *Red light* protects your night vision. You can download the skyline as a `.hrz` file for [N.I.N.A.](https://nighttime-imaging.eu)

![Map: measured trees and buildings, and where to point for Andromeda](docs/map.jpg)

## How it knows what is around you

| Where | Trees | Buildings |
|---|---|---|
| England | Environment Agency laser scan, 1 m | Same laser scan |
| Everywhere else | Meta and WRI satellite tree-height map, about 1 m | OpenStreetMap, with a guess where no height is recorded |

Distant hills come from open elevation tiles. The satellite photo is only a picture: heights are never read from it. Google Maps is not used, because it needs a paid key and does not allow this kind of measurement.

### Limits

- **The data has an age.** Scans can be several years old, and trees grow. Check the first few directions by eye.
- **Outside England, heights are estimates.** Treat them as a starting point.
- **Everything is on a 1 m grid.** For something 10 m away, that can shift its top by 2 to 4 degrees. The default 2° safety gap covers part of this.
- **Trees count as solid**, even in winter without leaves.
- **It does not know about light pollution.**

## Privacy

There are no accounts or cookies. Your spot and your changes are kept in your browser. The address you type is not saved, only the spot you click. The weather service gets your position rounded to about a kilometre, and the satellite service to about 10 kilometres. The cloud forecast map downloads the same files for everyone, so it sends nothing about where you are. To fetch the data, your browser sends the location, and the address as you type it, to the services listed below. Outside England, the tree heights come through the website itself, which passes the request on and keeps no logs.

Visits to clearpatch.live are counted with Cloudflare Web Analytics: country, kind of browser, and the site that linked there. It sets no cookies, is never sent an address or a spot, and is skipped if your browser asks not to be tracked. Your own copy counts nothing unless you set `VITE_STATS_TOKEN`.

## Weather

The *Weather* section shows the forecast for your spot: now, the next 24 hours, and the days ahead with the average cloud for each night. It warns you when dew or frost is likely on your lens. Temperatures and wind speeds follow your browser's language: °C and mph for British English, °F and mph for American, and °C and km/h for the rest.

## Clouds

The forecast covers about nine days: hourly for the first two or three, then every six hours. For a night already under way, hours that have passed use the current cloud. Targets that are up during clear hours rank higher. The button beside the view tabs shows the cloud at the time on the slider. Press it to hide the clouds in the sky views and rank targets as if the sky were clear.

Cloud is worked out by direction. The app reads low, middle and high cloud at nine places up to 35 km away, and looks up each layer where your line of sight meets it. So a target in the clear north can beat one in the cloudy south. Low cloud is only seen close by, so it is usually much the same all round.

The amounts are the forecast, but nobody can predict where each cloud will be hours ahead, so the exact shapes in the skyline and garden view are made up.

Press *Cloud map* on the map to see your whole country. You can drag and zoom it, and move through time with the slider or *Play*.

- **Now** shows real clouds: the last two hours from the weather satellite, usually up to 30 to 90 minutes ago, so you can see what is heading your way. It covers Europe, Africa and the Americas. The finest detail is 1 to 3 km.
- **Forecast** shows the next five days, every three hours, anywhere in the world. It comes from ECMWF's global model at about 28 km, the same model behind most of the figures for your own spot. Each step is a download of about half a megabyte.

![Cloud map: real cloud over southern England at night, from the satellite](docs/clouds.jpg)

## How it works

```
src/geo      latitude and longitude to local metres and the British National Grid
src/data     one file for each outside source
src/scene    surface.ts merges the sources into a 301 x 301 m height grid
             horizon.ts turns that grid into a skyline, every half degree
src/sky      night.ts finds darkness and positions, planner.ts finds and scores clear windows
src/ui       map, skyline chart, target list and 3D garden
worker       passes the global tree-height files through to the page
```

The score combines clear time, height in the sky, brightness, fit in your frame, and moonlight. See `planTarget` in `src/sky/planner.ts`.

```bash
npm test        # calculations
npm run build   # type check and production build
npm run data    # rebuild the star and target catalogues
```

### Hosting it

The project is set up for [Cloudflare Workers](https://developers.cloudflare.com/workers/static-assets/). The free plan is enough to start: the pages themselves are free and unlimited, and only tree heights outside England count towards its 100,000 requests a day. Each new spot there uses about 20.

1. **Get a free ArcGIS key.** Address search and the satellite photo come from Esri, whose terms ask public sites to use a key. Create one with the *basemaps* and *geocoding* privileges, and restrict it to your web address, because visitors can see it. Copy `.env.example` to `.env` and put the key in `VITE_ESRI_TOKEN`.
2. **Set your own links** in `src/support.ts`: a donation page and an affiliate scheme. The donation page is currently Clearpatch's own, so change it for your copy, or leave it empty to hide the button. Shop links stay hidden until you add a scheme, and are labelled as adverts.
3. **Set your address** in `cloudflare.config.ts`. Replace the `domains` with one in your own Cloudflare account, or delete that line to get a free address like `clearpatch.your-name.workers.dev`. The first part comes from `name`.
4. **Sign in and put it online.**

```bash
npx cf auth login
npm run deploy
```

To check everything first without uploading, run `npx cf deploy --dry-run`.

Using another host? Upload the `assets` folder that `npm run build` makes inside `.cloudflare/output/v1/workers/default`. Tree heights outside England need `worker/index.ts` or something like it. Without it, those places fall back to OpenStreetMap trees. If you run it at a different address, set `VITE_CANOPY_BASE`.

The data sources were chosen so that a site that earns money can use them. One needs care as you grow: building outlines come from [Private.coffee](https://overpass.private.coffee), which welcomes commercial use, with the main OpenStreetMap query server as a backup. That second server asks commercial sites to run their own or pay for one, so do that if you get busy.

## Ideas for later

Light pollution, multi-night planning, a phone compass mode, and tracing your own skyline with a phone camera.

## Credits

Code is under the [MIT licence](LICENSE). Data keeps its own terms:

- Heights in England: © Environment Agency, [Open Government Licence](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/)
- Global tree heights: Meta and World Resources Institute, [CC BY 4.0](https://registry.opendata.aws/dataforgood-fb-forests/)
- Address search: Esri, with [Photon](https://photon.komoot.io) as backup
- Buildings and trees: © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, ODbL
- Satellite imagery: Powered by Esri. Esri, Maxar, Earthstar Geographics
- Hills: [Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) on AWS
- Cloud forecast: based on data from [MET Norway](https://api.met.no/), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)
- Satellite pictures: contains modified [EUMETSAT](https://view.eumetsat.int/) Meteosat data, CC BY 4.0, and NOAA GOES served by [NASA GIBS](https://earthdata.nasa.gov/gibs)
- Cloud forecast map: based on data and products of [ECMWF](https://www.ecmwf.int/en/forecasts/datasets/open-data), CC BY 4.0
- Coastlines and borders: [Natural Earth](https://www.naturalearthdata.com/), public domain
- Targets: [OpenNGC](https://github.com/mattiaverga/OpenNGC), CC BY-SA 4.0. `public/data/targets.json` is adapted from it and carries the same licence.
- Stars and constellations: [d3-celestial](https://github.com/ofrohn/d3-celestial), BSD
- Sky pictures: [unWISE / NASA/JPL-Caltech / D. Lang (Perimeter Institute)](https://unwise.me/), CC BY 4.0, served by [CDS Strasbourg](https://alasky.cds.unistra.fr/hips-image-services/hips2fits)
- British grid shifts: OSTN15, © Ordnance Survey
- Positions: [Astronomy Engine](https://github.com/cosinekitty/astronomy)
