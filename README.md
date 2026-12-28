# Clearpatch

Find out what you can photograph in the night sky from your own back garden, with the trees and houses in the way.

![Garden view: Andromeda setting towards the trees](docs/garden.jpg)

Planetarium apps tell you what is above the horizon. In a garden, the real horizon is next door's roof and a big oak. Clearpatch measures that skyline from open map data, then lists the galaxies, nebulae and star clusters that clear it tonight: when to start, where to point, and what ends the session.

## Run it

You need [Node.js](https://nodejs.org) 22 or later. There are no accounts or API keys.

```bash
npm install
npm run dev
```

Open http://localhost:5173.

## Use it

1. **Find your garden.** Search for it, or share your location. Then drag the tripod to the exact spot. A few metres matter when there is a house beside you.
2. **Check the map.** Trees are green and buildings are blue. If a tree has gone, or a new shed has appeared, use *Clear an area*, *Add tree* or *Add building*.
3. **Set your camera and focal length** under *Camera and limits*, so targets that suit your framing come first.
4. **Pick a target.** Each one shows its clear times, a plain description, and a real photograph of that patch of sky with your camera frame drawn on it.
5. **Open the garden view** to stand at your tripod and look up. Drag to look around, scroll to zoom, and press Play to run through the night.

*Skyline* shows the same thing flattened out, and *Red light* protects your night vision. You can download the skyline as a `.hrz` file for [N.I.N.A.](https://nighttime-imaging.eu)

![Map: measured trees and buildings](docs/map.jpg)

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
- **It does not know about cloud or light pollution.**

## Privacy

There is no Clearpatch server. Your spot and your changes are kept in your browser. To fetch the data, your browser sends the location or search to the services listed below, as any map site does.

## How it works

```
src/geo      latitude and longitude to local metres and the British National Grid
src/data     one file for each outside source
src/scene    surface.ts merges the sources into a 301 x 301 m height grid
             horizon.ts turns that grid into a skyline, every half degree
src/sky      night.ts finds darkness and positions, planner.ts finds and scores clear windows
src/ui       map, skyline chart, target list and 3D garden
```

The score combines clear time, height in the sky, brightness, fit in your frame, and moonlight. See `planTarget` in `src/sky/planner.ts`.

```bash
npm test        # calculations
npm run build   # type check and production build
npm run data    # rebuild the star and target catalogues
```

### Hosting it

`npm run build` makes a static site in `dist`. The global tree-height files can't be read directly by a web page, so `npm run dev` and `npm run preview` pass those requests through. On static hosting, set up the same pass-through and build with `VITE_CANOPY_BASE` pointing at it. Without it, England still works fully, and other places fall back to OpenStreetMap trees.

If you expect many visitors, check the usage policies of the free map services first, or run your own.

## Ideas for later

Cloud forecast, light pollution, multi-night planning, a phone compass mode, and tracing your own skyline with a phone camera.

## Credits

Code is under the [MIT licence](LICENSE). Data keeps its own terms:

- Heights in England: © Environment Agency, [Open Government Licence](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/)
- Global tree heights: Meta and World Resources Institute, [CC BY 4.0](https://registry.opendata.aws/dataforgood-fb-forests/)
- Buildings, trees and place search: © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, ODbL
- Satellite imagery: Esri, Maxar, Earthstar Geographics
- Hills: [Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) on AWS
- Targets: [OpenNGC](https://github.com/mattiaverga/OpenNGC), CC BY-SA 4.0. `public/data/targets.json` is adapted from it and carries the same licence.
- Stars and constellations: [d3-celestial](https://github.com/ofrohn/d3-celestial), BSD
- Sky photographs: Digitized Sky Survey, served by [CDS Strasbourg](https://alasky.cds.unistra.fr/hips-image-services/hips2fits)
- British grid shifts: OSTN15, © Ordnance Survey
- Positions: [Astronomy Engine](https://github.com/cosinekitty/astronomy)
