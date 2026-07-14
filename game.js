const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");
const startButton = document.getElementById("startButton");
const calibrateButton = document.getElementById("calibrateButton");
const permissionPanel = document.getElementById("permissionPanel");
const touchLeft = document.getElementById("touchLeft");
const touchRight = document.getElementById("touchRight");

const state = {
  running: false,
  distance: 0,
  speed: 0,
  targetSpeed: 68,
  lateral: 0,
  steer: 0,
  tilt: 0,
  tiltCenter: 0,
  leftTouch: false,
  rightTouch: false,
  lap: 1,
  laps: 3,
  segmentScore: 9.7,
  bestSegment: 9.7,
  lastTime: performance.now(),
  shake: 0,
};

const keys = new Set();
const SEGMENT_LENGTH = 220;
const TRACK_LENGTH = 7600;
const ROAD_HALF_WIDTH = 1.06;
const RUMBLE_HALF_WIDTH = 1.17;

const scenery = Array.from({ length: 90 }, (_, index) => ({
  z: index * 155 + 80,
  side: index % 2 === 0 ? -1 : 1,
  kind: index % 5,
  offset: 1.55 + (index % 4) * 0.18,
}));

const traffic = Array.from({ length: 16 }, (_, index) => ({
  z: 850 + index * 470,
  lane: [-0.52, 0.48, -0.08, 0.72][index % 4],
  hue: ["#d33838", "#f0f1f4", "#273b57", "#efc441"][index % 4],
}));

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function ease(value) {
  return value * value * (3 - 2 * value);
}

function curveAt(z) {
  return (
    Math.sin(z * 0.00072) * 0.78 +
    Math.sin(z * 0.00158 + 1.1) * 0.28 +
    Math.sin(z * 0.00022 - 0.8) * 1.14
  );
}

function hillAt(z) {
  return Math.sin(z * 0.00095 + 0.5) * 0.06 + Math.sin(z * 0.002) * 0.025;
}

function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const width = Math.floor(window.innerWidth * dpr);
  const height = Math.floor(window.innerHeight * dpr);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
}

function requestMotion() {
  if (
    typeof DeviceOrientationEvent !== "undefined" &&
    typeof DeviceOrientationEvent.requestPermission === "function"
  ) {
    return DeviceOrientationEvent.requestPermission().catch(() => "denied");
  }
  return Promise.resolve("granted");
}

function calibrate() {
  state.tiltCenter = state.tilt;
  state.steer = 0;
}

function startRace() {
  requestMotion().then(() => {
    state.running = true;
    state.speed = Math.max(state.speed, 38);
    calibrate();
    permissionPanel.classList.add("hidden");
  });
}

function setTouch(target, active) {
  if (target === "left") state.leftTouch = active;
  if (target === "right") state.rightTouch = active;
}

function update(dt) {
  const keySteer = (keys.has("ArrowRight") || keys.has("d") ? 1 : 0) - (keys.has("ArrowLeft") || keys.has("a") ? 1 : 0);
  const touchSteer = (state.rightTouch ? 1 : 0) - (state.leftTouch ? 1 : 0);
  const tiltSteer = clamp((state.tilt - state.tiltCenter) / 21, -1, 1);
  const desiredSteer = keySteer || touchSteer || tiltSteer;

  state.steer = lerp(state.steer, desiredSteer, 1 - Math.pow(0.001, dt));
  state.speed = lerp(state.speed, state.running ? state.targetSpeed : 18, 1 - Math.pow(0.02, dt));
  state.distance += state.speed * 27 * dt;

  const offRoad = Math.max(0, Math.abs(state.lateral) - ROAD_HALF_WIDTH);
  state.targetSpeed = offRoad > 0 ? 42 : 72 + Math.sin(state.distance * 0.001) * 8;
  state.lateral += state.steer * dt * 1.45;
  state.lateral -= curveAt(state.distance + 650) * dt * 0.22;
  state.lateral = clamp(state.lateral, -1.42, 1.42);
  state.shake = lerp(state.shake, offRoad * 12 + Math.abs(state.steer) * 1.2, 0.08);

  const lapFloat = state.distance / TRACK_LENGTH;
  state.lap = Math.min(state.laps, Math.floor(lapFloat) + 1);
  state.segmentScore = clamp(10 - Math.abs(state.lateral) * 4.3 - offRoad * 4, 0, 9.9);

  for (const car of traffic) {
    const relative = ((car.z - state.distance) % TRACK_LENGTH + TRACK_LENGTH) % TRACK_LENGTH;
    if (relative < 90 && Math.abs(car.lane - state.lateral) < 0.24) {
      state.targetSpeed = 30;
      state.shake = 16;
    }
  }
}

function project(z, lane, width, height, horizon) {
  const depth = z / 700;
  const perspective = 1 / (1 + depth);
  const scale = perspective * 2.2;
  const roadCenter =
    width * 0.5 +
    (curveAt(state.distance + z) - curveAt(state.distance + 200)) * width * 0.22 * perspective;
  const y = horizon + height * 0.74 * perspective + hillAt(state.distance + z) * height * perspective;
  const roadWidth = width * 1.55 * perspective;
  return {
    x: roadCenter + (lane - state.lateral * 0.38) * roadWidth * 0.5,
    y,
    roadWidth,
    scale,
  };
}

function drawSky(width, height, horizon) {
  const sky = ctx.createLinearGradient(0, 0, 0, horizon);
  sky.addColorStop(0, "#d7e3ec");
  sky.addColorStop(0.48, "#aebbc8");
  sky.addColorStop(1, "#eef1f2");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, width, horizon + 30);

  ctx.fillStyle = "rgba(60, 66, 78, 0.34)";
  for (let i = 0; i < 9; i += 1) {
    const x = ((i * 233 - state.distance * 0.015) % (width + 300)) - 150;
    const y = horizon * (0.24 + (i % 3) * 0.12);
    ctx.beginPath();
    ctx.ellipse(x, y, 190, 28 + (i % 2) * 15, 0, 0, Math.PI * 2);
    ctx.ellipse(x + 90, y + 5, 140, 24, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  const mountain = ctx.createLinearGradient(0, horizon - 140, 0, horizon + 20);
  mountain.addColorStop(0, "#6c7881");
  mountain.addColorStop(1, "#b9b5a5");
  ctx.fillStyle = mountain;
  ctx.beginPath();
  ctx.moveTo(0, horizon + 24);
  for (let x = 0; x <= width; x += 80) {
    ctx.lineTo(x, horizon - 34 + Math.sin(x * 0.015 + state.distance * 0.0004) * 35);
  }
  ctx.lineTo(width, horizon + 24);
  ctx.closePath();
  ctx.fill();
}

function drawWorld(width, height) {
  const horizon = height * 0.31;
  drawSky(width, height, horizon);

  ctx.fillStyle = "#8f9388";
  ctx.fillRect(0, horizon, width, height);

  const rows = 72;
  for (let i = rows; i >= 1; i -= 1) {
    const farZ = 60 + i * SEGMENT_LENGTH;
    const nearZ = 60 + (i - 1) * SEGMENT_LENGTH;
    const previous = project(farZ, 0, width, height, horizon);
    const current = project(nearZ, 0, width, height, horizon);
    const shade = i % 2 === 0 ? "#3b3d3f" : "#424447";
    const grass = i % 2 === 0 ? "#68735f" : "#747d67";
    drawTrapezoid(0, previous.y, width, previous.y, width, current.y, 0, current.y, grass);
    drawRoadBand(previous, current, RUMBLE_HALF_WIDTH, "#d0d2d2");
    drawRoadBand(previous, current, ROAD_HALF_WIDTH, shade);

    if (i % 3 === 0) drawLaneMark(previous, current, -0.35);
    if (i % 3 === 0) drawLaneMark(previous, current, 0.35);
  }

  drawScenery(width, height, horizon);
  drawRacingLine(width, height, horizon);
  drawTraffic(width, height, horizon);
}

function drawTrapezoid(x1, y1, x2, y2, x3, y3, x4, y4, fill) {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.lineTo(x3, y3);
  ctx.lineTo(x4, y4);
  ctx.closePath();
  ctx.fill();
}

function drawRoadBand(a, b, halfWidth, fill) {
  drawTrapezoid(
    a.x - a.roadWidth * halfWidth * 0.5,
    a.y,
    a.x + a.roadWidth * halfWidth * 0.5,
    a.y,
    b.x + b.roadWidth * halfWidth * 0.5,
    b.y,
    b.x - b.roadWidth * halfWidth * 0.5,
    b.y,
    fill,
  );
}

function drawLaneMark(a, b, lane) {
  ctx.strokeStyle = "rgba(240, 242, 242, 0.5)";
  ctx.lineWidth = Math.max(1, a.roadWidth * 0.006);
  ctx.beginPath();
  ctx.moveTo(a.x + lane * a.roadWidth * 0.5, a.y);
  ctx.lineTo(b.x + lane * b.roadWidth * 0.5, b.y);
  ctx.stroke();
}

function drawRacingLine(width, height, horizon) {
  for (let i = 0; i < 24; i += 1) {
    const z = 500 + i * 120;
    const lane = -curveAt(state.distance + z + 900) * 0.28;
    const p = project(z, lane, width, height, horizon);
    const size = clamp(p.roadWidth * 0.048, 8, 42);
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(curveAt(state.distance + z) * 0.18);
    ctx.fillStyle = `rgba(91, 242, 255, ${0.22 + i / 34})`;
    ctx.fillRect(-size * 0.5, -size * 0.18, size, size * 0.36);
    ctx.restore();
  }
}

function drawScenery(width, height, horizon) {
  for (const item of scenery) {
    const z = ((item.z - state.distance) % TRACK_LENGTH + TRACK_LENGTH) % TRACK_LENGTH;
    if (z < 120 || z > 8500) continue;
    const p = project(z, item.side * item.offset, width, height, horizon);
    const s = clamp(p.scale, 0.04, 1.8);

    if (item.kind === 0) {
      ctx.fillStyle = "#c9c1b5";
      ctx.fillRect(p.x - 24 * s, p.y - 90 * s, 48 * s, 90 * s);
      ctx.fillStyle = "#44515a";
      ctx.fillRect(p.x - 30 * s, p.y - 102 * s, 60 * s, 14 * s);
    } else if (item.kind === 1) {
      ctx.strokeStyle = "#d7d7d0";
      ctx.lineWidth = Math.max(1, 4 * s);
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x, p.y - 120 * s);
      ctx.stroke();
    } else {
      ctx.fillStyle = "#596f4d";
      ctx.beginPath();
      ctx.arc(p.x, p.y - 45 * s, 42 * s, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#50443a";
      ctx.fillRect(p.x - 7 * s, p.y - 45 * s, 14 * s, 45 * s);
    }
  }
}

function drawTraffic(width, height, horizon) {
  for (const car of traffic) {
    const z = ((car.z - state.distance) % TRACK_LENGTH + TRACK_LENGTH) % TRACK_LENGTH;
    if (z < 120 || z > 2400) continue;
    const p = project(z, car.lane, width, height, horizon);
    const carWidth = p.roadWidth * 0.12;
    const carHeight = carWidth * 0.46;
    ctx.fillStyle = "rgba(0,0,0,.24)";
    ctx.beginPath();
    ctx.ellipse(p.x, p.y + carHeight * 0.3, carWidth * 0.6, carHeight * 0.25, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = car.hue;
    roundRect(p.x - carWidth * 0.5, p.y - carHeight, carWidth, carHeight, 4);
    ctx.fill();
    ctx.fillStyle = "rgba(190, 225, 240, .65)";
    roundRect(p.x - carWidth * 0.31, p.y - carHeight * 0.86, carWidth * 0.62, carHeight * 0.28, 3);
    ctx.fill();
  }
}

function roundRect(x, y, w, h, r) {
  const radius = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
}

function drawCockpit(width, height) {
  const dashTop = height * 0.59;
  const shakeX = (Math.random() - 0.5) * state.shake;

  ctx.save();
  ctx.translate(shakeX, 0);

  ctx.fillStyle = "#040505";
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(width * 0.245, 0);
  ctx.lineTo(width * 0.31, height * 0.58);
  ctx.lineTo(width * 0.2, height);
  ctx.lineTo(0, height);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = "#050606";
  ctx.beginPath();
  ctx.moveTo(width * 0.84, 0);
  ctx.lineTo(width, 0);
  ctx.lineTo(width, height * 0.14);
  ctx.lineTo(width * 0.9, height * 0.13);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = "#1a1c1d";
  ctx.beginPath();
  ctx.moveTo(0, height);
  ctx.lineTo(0, dashTop + height * 0.04);
  ctx.quadraticCurveTo(width * 0.46, dashTop - 26, width, dashTop + height * 0.02);
  ctx.lineTo(width, height);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = "#27292b";
  ctx.beginPath();
  ctx.moveTo(width * 0.32, dashTop + 20);
  ctx.quadraticCurveTo(width * 0.5, dashTop - 24, width * 0.68, dashTop + 22);
  ctx.lineTo(width * 0.64, height);
  ctx.lineTo(width * 0.34, height);
  ctx.closePath();
  ctx.fill();

  drawMirror(width, height);
  drawWheel(width, height);
  drawVents(width, height);
  drawHud(width, height);
  ctx.restore();
}

function drawWheel(width, height) {
  const cx = width * 0.5;
  const cy = height * 0.82;
  const radius = Math.min(width, height) * 0.23;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(state.steer * 0.55);
  ctx.strokeStyle = "#171819";
  ctx.lineWidth = radius * 0.24;
  ctx.beginPath();
  ctx.arc(0, 0, radius, Math.PI * 1.03, Math.PI * 1.97);
  ctx.stroke();
  ctx.strokeStyle = "#4a4b4b";
  ctx.lineWidth = radius * 0.035;
  ctx.beginPath();
  ctx.arc(0, 0, radius * 0.95, Math.PI * 1.05, Math.PI * 1.95);
  ctx.stroke();

  ctx.fillStyle = "#202122";
  ctx.beginPath();
  ctx.arc(0, radius * 0.02, radius * 0.36, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#c7c4bd";
  ctx.lineWidth = radius * 0.025;
  for (let i = -1.5; i <= 1.5; i += 1) {
    ctx.beginPath();
    ctx.ellipse(i * radius * 0.09, 0, radius * 0.08, radius * 0.045, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.fillStyle = "#0e1011";
  ctx.fillRect(-radius * 0.96, -radius * 0.04, radius * 0.56, radius * 0.13);
  ctx.fillRect(radius * 0.4, -radius * 0.04, radius * 0.56, radius * 0.13);
  ctx.restore();

  drawHand(width * 0.35, height * 0.86, -0.42);
  drawHand(width * 0.65, height * 0.86, 0.42);
}

function drawHand(x, y, rotation) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rotation + state.steer * 0.18);
  ctx.fillStyle = "#050607";
  roundRect(-32, -68, 64, 104, 18);
  ctx.fill();
  ctx.fillStyle = "#068cc7";
  roundRect(-44, 18, 88, 96, 12);
  ctx.fill();
  ctx.strokeStyle = "#ffb42d";
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(-37, 18);
  ctx.lineTo(-42, 92);
  ctx.stroke();
  ctx.restore();
}

function drawMirror(width, height) {
  const x = width * 0.71;
  const y = height * 0.17;
  const w = width * 0.25;
  const h = height * 0.075;
  ctx.strokeStyle = "#050505";
  ctx.lineWidth = 18;
  roundRect(x, y, w, h, h * 0.45);
  ctx.stroke();
  const gradient = ctx.createLinearGradient(x, y, x, y + h);
  gradient.addColorStop(0, "#8da0aa");
  gradient.addColorStop(1, "#27343b");
  ctx.fillStyle = gradient;
  roundRect(x, y, w, h, h * 0.4);
  ctx.fill();
  ctx.fillStyle = "rgba(0,0,0,.22)";
  ctx.fillRect(x + w * 0.05, y + h * 0.55, w * 0.86, h * 0.22);
}

function drawVents(width, height) {
  for (const x of [0.27, 0.77, 0.84]) {
    const cx = width * x;
    const cy = height * 0.69;
    const r = Math.min(width, height) * 0.042;
    ctx.fillStyle = "#c7c1b8";
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#070808";
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.74, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#3d3d3c";
    ctx.lineWidth = 3;
    for (let i = -2; i <= 2; i += 1) {
      ctx.beginPath();
      ctx.moveTo(cx - r * 0.58, cy + i * r * 0.18);
      ctx.lineTo(cx + r * 0.58, cy + i * r * 0.18);
      ctx.stroke();
    }
  }
}

function drawHud(width, height) {
  ctx.fillStyle = "rgba(255,255,255,.92)";
  ctx.font = `${Math.max(16, width * 0.017)}px Arial Narrow, Arial`;
  ctx.fillText("CURRENT LAP", width * 0.032, height * 0.052);
  ctx.font = `${Math.max(25, width * 0.032)}px Arial Narrow, Arial`;
  ctx.fillText(formatTime(state.distance / 860), width * 0.032, height * 0.102);

  ctx.font = `${Math.max(16, width * 0.016)}px Arial Narrow, Arial`;
  ctx.fillText("LAPS", width * 0.787, height * 0.052);
  ctx.font = `${Math.max(28, width * 0.034)}px Arial Narrow, Arial`;
  ctx.fillText(`${state.lap}/${state.laps}`, width * 0.787, height * 0.104);
  ctx.font = `${Math.max(13, width * 0.012)}px Arial Narrow, Arial`;
  ctx.fillText("CAR LEVEL 2", width * 0.922, height * 0.052);

  ctx.fillStyle = "rgba(0,0,0,.42)";
  ctx.fillRect(width * 0.82, height * 0.072, width * 0.155, height * 0.036);
  ctx.fillStyle = "#62ff78";
  ctx.font = `${Math.max(13, width * 0.012)}px Arial Narrow, Arial`;
  ctx.fillText(state.segmentScore.toFixed(1), width * 0.826, height * 0.101);
  ctx.fillStyle = "rgba(255,255,255,.9)";
  ctx.fillText("Segment score", width * 0.912, height * 0.101);

  drawMinimap(width, height);
  drawSpeedDial(width, height);
  drawObjectives(width, height);
}

function formatTime(value) {
  const minutes = Math.floor(value / 60);
  const seconds = Math.floor(value % 60).toString().padStart(2, "0");
  const millis = Math.floor((value % 1) * 1000).toString().padStart(3, "0");
  return `${minutes}:${seconds}.${millis}`;
}

function drawObjectives(width, height) {
  ctx.font = `${Math.max(14, width * 0.014)}px Arial Narrow, Arial`;
  ctx.fillStyle = "rgba(255,255,255,.86)";
  const x = width * 0.03;
  const y = height * 0.66;
  for (let i = 0; i < 2; i += 1) {
    ctx.strokeStyle = "rgba(255,255,255,.9)";
    ctx.lineWidth = 2;
    ctx.strokeRect(x, y + i * 30 - 10, 13, 13);
  }
  ctx.fillText("REQUIRED: Complete 3 laps", x + 24, y + 2);
  ctx.fillText("BONUS: Complete a lap in 2:01.21 or faster", x + 24, y + 32);
}

function drawMinimap(width, height) {
  const x = width * 0.066;
  const y = height * 0.87;
  const s = Math.min(width, height) * 0.1;
  ctx.strokeStyle = "rgba(255,255,255,.76)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let i = 0; i < 72; i += 1) {
    const t = i / 71;
    const px = x + Math.sin(t * Math.PI * 2.2) * s * 0.34 + Math.sin(t * 19) * s * 0.11;
    const py = y - t * s * 1.32 + Math.cos(t * Math.PI * 3.2) * s * 0.18;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.stroke();
  const progress = (state.distance % TRACK_LENGTH) / TRACK_LENGTH;
  ctx.fillStyle = "#73f5ff";
  ctx.beginPath();
  ctx.arc(x + Math.sin(progress * Math.PI * 2.2) * s * 0.34, y - progress * s * 1.32, 5, 0, Math.PI * 2);
  ctx.fill();
}

function drawSpeedDial(width, height) {
  const cx = width * 0.91;
  const cy = height * 0.865;
  const r = Math.min(width, height) * 0.112;
  ctx.fillStyle = "rgba(0,0,0,.5)";
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,.72)";
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(cx, cy, r, Math.PI * 0.78, Math.PI * 2.18);
  ctx.stroke();
  ctx.strokeStyle = "#d52b34";
  ctx.beginPath();
  ctx.arc(cx, cy, r, Math.PI * 1.95, Math.PI * 2.18);
  ctx.stroke();

  for (let i = 0; i <= 6; i += 1) {
    const a = Math.PI * (0.78 + (i / 6) * 1.4);
    const inner = r * 0.78;
    ctx.strokeStyle = "rgba(255,255,255,.55)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner);
    ctx.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
    ctx.stroke();
    ctx.fillStyle = "rgba(255,255,255,.75)";
    ctx.font = `${Math.max(9, width * 0.009)}px Arial`;
    ctx.fillText(String(i), cx + Math.cos(a) * r * 0.66 - 4, cy + Math.sin(a) * r * 0.66 + 4);
  }

  ctx.fillStyle = "#fff";
  ctx.textAlign = "center";
  ctx.font = `${Math.max(56, width * 0.058)}px Arial Narrow, Arial`;
  ctx.fillText(String(Math.max(1, Math.floor(state.speed / 23))), cx, cy + r * 0.05);
  ctx.font = `${Math.max(26, width * 0.026)}px Arial Narrow, Arial`;
  ctx.fillText(String(Math.round(state.speed)), cx, cy + r * 0.52);
  ctx.font = `${Math.max(13, width * 0.012)}px Arial Narrow, Arial`;
  ctx.fillText("MPH", cx, cy + r * 0.78);
  ctx.textAlign = "left";
}

function render() {
  resize();
  const width = canvas.width;
  const height = canvas.height;
  ctx.clearRect(0, 0, width, height);
  drawWorld(width, height);
  drawCockpit(width, height);
}

function frame(now) {
  const dt = Math.min(0.033, (now - state.lastTime) / 1000);
  state.lastTime = now;
  update(dt);
  render();
  requestAnimationFrame(frame);
}

window.addEventListener("resize", resize);
window.addEventListener("keydown", (event) => keys.add(event.key));
window.addEventListener("keyup", (event) => keys.delete(event.key));
window.addEventListener("deviceorientation", (event) => {
  const gamma = Number(event.gamma || 0);
  const beta = Number(event.beta || 0);
  state.tilt = Math.abs(beta) > 45 ? gamma : gamma * 0.85;
});

for (const [element, side] of [
  [touchLeft, "left"],
  [touchRight, "right"],
]) {
  element.addEventListener("pointerdown", () => setTouch(side, true));
  element.addEventListener("pointerup", () => setTouch(side, false));
  element.addEventListener("pointercancel", () => setTouch(side, false));
  element.addEventListener("pointerleave", () => setTouch(side, false));
}

startButton.addEventListener("click", startRace);
calibrateButton.addEventListener("click", calibrate);

resize();
requestAnimationFrame(frame);
