const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");
const startButton = document.getElementById("startButton");
const calibrateButton = document.getElementById("calibrateButton");
const restartButton = document.getElementById("restartButton");
const permissionPanel = document.getElementById("permissionPanel");
const finishPanel = document.getElementById("finishPanel");
const finishHeadline = document.getElementById("finishHeadline");
const finishStats = document.getElementById("finishStats");
const tiltWarning = document.getElementById("tiltWarning");
const touchLeft = document.getElementById("touchLeft");
const touchRight = document.getElementById("touchRight");

const SEGMENT_LENGTH = 220;
const TRACK_LENGTH = 7600;
const TRACK_TAU = (Math.PI * 2) / TRACK_LENGTH;
const ROAD_HALF_WIDTH = 1.06;
const RUMBLE_HALF_WIDTH = 1.17;

const BASE_SPEED = 68;
const START_SPEED = 38;
const IDLE_SPEED = 18;
const CRUISE_SPEED = 72;
const CRUISE_SPEED_VARIANCE = 8;
const OFFROAD_SPEED = 42;
const SPEED_SMOOTHING = 0.02;
const STEER_SMOOTHING = 0.001;
const DISTANCE_PER_SPEED_UNIT = 27;
const STEER_LATERAL_RATE = 1.45;
const CURVE_PULL_STRENGTH = 0.22;
const CURVE_LOOKAHEAD = 200;
const MAX_LATERAL = 1.42;
const SHAKE_SMOOTHING = 0.08;
const SCORE_LATERAL_PENALTY = 4.3;
const SCORE_OFFROAD_PENALTY = 4;
const TILT_SENSITIVITY = 21;
const SPEED_PER_GEAR = 23;
const TRAFFIC_COLLISION_DISTANCE = 90;
const TRAFFIC_LANE_THRESHOLD = 0.24;
const TRAFFIC_COLLISION_SPEED = 25;
const TRAFFIC_COLLISION_SHAKE = 16;
const TRAFFIC_PUSH_STRENGTH = 0.6;
const TRAFFIC_CAR_WIDTH_RATIO = 0.27; // fraction of road width a car occupies
const BONUS_LAP_TARGET_SECONDS = 121.21; // 2:01.21
const TILT_TIMEOUT_MS = 1200;
const CAMERA_DEPTH = 950; // higher = gentler falloff with distance, less "aerial" feel
const CAMERA_HEIGHT = 0.6; // fraction of screen height the near-ground drops below the horizon
const DASH_TOP = 0.72; // fraction of screen height where the dashboard/hood begins

const state = {
  running: false,
  distance: 0,
  speed: 0,
  targetSpeed: BASE_SPEED,
  lateral: 0,
  steer: 0,
  tilt: 0,
  tiltCenter: 0,
  tiltAvailable: true,
  leftTouch: false,
  rightTouch: false,
  lap: 1,
  laps: 3,
  lapsCompletedPrev: 0,
  raceTime: 0,
  lapStartRaceTime: 0,
  lastLapTime: null,
  bestLapTime: null,
  raceFinished: false,
  segmentScore: 0,
  lastTime: performance.now(),
  shake: 0,
};

const keys = new Set();
let motionEventReceived = false;
let tiltCheckTimeout = null;

const scenery = Array.from({ length: 90 }, (_, index) => ({
  z: index * 155 + 80,
  side: index % 2 === 0 ? -1 : 1,
  kind: index % 5,
  offset: 1.55 + (index % 4) * 0.18,
}));

const traffic = Array.from({ length: 16 }, (_, index) => ({
  z: 850 + index * 560,
  lane: [-0.66, 0, 0.66][index % 3],
  hue: ["#d33838", "#f0f1f4", "#273b57", "#efc441"][index % 4],
  speed: 44 + (index % 3) * 6,
}));

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function curveAt(z) {
  return (
    Math.sin(z * TRACK_TAU * 1 - 0.8) * 1.14 +
    Math.sin(z * TRACK_TAU * 3) * 0.78 +
    Math.sin(z * TRACK_TAU * 5 + 1.1) * 0.28
  );
}

function hillAt(z) {
  return Math.sin(z * TRACK_TAU * 2 + 0.5) * 0.06 + Math.sin(z * TRACK_TAU * 4) * 0.025;
}

const MINIMAP_SAMPLES = 96;
const trackPath = Array.from({ length: MINIMAP_SAMPLES + 1 }, (_, i) => {
  const t = i / MINIMAP_SAMPLES;
  return { t, offset: curveAt(t * TRACK_LENGTH) };
});

let skyGradient = null;
let mountainGradient = null;
let mirrorGradient = null;

function rebuildGradients(width, height, horizon) {
  skyGradient = ctx.createLinearGradient(0, 0, 0, horizon);
  skyGradient.addColorStop(0, "#d7e3ec");
  skyGradient.addColorStop(0.48, "#aebbc8");
  skyGradient.addColorStop(1, "#eef1f2");

  mountainGradient = ctx.createLinearGradient(0, horizon - 140, 0, horizon + 20);
  mountainGradient.addColorStop(0, "#6c7881");
  mountainGradient.addColorStop(1, "#b9b5a5");

  const mirrorX = width * 0.71;
  const mirrorY = height * 0.17;
  const mirrorH = height * 0.075;
  mirrorGradient = ctx.createLinearGradient(mirrorX, mirrorY, mirrorX, mirrorY + mirrorH);
  mirrorGradient.addColorStop(0, "#8da0aa");
  mirrorGradient.addColorStop(1, "#27343b");
}

function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const width = Math.floor(window.innerWidth * dpr);
  const height = Math.floor(window.innerHeight * dpr);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
    rebuildGradients(width, height, height * 0.31);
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

function getOrientationAngle() {
  if (screen.orientation && typeof screen.orientation.angle === "number") {
    return screen.orientation.angle;
  }
  if (typeof window.orientation === "number") {
    return window.orientation;
  }
  return 0;
}

function showTiltWarning() {
  state.tiltAvailable = false;
  tiltWarning.hidden = false;
}

function calibrate() {
  state.tiltCenter = state.tilt;
  state.steer = 0;
}

function startRace() {
  requestMotion().then((result) => {
    state.running = true;
    state.speed = Math.max(state.speed, START_SPEED);
    calibrate();
    permissionPanel.classList.add("hidden");
    calibrateButton.hidden = false;

    clearTimeout(tiltCheckTimeout);
    if (result === "denied") {
      showTiltWarning();
    } else {
      tiltCheckTimeout = setTimeout(() => {
        if (!motionEventReceived) showTiltWarning();
      }, TILT_TIMEOUT_MS);
    }
  });
}

function finishRace() {
  state.raceFinished = true;
  state.running = false;
  calibrateButton.hidden = true;

  const bonusMet = state.bestLapTime !== null && state.bestLapTime <= BONUS_LAP_TARGET_SECONDS;
  finishHeadline.textContent = `${state.laps}/${state.laps} Laps Complete`;
  finishStats.textContent = state.bestLapTime === null
    ? "No lap recorded."
    : `Best lap: ${formatTime(state.bestLapTime)}${bonusMet ? " — bonus achieved!" : ""}`;
  finishPanel.classList.remove("hidden");
}

function resetRace() {
  state.distance = 0;
  state.speed = 0;
  state.lateral = 0;
  state.steer = 0;
  state.lap = 1;
  state.lapsCompletedPrev = 0;
  state.raceTime = 0;
  state.lapStartRaceTime = 0;
  state.lastLapTime = null;
  state.raceFinished = false;
  state.segmentScore = 0;
  state.shake = 0;
  finishPanel.classList.add("hidden");
  startRace();
}

function setTouch(target, active) {
  if (target === "left") state.leftTouch = active;
  if (target === "right") state.rightTouch = active;
}

function update(dt) {
  if (state.raceFinished) {
    state.speed = lerp(state.speed, 0, 1 - Math.pow(SPEED_SMOOTHING, dt));
    state.distance += state.speed * DISTANCE_PER_SPEED_UNIT * dt;
    state.shake = lerp(state.shake, 0, SHAKE_SMOOTHING);
    return;
  }

  const keySteer = (keys.has("ArrowRight") || keys.has("d") ? 1 : 0) - (keys.has("ArrowLeft") || keys.has("a") ? 1 : 0);
  const touchSteer = (state.rightTouch ? 1 : 0) - (state.leftTouch ? 1 : 0);
  const tiltSteer = state.tiltAvailable ? clamp((state.tilt - state.tiltCenter) / TILT_SENSITIVITY, -1, 1) : 0;
  const desiredSteer = keySteer || touchSteer || tiltSteer;

  state.steer = lerp(state.steer, desiredSteer, 1 - Math.pow(STEER_SMOOTHING, dt));
  state.speed = lerp(state.speed, state.running ? state.targetSpeed : IDLE_SPEED, 1 - Math.pow(SPEED_SMOOTHING, dt));
  state.distance += state.speed * DISTANCE_PER_SPEED_UNIT * dt;

  const offRoad = Math.max(0, Math.abs(state.lateral) - ROAD_HALF_WIDTH);
  state.targetSpeed = offRoad > 0 ? OFFROAD_SPEED : CRUISE_SPEED + Math.sin(state.distance * 0.001) * CRUISE_SPEED_VARIANCE;

  const speedFactor = clamp(state.speed / CRUISE_SPEED, 0.35, 1.5);
  state.lateral += state.steer * dt * STEER_LATERAL_RATE * speedFactor;
  state.lateral -= curveAt(state.distance + CURVE_LOOKAHEAD) * dt * CURVE_PULL_STRENGTH * speedFactor;
  state.lateral = clamp(state.lateral, -MAX_LATERAL, MAX_LATERAL);
  state.shake = lerp(state.shake, offRoad * 12 + Math.abs(state.steer) * 1.2, SHAKE_SMOOTHING);

  state.segmentScore = clamp(10 - Math.abs(state.lateral) * SCORE_LATERAL_PENALTY - offRoad * SCORE_OFFROAD_PENALTY, 0, 9.9);

  for (const car of traffic) {
    car.z += car.speed * DISTANCE_PER_SPEED_UNIT * dt;
    const relative = ((car.z - state.distance) % TRACK_LENGTH + TRACK_LENGTH) % TRACK_LENGTH;
    if (relative < TRAFFIC_COLLISION_DISTANCE && Math.abs(car.lane - state.lateral) < TRAFFIC_LANE_THRESHOLD) {
      state.targetSpeed = TRAFFIC_COLLISION_SPEED;
      state.shake = TRAFFIC_COLLISION_SHAKE;
      const pushDirection = state.lateral <= car.lane ? -1 : 1;
      state.lateral = clamp(state.lateral + pushDirection * TRAFFIC_PUSH_STRENGTH * dt, -MAX_LATERAL, MAX_LATERAL);
    }
  }

  if (state.running) {
    state.raceTime += dt;
    const lapsCompleted = Math.floor(state.distance / TRACK_LENGTH);
    state.lap = Math.min(state.laps, lapsCompleted + 1);

    if (lapsCompleted > state.lapsCompletedPrev) {
      const lapTime = state.raceTime - state.lapStartRaceTime;
      state.lastLapTime = lapTime;
      if (state.bestLapTime === null || lapTime < state.bestLapTime) {
        state.bestLapTime = lapTime;
      }
      state.lapStartRaceTime = state.raceTime;
      state.lapsCompletedPrev = lapsCompleted;
    }

    if (lapsCompleted >= state.laps) {
      finishRace();
    }
  }
}

function project(z, lane, width, height, horizon) {
  const depth = z / CAMERA_DEPTH;
  const perspective = 1 / (1 + depth);
  const scale = perspective * 2.2;
  const roadCenter =
    width * 0.5 +
    (curveAt(state.distance + z) - curveAt(state.distance + CURVE_LOOKAHEAD)) * width * 0.22 * perspective;
  const y = horizon + height * CAMERA_HEIGHT * perspective + hillAt(state.distance + z) * height * perspective;
  const roadWidth = width * 1.55 * perspective;
  return {
    x: roadCenter + (lane - state.lateral * 0.38) * roadWidth * 0.5,
    y,
    roadWidth,
    scale,
  };
}

function drawSky(width, height, horizon) {
  ctx.fillStyle = skyGradient;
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

  ctx.fillStyle = mountainGradient;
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
    if (z < 120) continue;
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
  const visible = traffic
    .map((car) => ({ car, z: ((car.z - state.distance) % TRACK_LENGTH + TRACK_LENGTH) % TRACK_LENGTH }))
    .filter(({ z }) => z >= 120 && z <= 2400)
    .sort((a, b) => b.z - a.z);

  for (const { car, z } of visible) {
    const p = project(z, car.lane, width, height, horizon);
    const carWidth = p.roadWidth * TRAFFIC_CAR_WIDTH_RATIO;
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

function roundRect(x, y, w, h, r, context = ctx) {
  const radius = Math.min(r, w * 0.5, h * 0.5);
  context.beginPath();
  context.moveTo(x + radius, y);
  context.lineTo(x + w - radius, y);
  context.quadraticCurveTo(x + w, y, x + w, y + radius);
  context.lineTo(x + w, y + h - radius);
  context.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  context.lineTo(x + radius, y + h);
  context.quadraticCurveTo(x, y + h, x, y + h - radius);
  context.lineTo(x, y + radius);
  context.quadraticCurveTo(x, y, x + radius, y);
}

let cockpitLayer = null;
let cockpitLayerWidth = 0;
let cockpitLayerHeight = 0;

function drawCockpitStatic(context, width, height) {
  const dashTop = height * DASH_TOP;

  context.fillStyle = "#040505";
  context.beginPath();
  context.moveTo(0, 0);
  context.lineTo(width * 0.245, 0);
  context.lineTo(width * 0.31, height * 0.58);
  context.lineTo(width * 0.2, height);
  context.lineTo(0, height);
  context.closePath();
  context.fill();

  context.fillStyle = "#050606";
  context.beginPath();
  context.moveTo(width * 0.84, 0);
  context.lineTo(width, 0);
  context.lineTo(width, height * 0.14);
  context.lineTo(width * 0.9, height * 0.13);
  context.closePath();
  context.fill();

  context.fillStyle = "#1a1c1d";
  context.beginPath();
  context.moveTo(0, height);
  context.lineTo(0, dashTop + height * 0.04);
  context.quadraticCurveTo(width * 0.46, dashTop - 26, width, dashTop + height * 0.02);
  context.lineTo(width, height);
  context.closePath();
  context.fill();

  context.fillStyle = "#27292b";
  context.beginPath();
  context.moveTo(width * 0.32, dashTop + 20);
  context.quadraticCurveTo(width * 0.5, dashTop - 24, width * 0.68, dashTop + 22);
  context.lineTo(width * 0.64, height);
  context.lineTo(width * 0.34, height);
  context.closePath();
  context.fill();

  drawMirror(width, height, context);
  drawVents(width, height, context);
}

function buildCockpitLayer(width, height) {
  cockpitLayer = document.createElement("canvas");
  cockpitLayer.width = width;
  cockpitLayer.height = height;
  drawCockpitStatic(cockpitLayer.getContext("2d"), width, height);
  cockpitLayerWidth = width;
  cockpitLayerHeight = height;
}

function drawCockpit(width, height) {
  if (cockpitLayerWidth !== width || cockpitLayerHeight !== height) {
    buildCockpitLayer(width, height);
  }
  const shakeX = (Math.random() - 0.5) * state.shake;

  ctx.save();
  ctx.translate(shakeX, 0);
  ctx.drawImage(cockpitLayer, 0, 0);
  drawWheel(width, height);
  drawHud(width, height);
  ctx.restore();
}

function drawWheel(width, height) {
  const cx = width * 0.5;
  const cy = height * 0.9;
  const radius = Math.min(width, height) * 0.19;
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

  drawHand(width * 0.35, height * 0.94, -0.42);
  drawHand(width * 0.65, height * 0.94, 0.42);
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

function drawMirror(width, height, context = ctx) {
  const x = width * 0.71;
  const y = height * 0.17;
  const w = width * 0.25;
  const h = height * 0.075;
  context.strokeStyle = "#050505";
  context.lineWidth = 18;
  roundRect(x, y, w, h, h * 0.45, context);
  context.stroke();
  context.fillStyle = mirrorGradient;
  roundRect(x, y, w, h, h * 0.4, context);
  context.fill();
  context.fillStyle = "rgba(0,0,0,.22)";
  context.fillRect(x + w * 0.05, y + h * 0.55, w * 0.86, h * 0.22);
}

function drawVents(width, height, context = ctx) {
  for (const x of [0.27, 0.77, 0.84]) {
    const cx = width * x;
    const cy = height * 0.8;
    const r = Math.min(width, height) * 0.042;
    context.fillStyle = "#c7c1b8";
    context.beginPath();
    context.arc(cx, cy, r, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = "#070808";
    context.beginPath();
    context.arc(cx, cy, r * 0.74, 0, Math.PI * 2);
    context.fill();
    context.strokeStyle = "#3d3d3c";
    context.lineWidth = 3;
    for (let i = -2; i <= 2; i += 1) {
      context.beginPath();
      context.moveTo(cx - r * 0.58, cy + i * r * 0.18);
      context.lineTo(cx + r * 0.58, cy + i * r * 0.18);
      context.stroke();
    }
  }
}

function drawHud(width, height) {
  ctx.fillStyle = "rgba(255,255,255,.92)";
  ctx.font = `${Math.max(16, width * 0.017)}px Arial Narrow, Arial`;
  ctx.fillText("CURRENT LAP", width * 0.032, height * 0.052);
  ctx.font = `${Math.max(25, width * 0.032)}px Arial Narrow, Arial`;
  ctx.fillText(formatTime(state.raceTime - state.lapStartRaceTime), width * 0.032, height * 0.102);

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
  const x = width * 0.03;
  const y = height * 0.78;
  const requiredMet = state.raceFinished;
  const bonusMet = state.bestLapTime !== null && state.bestLapTime <= BONUS_LAP_TARGET_SECONDS;
  const items = [
    { met: requiredMet, label: "REQUIRED: Complete 3 laps" },
    { met: bonusMet, label: `BONUS: Complete a lap in ${formatTime(BONUS_LAP_TARGET_SECONDS)} or faster` },
  ];

  items.forEach((item, i) => {
    ctx.strokeStyle = "rgba(255,255,255,.9)";
    ctx.lineWidth = 2;
    ctx.strokeRect(x, y + i * 30 - 10, 13, 13);
    if (item.met) {
      ctx.fillStyle = "#62ff78";
      ctx.fillRect(x + 2, y + i * 30 - 8, 9, 9);
    }
    ctx.fillStyle = "rgba(255,255,255,.86)";
    ctx.fillText(item.label, x + 24, y + i * 30 + 2);
  });
}

function drawMinimap(width, height) {
  const x = width * 0.066;
  const y = height * 0.87;
  const s = Math.min(width, height) * 0.1;
  ctx.strokeStyle = "rgba(255,255,255,.76)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  trackPath.forEach((point, i) => {
    const px = x + point.offset * s * 0.3;
    const py = y - point.t * s * 1.32;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  });
  ctx.stroke();

  const progress = (state.distance % TRACK_LENGTH) / TRACK_LENGTH;
  const playerOffset = curveAt(progress * TRACK_LENGTH);
  ctx.fillStyle = "#73f5ff";
  ctx.beginPath();
  ctx.arc(x + playerOffset * s * 0.3, y - progress * s * 1.32, 5, 0, Math.PI * 2);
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
  ctx.fillText(String(Math.max(1, Math.floor(state.speed / SPEED_PER_GEAR))), cx, cy + r * 0.05);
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
window.addEventListener("keydown", (event) => {
  keys.add(event.key.length === 1 ? event.key.toLowerCase() : event.key);
});
window.addEventListener("keyup", (event) => {
  keys.delete(event.key.length === 1 ? event.key.toLowerCase() : event.key);
});
window.addEventListener("deviceorientation", (event) => {
  motionEventReceived = true;
  if (!state.tiltAvailable) {
    state.tiltAvailable = true;
    tiltWarning.hidden = true;
  }
  const gamma = Number(event.gamma || 0);
  const beta = Number(event.beta || 0);
  const angle = getOrientationAngle();
  if (angle === 90) {
    state.tilt = -beta;
  } else if (angle === -90 || angle === 270) {
    state.tilt = beta;
  } else {
    state.tilt = gamma;
  }
});

for (const [element, side] of [
  [touchLeft, "left"],
  [touchRight, "right"],
]) {
  element.addEventListener("pointerdown", (event) => {
    element.setPointerCapture(event.pointerId);
    setTouch(side, true);
  });
  element.addEventListener("pointerup", () => setTouch(side, false));
  element.addEventListener("pointercancel", () => setTouch(side, false));
  element.addEventListener("pointerleave", () => setTouch(side, false));
}

startButton.addEventListener("click", startRace);
calibrateButton.addEventListener("click", calibrate);
restartButton.addEventListener("click", resetRace);

resize();
requestAnimationFrame(frame);
