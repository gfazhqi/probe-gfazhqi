// Starlane Salvage — 2D canvas space game.
// Owns: the loop, input, camera, physics, collision, HUD, minimap.

import { makeGalaxy, makeResources, makeRng, bodyPos, hashSeed } from "./world.js";

const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");
const hud = document.getElementById("hud");
const status = document.getElementById("status");

// ---- seed from ?seed= so a run is reproducible ------------------------------
const params = new URLSearchParams(location.search);
const seedParam = params.get("seed");
const SEED = seedParam ? hashSeed(seedParam) : 1337;
const galaxy = makeGalaxy(SEED, 6);
const rng = makeRng(SEED ^ 0x9e3779b9);
let oreNodes = makeResources(rng, galaxy);

// ---- tunables ---------------------------------------------------------------
const THRUST = 620;       // px/s^2
const DRAG = 0.62;        // per second velocity decay
const MAX_SPEED = 520;
const HULL_MAX = 100;
const HIT_DAMAGE = 14;
const PICKUP_RADIUS_PAD = 6;

// ---- world state ------------------------------------------------------------
const ship = { x: 120, y: 120, vx: 0, vy: 0, r: 12, hull: HULL_MAX, angle: -Math.PI / 2 };
let cargo = 0, score = 0;
let dockedTo = null;
const pickups = [];   // short-lived floating "+N" labels
const stars = seedStarfield(320);
let worldT = 0;
let elapsed = 0;
const keys = new Set();

// Spawn next to a dock-bearing planet instead of in empty space, so the player
// has ore and a bank target in sight on the first frame.
const SPAWN = (function findSpawn() {
  let best = null;
  for (const sys of galaxy.systems) {
    for (const p of sys.planets) {
      if (!p.hasDock) continue;
      // prefer systems nearer the middle of the galaxy: busier view, quicker return
      const cost = Math.hypot(sys.x, sys.y) * 0.35 + p.orbit;
      if (!best || cost < best.cost) best = { sys, planet: p, cost };
    }
  }
  if (!best) return { x: 120, y: 120 };
  const a = best.planet.phase; // just outside the dock planet's orbit
  return {
    x: best.sys.x + Math.cos(a) * (best.planet.orbit + 150),
    y: best.sys.y + Math.sin(a) * (best.planet.orbit + 150),
  };
})();
ship.x = SPAWN.x;
ship.y = SPAWN.y;

// ---- input ------------------------------------------------------------------
const KEYMAP = {
  ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right",
  KeyW: "up", KeyS: "down", KeyA: "left", KeyD: "right",
};
addEventListener("keydown", (e) => {
  const k = KEYMAP[e.code];
  if (k) { keys.add(k); e.preventDefault(); }
  if (e.code === "Space") { e.preventDefault(); e.repeat || interact(); }
  if (e.code === "KeyR" && !e.repeat) respawn();
});
addEventListener("keyup", (e) => { const k = KEYMAP[e.code]; if (k) keys.delete(k); });
addEventListener("blur", () => keys.clear());

function seedStarfield(count) {
  const s = makeRng(SEED >> 3);
  const out = [];
  for (let i = 0; i < count; i++) {
    out.push({ x: s(), y: s(), depth: 0.15 + s() * 0.55, size: s() * 1.6 + 0.4 });
  }
  return out;
}

function respawn() {
  ship.x = SPAWN.x; ship.y = SPAWN.y; ship.vx = 0; ship.vy = 0;
  ship.hull = HULL_MAX; cargo = 0; dockedTo = null;
}

// ---- math helpers -----------------------------------------------------------
function len(x, y) { return Math.hypot(x, y); }
function dist2(ax, ay, bx, by) { const dx = ax - bx, dy = ay - by; return dx * dx + dy * dy; }

// ---- simulation -------------------------------------------------------------
function update(dt) {
  worldT += dt;
  elapsed += dt;

  if (dockedTo) {
    // Held in place while docked; thrust released.
    ship.vx = ship.vy = 0;
    return;
  }

  let ax = 0, ay = 0;
  if (keys.has("left")) ax -= 1;
  if (keys.has("right")) ax += 1;
  if (keys.has("up")) ay -= 1;
  if (keys.has("down")) ay += 1;
  const a = len(ax, ay);
  if (a > 0) {
    ax /= a; ay /= a; // diagonals must not be faster
    ship.vx += ax * THRUST * dt;
    ship.vy += ay * THRUST * dt;
    ship.angle = Math.atan2(ay, ax);
  }

  // exponential drag, frame-rate independent
  const damp = Math.pow(DRAG, dt);
  ship.vx *= damp; ship.vy *= damp;

  const sp = len(ship.vx, ship.vy);
  if (sp > MAX_SPEED) {
    ship.vx = (ship.vx / sp) * MAX_SPEED;
    ship.vy = (ship.vy / sp) * MAX_SPEED;
  }

  ship.x += ship.vx * dt;
  ship.y += ship.vy * dt;

  collide(dt);
  collect();
}

function collide(dt) {
  for (const sys of galaxy.systems) {
    // star: solid, burns
    if (dist2(ship.x, ship.y, sys.x, sys.y) < (sys.starR + ship.r) ** 2) {
      const dx = ship.x - sys.x, dy = ship.y - sys.y, d = len(dx, dy) || 1;
      ship.x = sys.x + (dx / d) * (sys.starR + ship.r + 2);
      ship.y = sys.y + (dy / d) * (sys.starR + ship.r + 2);
      damage(HIT_DAMAGE * dt * 3);
      ship.vx *= 0.3; ship.vy *= 0.3;
    }

    for (const p of sys.planets) {
      const pos = bodyPos(sys, p, worldT);
      if (dist2(ship.x, ship.y, pos.x, pos.y) < (p.r + ship.r) ** 2) {
        const dx = ship.x - pos.x, dy = ship.y - pos.y, d = len(dx, dy) || 1;
        ship.x = pos.x + (dx / d) * (p.r + ship.r + 2);
        ship.y = pos.y + (dy / d) * (p.r + ship.r + 2);
        // soft landing: bleed velocity instead of destroying the ship
        ship.vx *= 0.4; ship.vy *= 0.4;
        if (p.hasDock && len(ship.vx, ship.vy) < 90) dock(p, sys, pos);
      }
    }

    for (const roid of sys.asteroids) {
      const pos = bodyPos(sys, roid, worldT);
      if (dist2(ship.x, ship.y, pos.x, pos.y) < (roid.r + ship.r) ** 2) {
        const dx = ship.x - pos.x, dy = ship.y - pos.y, d = len(dx, dy) || 1;
        ship.x = pos.x + (dx / d) * (roid.r + ship.r + 2);
        ship.y = pos.y + (dy / d) * (roid.r + ship.r + 2);
        // reflect the velocity component along the impact normal
        const nx = dx / d, ny = dy / d;
        const vn = ship.vx * nx + ship.vy * ny;
        ship.vx -= 1.7 * vn * nx;
        ship.vy -= 1.7 * vn * ny;
        damage(HIT_DAMAGE);
      }
    }
  }
}

function collect() {
  for (let i = oreNodes.length - 1; i >= 0; i--) {
    const o = oreNodes[i];
    if (dist2(ship.x, ship.y, o.x, o.y) < (o.r + ship.r + PICKUP_RADIUS_PAD) ** 2) {
      cargo += o.value;
      score += o.value * 10;
      pickups.push({ x: o.x, y: o.y, life: 0.8, text: `+${o.value}` });
      oreNodes.splice(i, 1);
    }
  }
}

function dock(planet, sys, pos) {
  if (dockedTo) return;
  const banked = cargo * 25;
  score += banked;
  cargo = 0;
  ship.hull = HULL_MAX; // docks also repair
  dockedTo = { planet, sys, pos, banked };
  flash("Docked " + planet.name, `banked ${banked} · hull ${HULL_MAX}`);
}

function interact() {
  if (dockedTo) {
    dockedTo = null;
    // push off gently so the ship does not re-collide with the planet instantly
    const dx = ship.x - dockedToPos().x, dy = ship.y - dockedToPos().y;
    const d = len(dx, dy) || 1;
    ship.vx = (dx / d) * 120;
    ship.vy = (dy / d) * 120;
    flash("Undocked", "good luck out there");
  }
}

function dockedToPos() {
  return bodyPos(dockedTo.sys, dockedTo.planet, worldT);
}

function damage(n) {
  ship.hull -= n;
  if (ship.hull <= 0) {
    ship.hull = 0;
    flash("Hull destroyed", "press R to respawn");
    respawn();
  }
}

let message = { title: "", body: "", life: 0 };
function flash(title, body) { message = { title, body, life: 2.2 }; }

// ---- rendering --------------------------------------------------------------
function resize() {
  const dpr = Math.min(devicePixelRatio || 1, 2);
  canvas.width = Math.floor(innerWidth * dpr);
  canvas.height = Math.floor(innerHeight * dpr);
  canvas.style.width = innerWidth + "px";
  canvas.style.height = innerHeight + "px";
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
addEventListener("resize", resize);
resize();

function render() {
  const w = innerWidth, h = innerHeight;
  // camera follows the ship, clamped to galaxy bounds
  const camX = Math.max(galaxy.bounds.minX, Math.min(galaxy.bounds.maxX, ship.x));
  const camY = Math.max(galaxy.bounds.minY, Math.min(galaxy.bounds.maxY, ship.y));
  const ox = w / 2 - camX, oy = h / 2 - camY;

  ctx.fillStyle = "#05060c";
  ctx.fillRect(0, 0, w, h);

  drawStarfield(ox, oy, w, h);

  for (const sys of galaxy.systems) drawSystem(sys, ox, oy);

  // ore nodes: a soft halo plus a pulsing core, so they read as targets
  // against the 1px starfield rather than blending into it
  for (const o of oreNodes) {
    const x = o.x + ox, y = o.y + oy;
    if (x < -60 || y < -60 || x > w + 60 || y > h + 60) continue;
    const pulse = 0.75 + Math.sin(elapsed * 3 + o.spin) * 0.25;

    const halo = ctx.createRadialGradient(x, y, 0, x, y, o.r * 4);
    halo.addColorStop(0, "rgba(120,240,180,0.35)");
    halo.addColorStop(1, "rgba(120,240,180,0)");
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(x, y, o.r * 4, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#9fe8c0";
    ctx.beginPath();
    ctx.arc(x, y, o.r * pulse, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = "rgba(210,255,230,0.85)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(x, y, o.r * pulse + 4, 0, Math.PI * 2);
    ctx.stroke();
  }

  drawShip(ox, oy);

  // floating pickup labels
  for (let i = pickups.length - 1; i >= 0; i--) {
    const p = pickups[i];
    p.life -= 1 / 60;
    if (p.life <= 0) { pickups.splice(i, 1); continue; }
    ctx.globalAlpha = Math.max(0, p.life);
    ctx.fillStyle = "#9fe8c0";
    ctx.font = "14px ui-monospace, monospace";
    ctx.fillText(p.text, p.x + ox, p.y + oy - (0.8 - p.life) * 30);
    ctx.globalAlpha = 1;
  }

  drawMinimap(w, h);

  if (message.life > 0) {
    ctx.fillStyle = "rgba(255,255,255,0.9)";
    ctx.font = "600 22px ui-sans-serif, system-ui, sans-serif";
    ctx.fillText(message.title, 24, h - 76);
    ctx.font = "14px ui-sans-serif, system-ui, sans-serif";
    ctx.fillStyle = "rgba(200,210,230,0.85)";
    ctx.fillText(message.body, 24, h - 52);
    message.life -= 1 / 60;
  }
}

function drawStarfield(ox, oy, w, h) {
  for (const s of stars) {
    // parallax: far layers move less, and the field wraps around the viewport
    const px = ((s.x * w - ox * s.depth) % w + w) % w;
    const py = ((s.y * h - oy * s.depth) % h + h) % h;
    ctx.globalAlpha = 0.12 + s.depth * 0.35;
    ctx.fillStyle = "#c8d6f5";
    ctx.fillRect(px, py, s.size, s.size);
  }
  ctx.globalAlpha = 1;
}

function drawSystem(sys, ox, oy) {
  const cx = sys.x + ox, cy = sys.y + oy;

  // star glow
  const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, sys.starR * 3.2);
  g.addColorStop(0, sys.starColor);
  g.addColorStop(0.25, sys.starColor);
  g.addColorStop(1, "rgba(0,0,0,0)");
  ctx.globalAlpha = 0.5;
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(cx, cy, sys.starR * 3.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;

  ctx.fillStyle = sys.starColor;
  ctx.beginPath();
  ctx.arc(cx, cy, sys.starR, 0, Math.PI * 2);
  ctx.fill();

  // faint orbit rings
  ctx.strokeStyle = "rgba(120,140,190,0.10)";
  ctx.lineWidth = 1;

  for (const p of sys.planets) {
    ctx.beginPath();
    ctx.arc(cx, cy, p.orbit, 0, Math.PI * 2);
    ctx.stroke();

    const pos = bodyPos(sys, p, worldT);
    const px = pos.x + ox, py = pos.y + oy;

    if (p.rings) {
      ctx.strokeStyle = "rgba(220,220,240,0.35)";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.ellipse(px, py, p.r * 1.9, p.r * 0.7, 0.5, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.fillStyle = p.tint;
    ctx.beginPath();
    ctx.arc(px, py, p.r, 0, Math.PI * 2);
    ctx.fill();

    if (p.hasDock) {
      ctx.strokeStyle = "#7fd1ff";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(px, py, p.r + 7, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  for (const roid of sys.asteroids) {
    const pos = bodyPos(sys, roid, worldT);
    const px = pos.x + ox, py = pos.y + oy;
    if (px < -60 || py < -60 || px > innerWidth + 60 || py > innerHeight + 60) continue;
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(roid.wobble + roid.spin * worldT);
    ctx.fillStyle = "#6b6f7a";
    ctx.strokeStyle = "#3d4049";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let i = 0; i < roid.shape; i++) {
      const a = (i / roid.shape) * Math.PI * 2;
      const rr = roid.r * (0.78 + 0.22 * Math.sin(a * 3 + roid.wobble));
      const vx = Math.cos(a) * rr, vy = Math.sin(a) * rr;
      i === 0 ? ctx.moveTo(vx, vy) : ctx.lineTo(vx, vy);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
}

function drawShip(ox, oy) {
  ctx.save();
  ctx.translate(ship.x + ox, ship.y + oy);
  ctx.rotate(ship.angle);
  // engine flare scales with current speed
  const sp = len(ship.vx, ship.vy) / MAX_SPEED;
  if (sp > 0.05) {
    ctx.fillStyle = `rgba(255,170,90,${0.25 + sp * 0.5})`;
    ctx.beginPath();
    ctx.moveTo(-ship.r, 0);
    ctx.lineTo(-ship.r - 6 - sp * 16, -4);
    ctx.lineTo(-ship.r - 6 - sp * 16, 4);
    ctx.closePath();
    ctx.fill();
  }
  ctx.fillStyle = dockedTo ? "#8fd9a8" : "#e8ecf5";
  ctx.strokeStyle = "#4a90d9";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(ship.r + 4, 0);
  ctx.lineTo(-ship.r, -ship.r * 0.8);
  ctx.lineTo(-ship.r * 0.4, 0);
  ctx.lineTo(-ship.r, ship.r * 0.8);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function drawMinimap(w, h) {
  const size = 140, pad = 16;
  const mx = w - size - pad, my = pad;
  const b = galaxy.bounds;
  const spanX = b.maxX - b.minX, spanY = b.maxY - b.minY;

  ctx.fillStyle = "rgba(10,14,24,0.72)";
  ctx.fillRect(mx, my, size, size);
  ctx.strokeStyle = "rgba(120,140,190,0.4)";
  ctx.lineWidth = 1;
  ctx.strokeRect(mx + 0.5, my + 0.5, size - 1, size - 1);

  const toMap = (x, y) => ({
    x: mx + ((x - b.minX) / spanX) * size,
    y: my + ((y - b.minY) / spanY) * size,
  });

  for (const sys of galaxy.systems) {
    const p = toMap(sys.x, sys.y);
    ctx.fillStyle = sys.starColor;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
    ctx.fill();
  }
  for (const o of oreNodes) {
    const p = toMap(o.x, o.y);
    ctx.fillStyle = "rgba(159,232,192,0.8)";
    ctx.fillRect(p.x - 1, p.y - 1, 2, 2);
  }
  const sp = toMap(ship.x, ship.y);
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.arc(sp.x, sp.y, 2.5, 0, Math.PI * 2);
  ctx.fill();
}

// ---- HUD --------------------------------------------------------------------
function renderHud() {
  hud.textContent =
    `HULL ${Math.round(ship.hull)}/${HULL_MAX}\n` +
    `ORE  ${cargo}\n` +
    `SCORE ${score}\n` +
    `SEED ${SEED}`;
  status.textContent = dockedTo ? "DOCKED — SPACE to undock" : "WASD/arrows to fly · collect green ore · bank at ringed docks";
}

// ---- loop -------------------------------------------------------------------
let last = performance.now();
function frame(now) {
  const dt = Math.min((now - last) / 1000, 0.033); // clamp: no tunneling after a tab switch
  last = now;
  update(dt);
  render();
  renderHud();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

window.STARLANE = { galaxy, ship, get score() { return score; }, get cargo() { return cargo; } };
