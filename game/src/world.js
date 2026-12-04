// Starlane Salvage — procedural universe.
// Pure data + math, no DOM. Everything derives from one integer seed,
// so the same seed always rebuilds the same galaxy.

/** Hash an arbitrary string into a 32-bit int, so ?seed=words also works. */
export function hashSeed(s) {
  let h = 2166136261 >>> 0; // FNV-1a
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** mulberry32: small, fast, good-enough-for-a-game 32-bit PRNG. */
function makeRng(seed) {
  if (typeof seed === "string") seed = hashSeed(seed);
  let a = (seed >>> 0) || 1; // never let a 0 seed collapse to a constant stream
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const STAR_NAMES = [
  "Kepler", "Vega", "Antares", "Rigel", "Lyra", "Tethys", "Orion", "Cygnus",
  "Draco", "Pavo", "Hydra", "Corvus", "Altair", "Deneb", "Mira", "Carina",
];
const GREEK = ["Alpha", "Beta", "Gamma", "Delta", "Epsilon", "Zeta", "Eta", "Theta"];

const STAR_COLORS = ["#ffd9a0", "#ffb46b", "#cfe6ff", "#ffffff", "#ff9a76", "#a8c8ff"];
const PLANET_TINTS = [
  "#7fb2ff", "#e0a868", "#8fd9a8", "#c9a0e8", "#e8e0c0", "#e87f7f",
  "#6fb8c8", "#b0b8c0",
];

/** Build one star system: a star, its planets, and nearby asteroid fields. */
export function makeSystem(rng, index) {
  const name =
    `${GREEK[Math.floor(rng() * GREEK.length)]} ${STAR_NAMES[Math.floor(rng() * STAR_NAMES.length)]}` +
    (rng() < 0.5 ? ` ${1 + Math.floor(rng() * 9)}` : "");

  // Systems spread over a wide disc; keep them clear of the origin spawn point.
  const angle = rng() * Math.PI * 2;
  const dist = 900 + rng() * 2600;

  const system = {
    id: `sys-${index}`,
    name,
    x: Math.cos(angle) * dist,
    y: Math.sin(angle) * dist,
    starR: 26 + rng() * 34,
    starColor: STAR_COLORS[Math.floor(rng() * STAR_COLORS.length)],
    planets: [],
    asteroids: [],
  };

  const planetCount = 1 + Math.floor(rng() * 4);
  let orbit = system.starR + 90 + rng() * 60;

  for (let i = 0; i < planetCount; i++) {
    const r = 14 + rng() * 34;
    orbit += 110 + rng() * 220 + r;

    system.planets.push({
      id: `${system.id}-p${i}`,
      name: `${name} ${["I", "II", "III", "IV"][i]}`,
      orbit,
      phase: rng() * Math.PI * 2,
      // angular speed shrinks with distance: inner planets sweep faster
      omega: (0.02 + rng() * 0.05) * (1 / Math.sqrt(orbit / 140)),
      r,
      tint: PLANET_TINTS[Math.floor(rng() * PLANET_TINTS.length)],
      rings: rng() < 0.25,
      hasDock: rng() < 0.45, // some planets host a trade dock
    });
  }

  // Asteroid fields hang off the outermost orbit.
  const fieldCount = rng() < 0.7 ? 1 : 0;
  for (let f = 0; f < fieldCount; f++) {
    const fieldOrbit = orbit + 200 + rng() * 500;
    const count = 4 + Math.floor(rng() * 9);
    const basePhase = rng() * Math.PI * 2;
    for (let i = 0; i < count; i++) {
      const spread = (rng() - 0.5) * 0.7;
      const orbitOffset = (rng() - 0.5) * 260;
      system.asteroids.push({
        id: `${system.id}-a${f}-${i}`,
        orbit: fieldOrbit + orbitOffset,
        phase: basePhase + spread,
        omega: (0.008 + rng() * 0.02) * (rng() < 0.5 ? 1 : -1),
        r: 10 + rng() * 22,
        spin: (rng() - 0.5) * 0.02,
        shape: 5 + Math.floor(rng() * 4), // polygon vertex count
        wobble: rng() * Math.PI * 2,
      });
    }
  }

  return system;
}

/** Build the whole galaxy for a given seed. */
export function makeGalaxy(seed = 1337, systemCount = 6) {
  const rng = makeRng(seed);
  const systems = [];
  for (let i = 0; i < systemCount; i++) systems.push(makeSystem(rng, i));
  return {
    seed,
    systems,
    // world-space extents, used by the minimap and by the spawn logic
    bounds: { minX: -4200, maxX: 4200, minY: -4200, maxY: 4200 },
  };
}

/** Absolute position of a body orbiting its system's star. */
export function bodyPos(system, body, t) {
  const a = body.phase + body.omega * t;
  return {
    x: system.x + Math.cos(a) * body.orbit,
    y: system.y + Math.sin(a) * body.orbit,
  };
}

/** Resource node: scattered clusters of salvage ore drifting in deep space. */
export function makeResources(rng, galaxy) {
  const nodes = [];
  let n = 0;

  // Seed one cluster right beside every dock-bearing planet. The ship spawns at
  // such a planet, so the first frame always shows ore to fly at instead of an
  // empty field that contradicts the "collect green ore" prompt.
  for (const sys of galaxy.systems) {
    for (const p of sys.planets) {
      if (!p.hasDock) continue;
      const a = p.phase;
      const d = p.orbit + 170;
      const cx = sys.x + Math.cos(a) * d;
      const cy = sys.y + Math.sin(a) * d;
      for (let i = 0; i < 3; i++) {
        const spread = (rng() - 0.5) * 180;
        nodes.push({
          id: `ore-${n}`,
          x: cx + Math.cos(a + Math.PI / 2) * spread,
          y: cy + Math.sin(a + Math.PI / 2) * spread,
          r: 9 + rng() * 5,
          value: 1 + Math.floor(rng() * 3),
          spin: rng() * Math.PI * 2,
        });
        n++;
      }
    }
  }

  for (const sys of galaxy.systems) {
    const clusters = 1 + Math.floor(rng() * 2);
    for (let c = 0; c < clusters; c++) {
      const a = rng() * Math.PI * 2;
      const d = sys.starR + 260 + rng() * 700;
      const cx = sys.x + Math.cos(a) * d;
      const cy = sys.y + Math.sin(a) * d;
      const perCluster = 2 + Math.floor(rng() * 3);
      for (let i = 0; i < perCluster; i++) {
        nodes.push({
          id: `ore-${n}`,
          x: cx + (rng() - 0.5) * 240,
          y: cy + (rng() - 0.5) * 240,
          r: 9 + rng() * 5,
          value: 1 + Math.floor(rng() * 3),
          spin: rng() * Math.PI * 2,
        });
        n++;
      }
    }
  }
  return nodes;
}

export { makeRng };
