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
- **The ruins of an [OpenDorf](https://ingmmo.com/opendorf/) realm** (see below): a villa, a village,
  a settlement, and three kinds of place of their own, a **harbour** (a Roman mole and a jetty on
  piles, the basin's silts, a medieval landing with oyster middens), a **fen** (peat, a Late Bronze
  Age post alignment and brushwood causeway, bronzes and worked wood kept by the wet) and a **wreck
  on the shore**, dug at low tide (not an underwater excavation): a flat-bottomed barge of the
  Romano-Celtic tradition stranded with its cargo of olive-oil amphorae. Imaginary, like the realm.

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

## Ground sensors

Before (and while) digging, the ground can be surveyed, as archaeologists do (Gaffney and Gater
2003; Historic England's guidance). Each layer has physical properties (from its soil, or set in
`game/soils.toml`): magnetic susceptibility, resistivity, permittivity. The instruments read them
from the voxels themselves:

- **Magnetometry** (a fluxgate gradiometer walked along lines): burnt features, hearths and kilns
  stand out, pit and ditch fills a little, iron as dipoles. The data come with noise, striping and
  the heading error between traverses walked up and down; destripe, clip, interpolate.
- **Earth resistance** (a twin-probe frame): walls and stone read high, ditches and damp fills low;
  it reads the top 0.75 m or so.
- **Ground-penetrating radar**: depth slices and radargrams (hyperbolas from stones and metal);
  depths depend on the velocity you assume (calibrate it).
- **The metal detector**, used under archaeological control: it flags metal near the surface, to be
  excavated and recorded in context; never treasure hunting. It also sweeps the spoil heap.
- **The auger and the core**: the sequence in a column (colours, textures, inclusions) without a
  trench; a thin hole that goes in the record.

The map lies on the ground (opacity at will) and in the **Prospezioni** panel. With the flag you
mark what an anomaly might be (pit? wall? hearth?); digging confirms or refutes it, and the score
rewards right interpretations and well-placed trenches (features hit for each square metre opened).
Surveys take time. In **Light** a *scan* draws a heat map; in **Recording** the instruments come
with automatic processing; in **Stratigraphy** you choose the instrument, the line spacing and the
processing. Exports: each map as PNG with its world file and CSV, the anomalies as GeoJSON, placed
at the site's real location.

## Machines

A tracked **mini-digger** (1.5 t) and a **crawler excavator** (13 t), each with a toothless ditching
bucket: what archaeologists use to strip the ploughsoil and the modern overburden, spit by spit
(10 cm, a voxel), under an archaeologist's eye, and to cut evaluation trenches. Tap the start and the
end of a strip; one spit, or *to the horizon* with the **assist**, whose confidence comes from the
surveys and the cores over the strip. You decide when to stop: at the first archaeological horizon.
Too shallow leaves topsoil to dig by hand; **too deep truncates features and destroys finds and
contexts: machining too deep is the classic sin**, and the score (the whole season's, not only its
part) and the report say so. The spoil goes to a heap (off the site; dumped on the site it buries
ground nobody can dig); the tracks keep off open trenches and baulks, and an edge they come too
close to collapses. Nobody stands within the arm's swing. The operator may chat (an option).

## Missions and a career

Institutions offer **missions**: a site, a research question, a season of so many days, a grant.
The grant's **tier** decides the toolkit: a small grant (or crowdfunding) pays for hand tools, the
sieve and the auger; a medium one for the total station, magnetometry, earth resistance, a
mini-digger for a few days, some radiocarbon dates and specialists; a large (ERC-like) one for the
radar, the excavator, many samples and analyses (pottery, zooarchaeology, palaeobotany,
anthropology) and a bigger team (more done in a day; more seats online). Rescue archaeology for a
town council comes with machines and a deadline, a developer pressing. The objectives are judged
against the truth and your record (partial success counts); the funder judges the report by them,
your documentation and what the institution values; the verdict builds your reputation with it,
which opens bigger grants and the permits for prestigious sites (Göbekli Tepe, Saqqara). The
career screen keeps the missions on offer and your CV of publications. Tiers, institutions,
programmes and missions are data, in `game/missions.toml`.

**Not affiliated.** The University of Bologna, Sapienza University of Rome, the University of
Chicago and Stanford University are real places of learning, named neutrally as the game's
fiction: none of them runs, funds or endorses ArchaeoDig, and no mission describes a real project
of theirs. The other institutions have descriptive names (a German archaeological institute, a
French mission, a university in Şanlıurfa, a town council, a volunteers' association), and the
funding programmes are made up (PRIN-like, ERC-like, a private foundation, crowdfunding).

Missions and funding limits are options like the rest (missions off: a free dig; limits off: a
sandbox); in Light a mission is optional, in Recording its objectives are simple, in Stratigraphy
they are scored in full.

## Together

**Scavo condiviso**: one opens a dig (the site and mode chosen on the setup screen, on a bigger
site), the others join with its code. Each claims a trench (first come, first served, decided by
the server); the matrix, the register and the diary are everyone's. At the end of the season the
report is written, and its **author order follows documentation**: sheets, right relations, dated
phases, finds recorded in place, clean digging. The fastest digger with no notes is thanked in the
acknowledgements; whoever neither dug nor wrote is *et al.*

A machine is one operator's at a time: the controls are claimed through the server (first come,
first served) and handed back; its strokes travel like hand strokes, in the room's order. Nobody
digs within its arm's swing. A mission chosen by whoever opens the room applies to everyone (its
toolkit, its season), and the report thanks its funder.

It runs on the Lilienstern realtime server (`wss://lilienstern.fantasymaps.org/rt`); every command
is applied in the room's order in every browser, and their fingerprints are compared.

## From OpenDorf

[OpenDorf](https://ingmmo.com/opendorf/), the game of a realm's hex tiles by the same author, links
a tile's ruins here:

```
https://ingmmo.com/archaeodig/?from=opendorf&site=<kind>&seed=<dig seed>&name=<site name>&realm=<realm seed>&realmName=<realm name>&back=<url back to the realm>
```

- `site`: `villa` (the generic Roman villa), `village` (the medieval village), `settlement` (the
  prehistoric settlement), `harbour`, `fen`, `wreck` (`game/sites/opendorf.sfp`); anything else is a
  villa. The map from kind to site is `SITE_OF` in `js/opendorf.js`, the only place it is decided.
- `seed` (e.g. `myrealm-3--2`, the realm's seed and the tile): the same seed, the same site. Without
  one the link is ignored and the title page shows as usual.
- `name`, `realmName`: plain text, at most 60 characters, shown escaped. `back`: only an http(s)
  URL is taken, else ignored.

The dig starts at once, in **Light**, or is resumed from its own save. OpenDorf's digs have save
slots of their own (localStorage `opendorf.digs`, an index, and `opendorf.dig.<hash>`, one save
each, keyed by the site and the dig seed): a link from OpenDorf never touches the player's own dig,
which *Continua lo scavo* still resumes. At most 6 OpenDorf digs are kept, the oldest dropped (its
finds stay handed on); when the browser's storage is full the oldest OpenDorf dig goes and it tries
once more, never the player's own save. The title page lists them, *Scavi da OpenDorf* (*OpenDorf
digs*), with the site's and the realm's names and the date, each to resume. An OpenDorf dig left in
the player's slot by an older version moves to its own slot when the game starts. It is marked as OpenStreetMap's are (`meta.kind = 'opendorf'`, with the
realm, its name and the way back): the site's card and the report say it is an imaginary
reconstruction. A **Back to your realm** link (*Torna al tuo regno*) sits in the HUD and on the
report when `back` was given.

Its finds go on to **Wunderkammer**, which is served on the same origin: a few seconds after the
finds change, the dig's register, exactly the collection *Esporta → Wunderkammer* makes (drawings
included, human remains never), is kept in localStorage under `opendorf.finds`:

```
{ "v": 1, "realms": { "<realm seed>": { "name": "<realm name>", "back": "<url>", "updated": "<ISO>",
    "digs": { "<dig seed>": { "site": "<kind>", "name": "<site name>", "updated": "<ISO>", "collection": { ... } } } } } }
```

At most 12 digs a realm, 8 realms and about 1.5 million characters in all (the three games share
the origin's storage, and ArchaeoDig's own save comes first), the oldest dropped; when the browser's
storage is full the oldest dig goes and it tries once more. Shared digs never write it. Wunderkammer, opened from the
realm's Academy, offers them to the player's museum.

## Exports

From the **Esporta** panel: the Harris matrix as CSV (a relation table in Italian or English),
GraphML and `.lst` (ArchEd, BASP Harris, Stratify); a [Strata](https://github.com/openhistorymap/strata)
bundle (`.strata.json`, to open in [its viewer](https://www.openhistorymap.org/strata/), which shows
where your matrix contradicts itself: a fine check) and its source folder; the find register as CSV;
plans as GeoJSON and SVG; sections as SVG; the survey maps as PNG with world files, their readings
as CSV, the interpreted anomalies and the machine's stripping as GeoJSON; the report as Markdown or
HTML (with sections on the survey and the machining); your finds as a collection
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
| `index.html`, `style.css`, `js/` | the page: `main.js` (setup, the dig, the HUD; OpenDorf's links and the hand-off), `opendorf.js` (OpenDorf's links, kinds of site, the hand-off store: no page, tested in Node), `panels.js` (sheets, register, matrix, phases, drawings, diary, team, exports), `fieldwork.js` (the survey, the auger, the detector, the marks, the machines), `career.js` (missions, briefings, the verdict, the CV), `paper.js` (the report, the truth), `osmui.js` (OpenStreetMap), `net.js` (shared digs), `sound.js`, `achievements.js`, `install.js`, `wavedash.js` |
| `game/` | the game folder: `game.toml`, `soils.toml`, `finds.toml`, `fieldwork.toml` (instruments, machines), `missions.toml` (tiers, institutions, programmes, missions), `params.toml`, `formation.gbx`, `sites/*.sfp`, `i18n/`, `osm/suggested.json` |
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
- [OpenDorf](https://ingmmo.com/opendorf/) and [Wunderkammer](https://ingmmo.com/wunderkammer/), sibling games by the same author.
- Map data: © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, ODbL 1.0
  (sites found in the game, and `game/osm/suggested.json`); world maps: [Natural Earth](https://www.naturalearthdata.com/), public domain.
- Taxa: [GBIF](https://www.gbif.org) identifiers for bones and seeds.
- Stratigraphy after E. C. Harris, *Principles of Archaeological Stratigraphy* (1979, 1989), and the
  ICCD's *scheda US*; site and finds references in [DATA.md](DATA.md).
- Icons and finds drawn in code; sounds made with WebAudio. No recordings, no third-party images.
