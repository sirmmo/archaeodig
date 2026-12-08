# ArchaeoDig

*Uno scavo stratigrafico, un voxel alla volta.* A stratigraphic excavation game in voxels: dig a
site layer by layer, find what it holds, and, if you like, document it the way archaeologists do:
stratigraphic units (US) and their sheets, plans and sections, the Harris matrix, dates from the
finds. Italian by default, English on request. Alone, or many together on one big site, where the
best archaeologist, not the fastest digger, signs the report first.

Play: https://ingmmo.com/archaeodig/ · The engine: [OpenStrata](https://github.com/sirmmo/openstrata)
([documentation](https://ingmmo.com/openstrata/), and [stratigraphy, plainly](https://ingmmo.com/openstrata/stratigraphy.html)).

## What is real and what is game

**Every site is a fictional reconstruction.** The game makes each site by simulating a history
typical of its kind of place, and that stratigraphy is invented:

- **A terramara** (Middle and Recent Bronze Age, Emilian plain, about 1650–1150 BC): the moat, the
  rampart, houses on posts, the dark *terra di terramara*. Inspired by Montale, Santa Rosa di
  Poviglio and Pilastri; not any of them.
- **Marzabotto (Kainua)**, the Etruscan city of the Reno valley: a corner of a block of the planned
  city (streets on a grid, houses on footings of river pebbles with earthen walls, wells), its
  decline, the Gauls, a Roman farm. Inspired by the site and its excavations; not its real record.
- **Medieval Bologna**: a town plot from Roman Bononia and the dark earth to timber houses, brick
  houses with a portico, wells and cesspits (*butti*) full of archaic maiolica and sgraffito, and the
  robbing of the walls.
- **Any archaeological site on OpenStreetMap** (by name, or a tap on the map): the place is real,
  and everyone's heritage; what you dig there is a **generic, imaginary reconstruction** for its kind
  of site (Pre-Pottery Neolithic in the manner of **Göbekli Tepe**, **Egyptian** desert-edge sites
  with mudbrick, sand, Nile silt and shafts, Roman villas, medieval villages, prehistoric
  settlements), never its real stratigraphy. The game says so on the site's card, in the dig and in
  the report, and links to its Wikipedia and Wikidata pages.
- **Sites of chance**: every seed another history.

What is real: the method (Harris's laws and matrix, the Italian *scheda US*, *terminus post quem*
and *ante quem*), the kinds of deposits and structures, and the finds' types and their date ranges,
from the literature (see [DATA.md](DATA.md)).

## How it plays

- **Light**: dig and find. A collection of finds with their dates; no paperwork.
- **Recording**: each layer is a US with its sheet (colour from a chart, texture, compaction,
  inclusions, interpretation, description, a photograph); finds are logged with their US and
  coordinates; plans and sections draw themselves as you dig. Scored on completeness and on
  following the boundaries.
- **Stratigraphy**: you build the Harris matrix (*copre, taglia, riempie, si appoggia a, uguale
  a*), group the US into phases dated by their finds (TPQ) and by radiocarbon from the units above
  (TAQ), take samples (C14, soil, bone), write an interpretation; scored against the true history.
- **Every option on its own**: sheets, plans, photographs, the total station, the sieve, the
  matrix, dating, samples, interpretation, mixing between layers, warnings when digging out of
  sequence, fragile finds, hints, layer outlines, burials, residual and intrusive material, the
  truth at the end, the live score, flying clods, sounds, achievements.

The tools: the **mattock** (fast, 75 cm square and 25 cm deep, breaks things), the **shovel** (50 cm),
the **trowel** (a 75 cm scrape a voxel deep, following the layer you touch), the **brush** (a hand's
breadth, nothing escapes), and the **sieve** for the soil of each US. The voxels are 12.5 cm
(`voxel` in `game/params.toml`; the sites' scripts are written in 25 cm units, so they keep their
size in metres on any grid): small enough that a posthole is a round hole with its post-pipe, a
pit has sloping sides and tip lines in its fill, a wall its faces, courses and footing, a robber
trench follows it, a well its lining, a pillar at Göbekli Tepe its T-shaped head, a mastaba its
mudbrick courses. A dig saved on the old 25 cm grid cannot be replayed on this one: the game says
so and starts afresh. Dig across a boundary and the soil and finds of two layers end up in one bag; take an older
layer while a later one still stands beside it and you are out of sequence. That is the lesson of
stratigraphic excavation, and the game shows it and scores it.

**Finds go to the register and the museum's deposit, never sold.** **Human remains**, where a site
has burials, are recorded (photograph, sheet) and entrusted to the anthropologist: they cannot be
dug with tools, they never enter the collection or its exports, and the game shows them only as a
pale outline. The option *Sepolture* leaves them out of the sites entirely. (Why keep them at all:
burials are part of most sites' stories, and recording them with care is part of the job; why the
option: not everyone wants them in a game, and that is fine.)

## Together

**Scavo condiviso**: one opens a dig (the site and mode chosen on the setup screen, on a bigger
site), the others join with its code. Each claims a trench (first come, first served, decided by
the server); the matrix, the register and the diary are everyone's. At the end of the season the
report is written, and its **author order follows documentation**: sheets, right relations, dated
phases, finds recorded in place, clean digging. The fastest digger with no notes is thanked in the
acknowledgements; whoever neither dug nor wrote is *et al.*

It runs on the Lilienstern realtime server (`wss://lilienstern.fantasymaps.org/rt`); every command
is applied in the room's order in every browser, and their fingerprints are compared.

## Exports

From the **Esporta** panel: the Harris matrix as CSV (a relation table in Italian or English),
GraphML and `.lst` (ArchEd, BASP Harris, Stratify); a [Strata](https://github.com/openhistorymap/strata)
bundle (`.strata.json`, to open in [its viewer](https://www.openhistorymap.org/strata/), which shows
where your matrix contradicts itself: a fine check) and its source folder; the find register as CSV;
plans as GeoJSON and SVG; sections as SVG; the report as Markdown or HTML; your finds as a collection
for [Wunderkammer](https://ingmmo.com/wunderkammer/) (Importa un registro dei reperti); and, at the
end, the truth.

## Develop

No build step. The engine is vendored in `vendor/openstrata/` (`sh tools/vendor-openstrata.sh`
copies it from `../openstrata`).

```sh
npm test                                   # sites, digs in each mode, OSM, exports, texts, builds
python3 -m http.server 8000                # then open http://localhost:8000
sh tools/assemble.sh _site                 # a build (the Pages workflow adds sw.js)
WAVEDASH_DRY_RUN=1 sh tools/wavedash.sh    # the Wavedash build, checked, not uploaded
ITCH_DRY_RUN=1 sh tools/itch.sh            # the itch.io build, the same
node tools/build-icons.mjs                 # the icons (Playwright)
python3 tools/build-atlas.py               # the block textures' atlas (Pillow)
```

`?rt=ws://127.0.0.1:8099/rt` in the address points the shared digs at a local
`lilienstern-server`. `window.__archaeodig` is a hook for tests and scripts.

| | |
|---|---|
| `index.html`, `style.css`, `js/` | the page: `main.js` (setup, the dig, the HUD), `panels.js` (sheets, register, matrix, phases, drawings, diary, team, exports), `paper.js` (the report, the truth), `osmui.js` (OpenStreetMap), `net.js` (shared digs), `sound.js`, `achievements.js`, `install.js`, `wavedash.js` |
| `game/` | the game folder: `game.toml`, `soils.toml`, `finds.toml`, `params.toml`, `formation.gbx`, `sites/*.sfp`, `i18n/`, `osm/suggested.json` |
| `textures/` | the block textures' atlas |
| `store/` | store art and the listing (not in the builds) |

## Credits and licences

- Code: GPL-3.0-or-later (`LICENSE`), like OpenStrata and the author's other games.
- Block textures: [Kenney](https://kenney.nl), *Retro Textures Fantasy*, CC0 1.0
  (`textures/LICENSE-kenney-retro-textures-fantasy.txt`), made grey by `tools/build-atlas.py`.
- [three.js](https://threejs.org) r160, MIT (`vendor/three/`).
- [openachievements](https://github.com/sirmmo/openachievements), MIT (`vendor/openachievements/`).
- Typefaces: Newsreader (Production Type), Courier Prime (Alan Dague-Greene), Barlow Condensed
  (The Barlow Project Authors), SIL Open Font License 1.1 (`fonts/`).
- Map data: © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, ODbL 1.0
  (sites found in the game, and `game/osm/suggested.json`); world maps: [Natural Earth](https://www.naturalearthdata.com/), public domain.
- Taxa: [GBIF](https://www.gbif.org) identifiers for bones and seeds.
- Stratigraphy after E. C. Harris, *Principles of Archaeological Stratigraphy* (1979, 1989), and the
  ICCD's *scheda US*; site and finds references in [DATA.md](DATA.md).
- Icons and finds drawn in code; sounds made with WebAudio. No recordings, no third-party images.
