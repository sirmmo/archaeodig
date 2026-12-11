# Store art and text

What ArchaeoDig's store pages use, on Wavedash and on itch.io. None of it is part of the game's
builds (`tools/wavedash.sh` and `tools/itch.sh` copy only the game's own folders). Made by
`tools/store/art.mjs` and `tools/store/video.mjs` (Playwright against a local server of the game;
how to run the video's is at its top).

| File | Size | What it shows |
|---|---|---|
| `cover.png` | 1920 × 1080 (16:9) | The title over a turning cut-away block of Marzabotto, its layers in section. |
| `itch-cover.png` | 630 × 500 | The same, closer. |
| `itch-banner.png` | 1920 × 600 | The title over the same. `itch-banner-960.png` is 960 × 300. |
| `screenshot-1-title.png` | 1920 × 1080 | The title. |
| `screenshot-2-terramare.png` | 1920 × 1080 | The light mode at the terramara: the trench through the dark occupation soil and the moat's silt, a find's card. |
| `screenshot-3-bologna.png` | 1920 × 1080 | The recording mode in medieval Bologna: brick walls and cesspits in the trench, a US sheet with its colour chart. |
| `screenshot-4-marzabotto.png` | 1920 × 1080 | The stratigraphy mode at Marzabotto: the trench and the Harris matrix being built. |
| `screenshot-5-phone.png` | 1920 × 1080 | Three phone screens (390 × 844 at 2×, touch): the terramara, Saqqara's mastaba, Göbekli Tepe's enclosure. |
| `screenshot-6-survey.png` | 1920 × 1080 | Ground-penetrating radar at Marzabotto: the 0.70 m depth slice draped on the ground, the house walls showing, the survey panel. |
| `screenshot-7-machine.png` | 1920 × 1080 | The crawler excavator stripping the terramara's topsoil to the first archaeological horizon over a magnetometry map, its swing radius drawn. |
| `screenshot-8-missions.png` | 1920 × 1080 | The mission board: institutions, reputation, missions offered and the ones still locked. |
| `preview.webm` | 1280 × 720, ~42 s, VP8 | A dig at Marzabotto in the stratigraphy mode, in English, the camera turning slowly: the title; a ground-penetrating radar survey, its depth slice swept down until the house walls show on the ground; the crawler excavator stripping the topsoil across a wall; trowel strokes, 12.5 cm each, down beside the wall's pebble footing, its section in the trench's sides; a find lifted with its card; the Harris matrix of the units dug. No sound (browsers record none). |
| `listing.md` | | The store text in Italian and English: title, tagline, short and long description, credits and licences, and the classification for each store. |

## Where each goes

**Wavedash** (Developer Portal, the game's page): cover art `cover.png`; screenshots
`screenshot-1-title.png` to `screenshot-8-missions.png`, in that order; the trailer `preview.webm`; description, genre and tags
from `listing.md`. The game id goes in `wavedash.toml` (empty now) or the repository variable
`WAVEDASH_GAME_ID_ARCHAEODIG`.

**itch.io** (Edit game): cover image `itch-cover.png`; banner `itch-banner.png`; the eight
screenshots; the long description and the credits; the classification from `listing.md`; the HTML5
build pushed by `tools/itch.sh` (`sirmmo/archaeodig:html5`), marked "This file will be played in
the browser", viewport 1280 × 720 with fullscreen and mobile friendly.
