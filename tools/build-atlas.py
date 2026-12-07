"""Builds textures/atlas.png from Kenney's Retro Textures Fantasy (CC0, kenney.nl): one 64 px
block per material, made grey and evened out so that a unit's soil colour tints it (the game
multiplies each face by its colour). Run from the repository root:
    python3 tools/build-atlas.py [/path/to/kenney_retro-textures-fantasy/PNG]
The slots must match SLOTS in js/main.js (the order is the atlas's)."""
import sys
from PIL import Image, ImageOps, ImageStat

SRC = sys.argv[1] if len(sys.argv) > 1 else '/srv/games/assets/kenney_retro-textures-fantasy/PNG'
SLOTS = [
    ('soil', 'floor_ground_dirt.png'),
    ('sand', 'floor_ground_sand.png'),
    ('gravel', 'floor_stone_sand_random.png'),
    ('stone', 'wall_stone.png'),
    ('brick', 'wall_brick_small_sand.png'),
    ('mudbrick', 'wall_brick_sand_center.png'),
    ('wood', 'floor_wood_planks.png'),
    ('ash', 'floor_stone.png'),
    ('clay', 'floor_tiles_tan_large.png'),
    ('rubble', 'wall_rock.png'),
    ('turf', 'floor_ground_grass.png'),
]
# How much of each texture's own contrast to keep (soils subtle, masonry crisp).
CONTRAST = {'soil': 0.55, 'sand': 0.5, 'gravel': 0.8, 'stone': 0.9, 'brick': 0.9, 'mudbrick': 0.8, 'wood': 0.7, 'ash': 0.45, 'clay': 0.5, 'rubble': 0.9, 'turf': 0.7}
out = Image.new('RGB', (64 * len(SLOTS), 64))
for i, (name, f) in enumerate(SLOTS):
    im = Image.open(f'{SRC}/{f}').convert('RGB').resize((64, 64), Image.NEAREST)
    g = ImageOps.grayscale(im)
    mean = ImageStat.Stat(g).mean[0]
    k = CONTRAST[name]
    # Centre on a light grey, so a colour multiplied by it stays close to itself.
    g = g.point(lambda v: max(0, min(255, int(225 + (v - mean) * k))))
    out.paste(Image.merge('RGB', (g, g, g)), (64 * i, 0))
out.save('textures/atlas.png', optimize=True)
print('textures/atlas.png', out.size, [s for s, _ in SLOTS])
