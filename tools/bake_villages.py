"""Bake the district villages: the same Valbrume layout with every building's roof in its own random
colour, one village per seed, into mods/world-of-codecraft/art/monde/v<n>/. The main village
(art/monde/) is village 0 and isn't touched.

  tools/village-art/build_assets.sh            # once: the base sprites
  tools/village-art/.venv/bin/python tools/bake_villages.py [count=6]

Each village gets a work folder under tools/village-art/villages/v<n>/ (git-ignored): the base sprites,
with the buildings re-rendered under ROOFS (see tex.py), then tools/bake_world.py runs there."""
import colorsys, json, os, random, shutil, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
ART = os.path.join(HERE, "village-art")
PY = os.path.join(ART, ".venv", "bin", "python")

# roof colours to draw from (each village shuffles them, then nudges the hue a little)
PALETTE = ["#c4482f", "#3f6aa8", "#4a4f63", "#6b3fb0", "#e0a32a", "#3f7f5a", "#2f8a8a", "#8a2a3a",
           "#c98a2a", "#7a3a6a", "#3a3a44", "#4f9a86", "#5a8ac8", "#a8542a", "#6a7a3a", "#b45a6a"]
# building -> (its main roof palette ids, a darker ridge id or None)
ROOFED = {"tavern": (["5"], "30"), "townhall": (["6"], None), "magetower": (["49"], None), "forge": (["30"], None),
          "barracks": (["5"], None), "temple": (["50"], None), "barn": (["30"], None), "well": (["5"], None),
          "noticeboard": (["5"], None)}


def nudge(hexc, rnd, dh=0.025, dark=1.0):
    r, g, b = (int(hexc[i:i + 2], 16) / 255 for i in (1, 3, 5))
    h, l, s = colorsys.rgb_to_hls(r, g, b)
    h = (h + rnd.uniform(-dh, dh)) % 1
    l = max(0.12, min(0.7, l * rnd.uniform(0.92, 1.08) * dark))
    r, g, b = colorsys.hls_to_rgb(h, l, s)
    return "#%02x%02x%02x" % (round(r * 255), round(g * 255), round(b * 255))


def village(n):
    rnd = random.Random(f"valbrume-{n}")
    colours = PALETTE[:]
    rnd.shuffle(colours)
    work = os.path.join(ART, "villages", f"v{n}")
    shutil.rmtree(work, ignore_errors=True)
    os.makedirs(work)
    for f in os.listdir(ART):  # the art's code, shared
        if f.endswith(".py"):
            os.symlink(os.path.join(ART, f), os.path.join(work, f))
    shutil.copytree(os.path.join(ART, "assets"), os.path.join(work, "assets"))
    roofs = {}
    procs = []
    for k, (name, (ids, ridge)) in enumerate(ROOFED.items()):
        main = nudge(colours[k % len(colours)], rnd)
        env = {i: main for i in ids}
        if ridge:
            env[ridge] = nudge(main, rnd, 0, 0.6)
        roofs[name] = main
        out = os.path.join(work, f"p-{name}")
        procs.append(subprocess.Popen([PY, "buildings.py", name], cwd=work, stdout=subprocess.DEVNULL,
                                      env={**os.environ, "OUT": out, "ROOFS": json.dumps(env)}))
    for p in procs:
        if p.wait() != 0:
            sys.exit(f"village {n}: a building failed to render")
    meta = json.load(open(os.path.join(work, "assets", "meta.json")))
    for name in ROOFED:
        d = os.path.join(work, f"p-{name}")
        for f in os.listdir(d):
            if f.endswith(".png"):
                shutil.copy(os.path.join(d, f), os.path.join(work, "assets", f))
        meta.update(json.load(open(os.path.join(d, "meta.json"))))
        shutil.rmtree(d)
    json.dump(meta, open(os.path.join(work, "assets", "meta.json"), "w"), indent=1)
    subprocess.run([PY, os.path.join(HERE, "bake_world.py")], check=True,
                   env={**os.environ, "ART": work, "VILLAGE": str(n)})
    print(f"village {n}:", ", ".join(f"{k} {v}" for k, v in roofs.items()), flush=True)


if __name__ == "__main__":
    count = int(sys.argv[1]) if len(sys.argv) > 1 else 6
    for n in range(1, count + 1):
        village(n)
