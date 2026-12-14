// Everything on the map that depends on where the buildings stand, for one district village. Village 0 is
// Valbrume as drawn (lieux.js, monde-data.js); villages 1-6 (tools/bake_villages.py, villages-data.js) put
// the buildings in another order and lay their own road in front of them, so every spot, box, door, chimney
// and glow moves with its building. Villagers walk the road, which never crosses a building's footprint.

import { VILLAGE_DATA } from "./villages-data.js";
import { FRONTS as FRONTS0 } from "./monde-data.js";
import { SPOTS, LISIERE, BUILDINGS, TAVERN, SMOKE, GLOWS, FIRE, ROAD } from "./lieux.js";

// the anchors in Valbrume (tools/village-art/layout.py BASE, SQUARE)
const BASE = { barn: [180, 230], magetower: [560, 348], forge: [860, 215], townhall: [1280, 290], tavern: [1610, 245],
  temple: [2030, 292], barracks: [2470, 262], square: [1560, 350] };
// solid pixels around each anchor: left, right, below (layout.py SOLID)
const SOLID = { barn: [-109, 108, 67], magetower: [-59, 58, 30], forge: [-109, 118, 54], townhall: [-166, 164, 73],
  tavern: [-114, 113, 59], temple: [-161, 134, 77], barracks: [-139, 95, 60] };
// lieux.js keys -> the building they belong to (the market stalls belong to the square)
const OWNER = { tour: "magetower", atelier: "forge", caserne: "barracks", temple: "temple", grange: "barn", etal1: "square",
  hotel: "townhall", taverne: "tavern" };
const SMOKE_OF = ["forge", "tavern", "tavern"];
const GLOW_OF = ["square", "forge", "magetower"];

const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const cache = new Map();

export function village(n) {
  const key = VILLAGE_DATA[n] ? n : 0;
  if (cache.has(key)) return cache.get(key);
  const data = key ? VILLAGE_DATA[key] : null;
  const pos = data?.layout.pos ?? BASE;
  const d = (k) => [pos[k][0] - BASE[k][0], pos[k][1] - BASE[k][1]];
  const mv = (k, p) => { const [dx, dy] = d(k); return [p[0] + dx, p[1] + dy, ...p.slice(2)]; };
  const road = data?.layout.road ?? ROAD;
  const roadS = road.reduce((acc, p, i) => (acc.push(i ? acc[i - 1] + dist(road[i - 1], p) : 0), acc), []);
  const roadY = (u) => {
    for (let i = 0; i < road.length - 1; i++) {
      const [a, ay] = road[i], [b, by] = road[i + 1];
      if (u >= a && u <= b) return ay + ((by - ay) * (u - a)) / (b - a);
    }
    return u < road[0][0] ? road[0][1] : road[road.length - 1][1];
  };
  const footprints = data?.layout.footprints
    ?? Object.fromEntries(Object.entries(SOLID).map(([k, [l, r, below]]) => [k, [BASE[k][0] + l, BASE[k][0] + r, BASE[k][1] - 40, BASE[k][1] + below]]));
  const inside = ([u, v]) => Object.values(footprints).some(([u0, u1, v0, v1]) => u >= u0 && u <= u1 && v >= v0 && v <= v1);
  /** Stops along the road between u0 and u1 (a few px in front of its centre line), never in a footprint. */
  const walk = (u0, u1) => {
    u0 = Math.max(20, u0); u1 = Math.min(2680, u1);
    const us = [u0, ...road.map((p) => p[0]).filter((u) => u > u0 && u < u1), u1];
    const pts = [];
    for (let i = 0; i < us.length; i++) {
      if (i && us[i] - us[i - 1] > 180) { const steps = Math.ceil((us[i] - us[i - 1]) / 160); for (let k = 1; k < steps; k++) { const u = us[i - 1] + ((us[i] - us[i - 1]) * k) / steps; pts.push([Math.round(u), Math.round(roadY(u) + 8)]); } }
      pts.push([Math.round(us[i]), Math.round(roadY(us[i]) + 8)]);
    }
    return pts.filter((p) => !inside(p));
  };
  const sq = pos.square[0], barn = pos.barn[0];
  const swap = Boolean(data?.layout.swap);
  const v = {
    n: key,
    road, roadS, roadY, footprints, inside,
    fronts: data?.fronts ?? FRONTS0,
    at: mv, // a point that belongs to a building (or "square"), moved with it
    spots: Object.fromEntries(Object.entries(SPOTS).map(([k, ps]) => [k, ps.map((p) => mv(OWNER[k], p))])),
    lisiere: Object.fromEntries(Object.entries(LISIERE).map(([k, ps]) => [k, ps.map((p) => mv(OWNER[k], p))])),
    buildings: Object.fromEntries(Object.entries(BUILDINGS).map(([k, b]) => {
      const [x, y] = mv(OWNER[k], b.box);
      return [k, { get nom() { return b.nom; }, box: [x, y, b.box[2], b.box[3]] }];
    })),
    tavern: {
      door: mv("tavern", TAVERN.door),
      // the sign goes on the tavern's open side (the town hall is on its right when the square is swapped)
      sign: swap ? mv("tavern", [TAVERN.door[0] - 190, TAVERN.sign[1]]) : mv("tavern", TAVERN.sign),
    },
    smoke: SMOKE.map((p, i) => mv(SMOKE_OF[i], p)),
    glows: GLOWS.map((g, i) => ({ ...g, at: mv(GLOW_OF[i], g.at) })),
    fire: mv("square", FIRE),
    // villagers: each walks a stretch of road near its place
    walkers: { paysanne: walk(sq - 560, sq + 180), fermier: walk(barn - 130, barn + 380), marchand: walk(sq + 200, sq + 600), garde: walk(sq - 350, sq + 180) },
  };
  cache.set(key, v);
  return v;
}

/** The closest point of a village's road to p: { p, s (arc length), i (segment) }. */
export function onRoad(V, p) {
  let best = null;
  const R = V.road;
  for (let i = 0; i < R.length - 1; i++) {
    const a = R[i], b = R[i + 1];
    const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy;
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2));
    const q = [a[0] + t * dx, a[1] + t * dy];
    const dd = dist(p, q);
    if (!best || dd < best.d) best = { d: dd, p: q, s: V.roadS[i] + t * Math.sqrt(L2), i };
  }
  return best;
}

/** Points from a to b: straight when close, else onto the road, along it, and off it. */
export function route(V, a, b) {
  if (dist(a, b) < 170) return [a, b];
  const ra = onRoad(V, a), rb = onRoad(V, b);
  const pts = [a, ra.p];
  if (ra.s < rb.s) for (let i = ra.i + 1; i <= rb.i; i++) pts.push(V.road[i]);
  else for (let i = ra.i; i > rb.i; i--) pts.push(V.road[i]);
  pts.push(rb.p, b);
  return pts.filter((p, i) => i === 0 || dist(p, pts[i - 1]) > 2);
}
