"""Village layouts. In Valbrume the road is lieux.js ROAD; elsewhere the seven buildings take a random order along
it, and the road is then laid in front of them all (never through a footprint). The town hall and tavern stay together on the stone square
(either way round), with its well, campfire, stalls and notice board; the fields and fences go with the
barn, the forest paths with the forge, tavern and barracks.

LAYOUT='{"seed": 3}' (tools/bake_villages.py) picks one; no LAYOUT is the original Valbrume."""
import json, os, random

ROAD = [(0, 330), (200, 320), (420, 372), (640, 345), (900, 330), (1060, 360), (1350, 380), (1500, 372),
        (1610, 392), (1720, 360), (1900, 350), (2150, 372), (2330, 340), (2560, 330), (2700, 300)]
# the original anchors (screen u, v of each building's feet point)
BASE = {"barn": (180, 230), "magetower": (560, 348), "forge": (860, 215), "townhall": (1280, 290),
        "tavern": (1610, 245), "temple": (2030, 292), "barracks": (2470, 262)}
# The town hall and the tavern stand together on the stone square (anchor: the plaza's centre), in either
# order. The other buildings are blocks of their own.
SQUARE = (1560, 350)
ON_SQUARE = {False: {"townhall": (-280, -60), "tavern": (50, -105)},  # as in Valbrume
             True: {"tavern": (-245, -105), "townhall": (130, -60)}}   # swapped
# how far each block reaches left and right of its anchor (stalls, well, board included)
BLOCK = {"barn": (-150, 130), "magetower": (-75, 75), "forge": (-120, 120), "square": (-610, 410),
         "temple": (-150, 140), "barracks": (-130, 140)}
LEFT, RIGHT = 40, 2690  # the river runs past 2700
# props that belong to the square (the plaza, its well, campfire, stalls and notice board)
OWNER = {"well": "square", "campfire": "square", "stall-red": "square", "stall-blue": "square",
         "noticeboard": "square", "stall-green": "square", "plaza": "square"}


def road_y(u, road=None):
    road = road or (L["road"] if "L" in globals() else ROAD)
    for (a, ay), (b, by) in zip(road[:-1], road[1:]):
        if a <= u <= b:
            return ay + (by - ay) * (u - a) / (b - a)
    return road[-1][1] if u > road[-1][0] else road[0][1]


CLEAR = 24  # px between a building's lowest solid pixel and the road's centre line (the road is ~17 px either side)
# each building's solid pixels around its anchor: left, right, below (measured on the rendered sprites)
SOLID = {"barn": (-109, 108, 67), "magetower": (-59, 58, 30), "forge": (-109, 118, 54), "townhall": (-166, 164, 73),
         "tavern": (-114, 113, 59), "temple": (-161, 134, 77), "barracks": (-139, 95, 60)}
ROAD_MAX = 384  # keep the road inside the 400-px map


def footprint(name, u, v):
    """The ground a building stands on (screen box u0, u1, v0, v1): nobody walks there, no road runs there."""
    l, r, below = SOLID[name]
    return [u + l, u + r, v - 40, v + below]


def lay_road(pos, rnd):
    """A road in front of every building: through the square's plaza, CLEAR below each footprint elsewhere,
    wandering a little in between, from the west edge to the ford by the river."""
    pts = []
    su, sv = pos["square"]
    spans = [(su - 240, su + 300, sv + 30)]  # across the plaza
    for k in BASE:
        if k in ("townhall", "tavern"):
            continue
        f = footprint(k, *pos[k])
        spans.append((f[0] - 30, f[1] + 30, f[3] + CLEAR))
    spans.sort()
    x = 0
    y = rnd.randint(326, 346)
    pts.append((0, y))
    for (a, b, need) in spans:
        need = min(ROAD_MAX, max(need, rnd.randint(336, 352)))  # near its usual line, lower only where needed
        if a - x > 140:  # a stretch of open ground: wander a little
            pts.append(((x + a) // 2, rnd.randint(328, 356)))
        pts.append((max(a, x + 10), need))
        pts.append((b, need))
        x = b
    pts.append((max(x + 60, 2560), rnd.randint(320, 345)))
    pts.append((2700, 300))  # the ford
    out = []
    for p in pts:  # keep it moving east
        if not out or p[0] > out[-1][0] + 5:
            out.append([int(p[0]), int(p[1])])
    # no steeper than SLOPE: only ever move a point down the screen, so every building stays clear
    SLOPE = 0.45
    for rng_ in (range(1, len(out)), range(len(out) - 2, -1, -1)):
        for i in rng_:
            j = i - 1 if rng_.step == 1 else i + 1
            out[i][1] = max(out[i][1], round(out[j][1] - SLOPE * abs(out[i][0] - out[j][0])))
    return [tuple(p) for p in out]


def make(seed):
    base = {k: list(v) for k, v in BASE.items()}
    if seed is None:
        return {"seed": None, "swap": False, "pos": {**base, "square": list(SQUARE)}, "road": ROAD,
                "footprints": {k: footprint(k, *BASE[k]) for k in BASE}}
    rnd = random.Random(f"valbrume-layout-{seed}")
    meta = json.load(open(os.path.join("assets", "meta.json")))
    order = list(BLOCK)
    while order == list(BLOCK):
        rnd.shuffle(order)
    swap = rnd.random() < 0.5
    width = sum(BLOCK[k][1] - BLOCK[k][0] for k in order)
    slack = (RIGHT - LEFT) - width
    cuts = sorted(rnd.random() for _ in order)
    gaps = [b - a for a, b in zip([0] + cuts, cuts + [1])][:len(order)]
    pos, x = {}, LEFT
    for k, g in zip(order, gaps):
        x += g * slack
        u = round(x - BLOCK[k][0])
        if k == "square":
            pos[k] = [u, SQUARE[1] + rnd.randint(-8, 4)]
        else:
            # as high as fits under the top of the map, give or take; the road comes in front afterwards
            top = meta["b-" + k]["ay"] - 10
            low = min(BASE[k][1], ROAD_MAX - CLEAR - SOLID[k][2])
            pos[k] = [u, max(top, min(low, top + rnd.randint(0, 40)))]
        x += BLOCK[k][1] - BLOCK[k][0]
    su, sv = pos["square"]
    for k, (du, dv) in ON_SQUARE[swap].items():
        pos[k] = [su + du, sv + dv]
    return {"seed": seed, "swap": swap, "pos": pos, "road": lay_road(pos, rnd),
            "footprints": {k: footprint(k, *pos[k]) for k in BASE}}


def current():
    raw = os.environ.get("LAYOUT")
    return make(json.loads(raw).get("seed")) if raw else make(None)


L = current()


def delta(name):
    """How far a building (or a prop that belongs to one) moved from Valbrume."""
    if name in ("stall-red", "stall-blue") and L.get("swap"):  # clear of the town hall's corner
        du, dv = delta("square")
        return (du + 80, dv)
    name = OWNER.get(name, name)
    b = SQUARE if name == "square" else BASE.get(name)
    if b is None:
        return (0, 0)
    return (L["pos"][name][0] - b[0], L["pos"][name][1] - b[1])


def at(name, u, v):
    du, dv = delta(name)
    return (u + du, v + dv)


def seed():
    return 4 if L["seed"] is None else 1000 + L["seed"]
