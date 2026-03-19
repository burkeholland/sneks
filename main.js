import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js';

const canvas = document.getElementById('scene');
const scoreValue = document.getElementById('scoreValue');
const overlay = document.getElementById('overlay');
const overlayCard = document.querySelector('.overlay__card');
const overlayKicker = document.querySelector('.overlay__kicker');
const overlayTitle = document.getElementById('overlayTitle');
const overlayBody = document.getElementById('overlayBody');
const overlayAnnouncer = document.getElementById('overlayAnnouncer');
const overlayRestartAction = document.getElementById('overlayRestartAction');
const touchPad = document.querySelector('.touch-pad');
const touchPrimaryAction = touchPad.querySelector('[data-action="primary"]');

document.title = 'SNEK GAME';

const STORAGE_KEY = 'neon-snek-best-score';
const BOARD_SIZE = 15;
const BOARD_HALF = Math.floor(BOARD_SIZE / 2);
const CELL_SIZE = 1.12;
const BASE_MOVE_INTERVAL = 0.18;
const MIN_MOVE_INTERVAL = 0.075;
const LEVEL_TRANSITION_DURATION = 0.88;
const MAX_PIXELS_PER_BUFFER = 2;
const MAX_DIRECTION_QUEUE = 3;

const palette = {
  bg: 0xf7fbfc,
  gridA: 0x0ea5e9,
  gridB: 0x84cc16,
  snakeHead: 0xff7f50,
  snakeBody: 0x0ea5e9,
  snakeTail: 0x84cc16,
  food: 0xff7f50,
  foodGlow: 0x0ea5e9,
  wall: 0x334155,
  wallGlow: 0x38bdf8,
};

const directions = {
  up: { x: 0, z: -1 },
  down: { x: 0, z: 1 },
  left: { x: -1, z: 0 },
  right: { x: 1, z: 0 },
};

const LEVEL_OBSTACLE_TIERS = [
  [],
  [
    { x: -5, z: -5 },
    { x: 5, z: -5 },
    { x: -5, z: 5 },
    { x: 5, z: 5 },
  ],
  [
    { x: -5, z: 0 },
    { x: 5, z: 0 },
    { x: 0, z: -5 },
    { x: 0, z: 5 },
  ],
  [
    { x: -3, z: -3 },
    { x: 3, z: -3 },
    { x: -3, z: 3 },
    { x: 3, z: 3 },
  ],
  [
    { x: -2, z: 0 },
    { x: 2, z: 0 },
    { x: 0, z: -2 },
    { x: 0, z: 2 },
  ],
];

const LEVELS = [
  {
    name: 'Warmup',
    foodsToClear: 3,
    moveInterval: 0.18,
    summary: 'A clean board to settle in.',
  },
  {
    name: 'Pylon Run',
    foodsToClear: 4,
    moveInterval: 0.165,
    summary: 'Corner pylons split the arena.',
  },
  {
    name: 'Cross Current',
    foodsToClear: 5,
    moveInterval: 0.15,
    summary: 'The center lanes are getting busy.',
  },
  {
    name: 'Inner Ring',
    foodsToClear: 6,
    moveInterval: 0.13,
    summary: 'A tighter ring forces cleaner turns.',
  },
  {
    name: 'Core Lock',
    foodsToClear: 7,
    moveInterval: 0.112,
    summary: 'The core is almost sealed.',
  },
];

const state = {
  phase: 'ready',
  snake: [],
  previousSnake: [],
  direction: { ...directions.right },
  directionQueue: [],
  food: { x: 0, z: 0 },
  score: 0,
  best: loadBestScore(),
  level: 1,
  levelStartScore: 0,
  moveTimer: 0,
  moveInterval: BASE_MOVE_INTERVAL,
  levelTransitionTimer: 0,
  obstacles: [],
  time: 0,
  pulse: 0,
  shake: 0,
  reducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
};

const clamp = THREE.MathUtils.clamp;
const lerp = THREE.MathUtils.lerp;

function loadBestScore() {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored ? Number.parseInt(stored, 10) || 0 : 0;
  } catch {
    return 0;
  }
}

function persistBestScore(score) {
  try {
    localStorage.setItem(STORAGE_KEY, String(score));
  } catch {
    // Keep the in-memory best score if persistence is unavailable.
  }
}

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(palette.bg, 0.018);

const camera = new THREE.PerspectiveCamera(48, window.innerWidth / window.innerHeight, 0.1, 100);
camera.position.set(0, 14.8, 17.5);

const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  alpha: true,
  powerPreference: 'high-performance',
});

renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.18;
renderer.setClearColor(0x000000, 0);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, MAX_PIXELS_PER_BUFFER));
renderer.setSize(window.innerWidth, window.innerHeight, false);

const ambient = new THREE.HemisphereLight(0xffffff, 0xeaf6ff, 2.9);
scene.add(ambient);

const keyLight = new THREE.DirectionalLight(0xffffff, 2.15);
keyLight.position.set(-6, 12, 8);
scene.add(keyLight);

const rimLight = new THREE.PointLight(palette.foodGlow, 6.5, 28, 2);
rimLight.position.set(10, 3, -10);
scene.add(rimLight);

const gridScene = new THREE.Group();
scene.add(gridScene);

const compactViewportQuery = window.matchMedia('(pointer: coarse), (max-width: 840px)');
const viewport = {
  compact: compactViewportQuery.matches,
  boardScale: 1,
  cameraHeightScale: 1,
  cameraDepthScale: 1,
};

function syncViewportScale() {
  viewport.compact = compactViewportQuery.matches;
  viewport.boardScale = viewport.compact ? 0.86 : 1;
  viewport.cameraHeightScale = viewport.compact ? 1.08 : 1;
  viewport.cameraDepthScale = viewport.compact ? 1.14 : 1;
  gridScene.scale.setScalar(viewport.boardScale);
}

syncViewportScale();

const boardExtent = BOARD_SIZE * CELL_SIZE;
const floor = new THREE.Mesh(
  new THREE.PlaneGeometry(boardExtent + 2.8, boardExtent + 2.8),
  new THREE.MeshStandardMaterial({
    color: 0xf8fafc,
    roughness: 0.92,
    metalness: 0.02,
    transparent: true,
    opacity: 0.9,
  }),
);
floor.rotation.x = -Math.PI / 2;
floor.position.y = -0.5;
gridScene.add(floor);

const gridHelper = new THREE.GridHelper(boardExtent, BOARD_SIZE, palette.gridA, palette.gridB);
gridHelper.position.y = -0.01;
gridHelper.material.transparent = true;
gridHelper.material.opacity = 0.16;
gridScene.add(gridHelper);

const wallMaterial = new THREE.MeshStandardMaterial({
  color: palette.wall,
  emissive: palette.wallGlow,
  emissiveIntensity: 0.2,
  roughness: 0.36,
  metalness: 0.22,
});

function addWall(width, depth, x, z) {
  const wall = new THREE.Mesh(new THREE.BoxGeometry(width, 0.34, depth), wallMaterial.clone());
  wall.position.set(x, 0.14, z);
  gridScene.add(wall);
  return wall;
}

const wallOffset = boardExtent / 2 + 0.48;
addWall(boardExtent + 0.38, 0.32, 0, -wallOffset);
addWall(boardExtent + 0.38, 0.32, 0, wallOffset);
addWall(0.32, boardExtent + 0.38, -wallOffset, 0);
addWall(0.32, boardExtent + 0.38, wallOffset, 0);

const postGeometry = new THREE.BoxGeometry(0.34, 1.55, 0.34);
const postMaterial = new THREE.MeshStandardMaterial({
  color: 0xf8fafc,
  emissive: palette.wallGlow,
  emissiveIntensity: 0.18,
  roughness: 0.24,
  metalness: 0.28,
});

for (const x of [-wallOffset, wallOffset]) {
  for (const z of [-wallOffset, wallOffset]) {
    const post = new THREE.Mesh(postGeometry, postMaterial.clone());
    post.position.set(x, 0.78, z);
    gridScene.add(post);
  }
}

const starGeometry = new THREE.BufferGeometry();
const starPositions = [];
for (let index = 0; index < 180; index += 1) {
  starPositions.push(
    THREE.MathUtils.randFloatSpread(64),
    THREE.MathUtils.randFloat(6, 22),
    THREE.MathUtils.randFloatSpread(64),
  );
}
starGeometry.setAttribute('position', new THREE.Float32BufferAttribute(starPositions, 3));
const stars = new THREE.Points(
  starGeometry,
  new THREE.PointsMaterial({
    color: 0xcbd5e1,
    size: 0.045,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
  }),
);
scene.add(stars);

const snakeGeometry = new THREE.CapsuleGeometry(0.32, 0.56, 5, 10);
const headMaterial = new THREE.MeshStandardMaterial({
  color: palette.snakeHead,
  emissive: palette.snakeHead,
  emissiveIntensity: 0.95,
  roughness: 0.32,
  metalness: 0.2,
});
const bodyMaterial = new THREE.MeshStandardMaterial({
  color: palette.snakeBody,
  emissive: 0x7dd3fc,
  emissiveIntensity: 0.52,
  roughness: 0.4,
  metalness: 0.12,
});
const tailMaterial = new THREE.MeshStandardMaterial({
  color: palette.snakeTail,
  emissive: 0xb7e57f,
  emissiveIntensity: 0.42,
  roughness: 0.42,
  metalness: 0.08,
});

const snakeGroup = new THREE.Group();
gridScene.add(snakeGroup);

const snakeMeshes = [];
const maxSnakeSegments = BOARD_SIZE * BOARD_SIZE;

const obstacleGroup = new THREE.Group();
gridScene.add(obstacleGroup);

const obstacleGeometry = new THREE.BoxGeometry(0.82, 0.58, 0.82);
const obstacleMaterial = new THREE.MeshStandardMaterial({
  color: 0x111827,
  emissive: palette.food,
  emissiveIntensity: 0.34,
  roughness: 0.28,
  metalness: 0.14,
});
const obstacleMeshes = [];

function ensureSnakeMesh(index) {
  if (!snakeMeshes[index]) {
    const mesh = new THREE.Mesh(snakeGeometry, bodyMaterial);
    mesh.rotation.z = Math.PI / 2;
    mesh.visible = false;
    snakeGroup.add(mesh);
    snakeMeshes[index] = mesh;
  }

  return snakeMeshes[index];
}

function ensureObstacleMesh(index) {
  if (!obstacleMeshes[index]) {
    const mesh = new THREE.Mesh(obstacleGeometry, obstacleMaterial);
    mesh.visible = false;
    obstacleGroup.add(mesh);
    obstacleMeshes[index] = mesh;
  }

  return obstacleMeshes[index];
}

const headAura = new THREE.Mesh(
  new THREE.SphereGeometry(0.88, 18, 18),
  new THREE.MeshBasicMaterial({
    color: palette.snakeHead,
    transparent: true,
    opacity: 0.18,
    depthWrite: false,
  }),
);
gridScene.add(headAura);

const headLight = new THREE.PointLight(palette.snakeHead, 5.2, 10, 2);
gridScene.add(headLight);

const foodGroup = new THREE.Group();
gridScene.add(foodGroup);

const foodCore = new THREE.Mesh(
  new THREE.SphereGeometry(0.34, 24, 24),
  new THREE.MeshStandardMaterial({
    color: palette.food,
    emissive: palette.food,
    emissiveIntensity: 0.95,
    roughness: 0.2,
    metalness: 0.16,
  }),
);

const foodGlow = new THREE.Mesh(
  new THREE.SphereGeometry(0.74, 20, 20),
  new THREE.MeshBasicMaterial({
    color: palette.foodGlow,
    transparent: true,
    opacity: 0.22,
    depthWrite: false,
  }),
);

const foodLight = new THREE.PointLight(palette.foodGlow, 7.5, 12, 2);
foodGroup.add(foodGlow, foodCore, foodLight);

const audio = {
  context: null,
};

function ensureAudioContext() {
  if (!audio.context) {
    const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextCtor) {
      return null;
    }

    audio.context = new AudioContextCtor();
  }

  if (audio.context.state === 'suspended') {
    void audio.context.resume();
  }

  return audio.context;
}

function tone({ frequency, glideTo, duration, type = 'sine', gain = 0.04 }) {
  const context = ensureAudioContext();
  if (!context) {
    return;
  }

  const oscillator = context.createOscillator();
  const output = context.createGain();
  const startTime = context.currentTime;

  oscillator.type = type;
  oscillator.frequency.value = frequency;
  if (glideTo) {
    oscillator.frequency.exponentialRampToValueAtTime(glideTo, startTime + duration);
  }

  output.gain.setValueAtTime(gain, startTime);
  output.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

  oscillator.connect(output);
  output.connect(context.destination);

  oscillator.start(startTime);
  oscillator.stop(startTime + duration);
}

function playStartTone() {
  tone({ frequency: 280, glideTo: 540, duration: 0.08, type: 'triangle', gain: 0.035 });
  tone({ frequency: 540, glideTo: 820, duration: 0.1, type: 'sine', gain: 0.022 });
}

function playLevelUpTone() {
  tone({ frequency: 360, glideTo: 620, duration: 0.1, type: 'triangle', gain: 0.034 });
  tone({ frequency: 620, glideTo: 980, duration: 0.12, type: 'sine', gain: 0.026 });
}

function playChompTone() {
  tone({ frequency: 640, glideTo: 920, duration: 0.08, type: 'square', gain: 0.03 });
  tone({ frequency: 960, glideTo: 1340, duration: 0.12, type: 'triangle', gain: 0.022 });
}

function playCrashTone() {
  tone({ frequency: 240, glideTo: 72, duration: 0.2, type: 'sawtooth', gain: 0.045 });
  tone({ frequency: 180, glideTo: 50, duration: 0.24, type: 'square', gain: 0.026 });
}

function vibrate(pattern) {
  if (navigator.vibrate) {
    navigator.vibrate(pattern);
  }
}

function cloneCell(cell) {
  return { x: cell.x, z: cell.z };
}

function sameCell(a, b) {
  return a.x === b.x && a.z === b.z;
}

function isOpposite(a, b) {
  return a.x + b.x === 0 && a.z + b.z === 0;
}

function randomCell() {
  return {
    x: THREE.MathUtils.randInt(-BOARD_HALF, BOARD_HALF),
    z: THREE.MathUtils.randInt(-BOARD_HALF, BOARD_HALF),
  };
}

function cellToWorld(cell) {
  return {
    x: cell.x * CELL_SIZE,
    z: cell.z * CELL_SIZE,
  };
}

function getLevelConfig(level = state.level) {
  const index = clamp(level, 1, LEVELS.length) - 1;
  return LEVELS[index];
}

function formatLevelLabel(level = state.level) {
  const levelNumber = clamp(level, 1, LEVELS.length);
  const config = getLevelConfig(levelNumber);
  return `Stage ${levelNumber}/${LEVELS.length} · ${config.name}`;
}

function getLevelProgress(level = state.level) {
  const config = getLevelConfig(level);
  return {
    config,
    cleared: state.score - state.levelStartScore,
    goal: config.foodsToClear,
  };
}

function buildLevelObstacles(level = state.level) {
  const occupied = new Set(
    state.snake.map((segment) => `${segment.x},${segment.z}`).concat(`${state.food.x},${state.food.z}`),
  );
  const activeObstacles = [];

  for (let tierIndex = 1; tierIndex < Math.min(level, LEVEL_OBSTACLE_TIERS.length); tierIndex += 1) {
    for (const obstacle of LEVEL_OBSTACLE_TIERS[tierIndex]) {
      const key = `${obstacle.x},${obstacle.z}`;
      if (!occupied.has(key)) {
        activeObstacles.push({ ...obstacle });
      }
    }
  }

  return activeObstacles;
}

function syncObstacleMeshes() {
  for (let index = 0; index < Math.max(state.obstacles.length, obstacleMeshes.length); index += 1) {
    const mesh = ensureObstacleMesh(index);
    const active = index < state.obstacles.length;
    mesh.visible = active;

    if (!active) {
      continue;
    }

    const world = cellToWorld(state.obstacles[index]);
    mesh.position.set(world.x, 0.22 + Math.sin(state.time * 2.2 + index * 0.5) * 0.03, world.z);
    mesh.rotation.y = index % 2 === 0 ? 0 : Math.PI / 4;
    mesh.scale.setScalar(1 + Math.sin(state.time * 3.4 + index * 0.72) * 0.02);
  }
}

function syncLevelEnvironment() {
  state.obstacles = buildLevelObstacles();
  setMoveInterval();
  syncObstacleMeshes();
}

function updateDocumentPhase() {
  document.body.dataset.phase = state.phase;
}

function syncOverlayContent() {
  const currentLevel = getLevelConfig();
  const currentLabel = formatLevelLabel();
  const { cleared, goal } = getLevelProgress();
  const statusMessages = {
    ready: {
      pill: 'Ready',
      title: 'Press Space',
      body: `Use Spacebar, the d-pad, or a swipe to begin.`,
    },
    playing: {
      pill: 'Live',
      title: currentLevel.name,
      body: `${currentLabel}. ${cleared}/${goal} orbs cleared. ${currentLevel.summary}`,
    },
    paused: {
      pill: '',
      title: 'Paused',
      body: null,
    },
    levelup: {
      pill: 'Level Up',
      title: currentLabel,
      body: `${currentLevel.summary} Clear ${goal} orbs to finish this stage.`,
    },
    gameover: {
      pill: 'Crashed',
      title: 'Signal Lost',
      body: `The board got you on ${currentLabel}. Restart for another run.`,
    },
    victory: {
      pill: 'Clear',
      title: 'Reactor Cleared',
      body: 'You cleared every stage of the board. Restart for another run.',
    },
  };

  const current = statusMessages[state.phase];
  overlayKicker.hidden = !current.pill;
  overlayKicker.textContent = current.pill;
  overlayTitle.textContent = current.title;
  overlayBody.hidden = !current.body;
  overlayBody.textContent = current.body ?? '';
  overlayAnnouncer.textContent =
    state.phase === 'playing'
      ? ''
      : current.body
        ? `${current.pill}. ${current.title}. ${current.body}`
        : current.title;
  overlayCard.tabIndex = state.phase === 'playing' ? -1 : 0;

  const showRestart = state.phase === 'paused' || state.phase === 'gameover' || state.phase === 'victory';
  overlayRestartAction.hidden = !showRestart;
}

function syncPrimaryControl() {
  const touchLabels = {
    ready: 'Start game',
    playing: 'Pause game',
    paused: 'Resume game',
    levelup: 'Continue to next stage',
    gameover: 'Replay game',
    victory: 'Replay game',
  };

  touchPrimaryAction.hidden = false;
  touchPrimaryAction.disabled = false;
  touchPrimaryAction.setAttribute('aria-label', touchLabels[state.phase]);
}

function syncStats() {
  scoreValue.textContent = String(state.score).padStart(2, '0');
}

function syncOverlayVisibility() {
  const overlayVisible = state.phase !== 'playing';

  overlay.hidden = !overlayVisible;
  overlay.setAttribute('aria-hidden', String(!overlayVisible));
}

function syncUi() {
  updateDocumentPhase();
  syncOverlayContent();
  syncPrimaryControl();
  syncStats();
  syncOverlayVisibility();
}

function spawnFood() {
  const occupied = new Set(state.snake.map((segment) => `${segment.x},${segment.z}`));
  for (const obstacle of state.obstacles) {
    occupied.add(`${obstacle.x},${obstacle.z}`);
  }
  const freeCells = [];

  for (let x = -BOARD_HALF; x <= BOARD_HALF; x += 1) {
    for (let z = -BOARD_HALF; z <= BOARD_HALF; z += 1) {
      const key = `${x},${z}`;
      if (!occupied.has(key)) {
        freeCells.push({ x, z });
      }
    }
  }

  if (freeCells.length === 0) {
    winGame();
    return;
  }

  state.food = freeCells[THREE.MathUtils.randInt(0, freeCells.length - 1)];
}

function resetGame({ autoStart = false } = {}) {
  state.snake = [
    { x: 0, z: 0 },
    { x: -1, z: 0 },
    { x: -2, z: 0 },
  ];
  state.previousSnake = state.snake.map(cloneCell);
  state.direction = { ...directions.right };
  state.directionQueue = [];
  state.food = { x: 3, z: -2 };
  state.score = 0;
  state.level = 1;
  state.levelStartScore = 0;
  state.moveTimer = 0;
  state.levelTransitionTimer = 0;
  state.pulse = 0;
  state.shake = 0;
  syncLevelEnvironment();
  spawnFood();

  state.phase = autoStart ? 'playing' : 'ready';
  syncUi();
}

function saveBestScore() {
  if (state.score > state.best) {
    state.best = state.score;
    persistBestScore(state.best);
  }
}

function endGame() {
  saveBestScore();
  state.phase = 'gameover';
  state.levelTransitionTimer = 0;
  state.shake = 1;
  playCrashTone();
  vibrate([24, 40, 24]);
  syncUi();
}

function winGame() {
  saveBestScore();
  state.phase = 'victory';
  state.levelTransitionTimer = 0;
  state.shake = 0;
  playLevelUpTone();
  vibrate([12, 18, 12]);
  syncUi();
}

function setMoveInterval() {
  const levelConfig = getLevelConfig();
  state.moveInterval = clamp(levelConfig.moveInterval, MIN_MOVE_INTERVAL, BASE_MOVE_INTERVAL);
}

function advanceLevel() {
  state.level += 1;
  state.levelStartScore = state.score;
  state.levelTransitionTimer = LEVEL_TRANSITION_DURATION;
  state.phase = 'levelup';
  state.directionQueue = [];
  state.moveTimer = 0;
  state.pulse = 1;

  syncLevelEnvironment();
  spawnFood();
  if (state.phase === 'victory') {
    return;
  }

  playLevelUpTone();
  vibrate([12, 20, 12]);
  syncUi();
}

function advanceSnake() {
  state.previousSnake = state.snake.map(cloneCell);

  const queuedDirection = state.directionQueue.shift();
  if (queuedDirection && !isOpposite(queuedDirection, state.direction)) {
    state.direction = { ...queuedDirection };
  }

  const head = state.snake[0];
  const nextHead = {
    x: head.x + state.direction.x,
    z: head.z + state.direction.z,
  };
  const willEat = sameCell(nextHead, state.food);
  const bodyToCheck = willEat ? state.snake : state.snake.slice(0, -1);

  const hitWall = Math.abs(nextHead.x) > BOARD_HALF || Math.abs(nextHead.z) > BOARD_HALF;
  const hitSelf = bodyToCheck.some((segment) => sameCell(segment, nextHead));
  const hitObstacle = state.obstacles.some((obstacle) => sameCell(obstacle, nextHead));

  if (hitWall || hitSelf || hitObstacle) {
    endGame();
    return;
  }

  state.snake.unshift(nextHead);

  if (willEat) {
    state.score += 1;
    state.pulse = 1;
    state.moveTimer = 0;
    playChompTone();
    vibrate(18);
    saveBestScore();

    const currentLevel = getLevelConfig();
    const cleared = state.score - state.levelStartScore;
    if (cleared >= currentLevel.foodsToClear) {
      if (state.level >= LEVELS.length) {
        winGame();
        return;
      }

      advanceLevel();
      return;
    }

    spawnFood();
  } else {
    state.snake.pop();
  }

  saveBestScore();
  syncUi();
}

function queueDirection(nextDirection) {
  if (state.phase === 'gameover' || state.phase === 'victory') {
    restartGame();
  } else if (state.phase === 'ready') {
    state.phase = 'playing';
    playStartTone();
    vibrate(10);
    syncUi();
  } else if (state.phase === 'paused') {
    state.phase = 'playing';
    playStartTone();
    vibrate(10);
    syncUi();
  }

  const referenceDirection = state.directionQueue[state.directionQueue.length - 1] ?? state.direction;

  if (
    state.directionQueue.length >= MAX_DIRECTION_QUEUE ||
    isOpposite(nextDirection, referenceDirection) ||
    sameCell(nextDirection, referenceDirection)
  ) {
    return;
  }

  state.directionQueue.push({ ...nextDirection });
}

function togglePrimaryAction() {
  if (state.phase === 'playing') {
    state.phase = 'paused';
    syncUi();
    return;
  }

  if (state.phase === 'paused') {
    state.phase = 'playing';
    playStartTone();
    vibrate(10);
    syncUi();
    return;
  }

  if (state.phase === 'levelup') {
    state.levelTransitionTimer = 0;
    state.previousSnake = state.snake.map(cloneCell);
    state.phase = 'playing';
    playLevelUpTone();
    vibrate(10);
    syncUi();
    return;
  }

  if (state.phase === 'gameover' || state.phase === 'victory') {
    restartGame();
    return;
  }

  state.phase = 'playing';
  playStartTone();
  vibrate(10);
  syncUi();
}

function restartGame() {
  resetGame({ autoStart: true });
  playStartTone();
  vibrate(10);
}

function directionFromKey(key) {
  switch (key) {
    case 'ArrowUp':
    case 'KeyW':
      return directions.up;
    case 'ArrowDown':
    case 'KeyS':
      return directions.down;
    case 'ArrowLeft':
    case 'KeyA':
      return directions.left;
    case 'ArrowRight':
    case 'KeyD':
      return directions.right;
    default:
      return null;
  }
}

function handleKeyboard(event) {
  if (isInteractiveElement(document.activeElement)) {
    return;
  }

  if (event.repeat) {
    return;
  }

  switch (event.code) {
    case 'Space':
    case 'Enter':
    case 'KeyP':
      event.preventDefault();
      togglePrimaryAction();
      break;
    case 'KeyR':
      event.preventDefault();
      restartGame();
      break;
    default: {
      const direction = directionFromKey(event.code);
      if (!direction) {
        break;
      }

      event.preventDefault();
      queueDirection(direction);
      break;
    }
  }
}

function isInteractiveElement(element) {
  if (!(element instanceof HTMLElement)) {
    return false;
  }

  return element.matches('button, input, textarea, select, summary, [href], [contenteditable="true"], [role="button"]');
}

function handleTouchDirection(directionName) {
  const direction = directions[directionName];
  if (direction) {
    queueDirection(direction);
  }
}

let swipeStart = null;

function beginSwipe(event) {
  swipeStart = {
    x: event.clientX,
    y: event.clientY,
  };

  if (typeof canvas.setPointerCapture === 'function') {
    canvas.setPointerCapture(event.pointerId);
  }
}

function completeSwipe(event) {
  if (!swipeStart) {
    return;
  }

  const dx = event.clientX - swipeStart.x;
  const dy = event.clientY - swipeStart.y;
  swipeStart = null;

  if (Math.hypot(dx, dy) < 28) {
    return;
  }

  if (Math.abs(dx) > Math.abs(dy)) {
    handleTouchDirection(dx > 0 ? 'right' : 'left');
  } else {
    handleTouchDirection(dy > 0 ? 'down' : 'up');
  }

  if (typeof canvas.hasPointerCapture === 'function' && canvas.hasPointerCapture(event.pointerId)) {
    canvas.releasePointerCapture(event.pointerId);
  }
}

function worldForSnake(index, alpha) {
  const current = state.snake[index];
  const previous = state.previousSnake[index] ?? current;
  const x = lerp(previous.x, current.x, alpha);
  const z = lerp(previous.z, current.z, alpha);
  return {
    x: x * CELL_SIZE,
    z: z * CELL_SIZE,
  };
}

function headingForSegment(index, alpha) {
  if (index === 0) {
    return Math.atan2(state.direction.z, state.direction.x);
  }

  const current = worldForSnake(index, alpha);
  const inFront = worldForSnake(index - 1, alpha);
  return Math.atan2(inFront.z - current.z, inFront.x - current.x);
}

function updateSnakeMeshes(alpha) {
  for (let index = 0; index < maxSnakeSegments; index += 1) {
    const mesh = ensureSnakeMesh(index);
    const active = index < state.snake.length;
    mesh.visible = active;

    if (!active) {
      continue;
    }

    const world = worldForSnake(index, alpha);
    const angle = headingForSegment(index, alpha);

    mesh.position.set(world.x, 0.22 + Math.sin(state.time * 3 + index * 0.4) * 0.03, world.z);
    mesh.rotation.y = angle;
    mesh.material = index === 0 ? headMaterial : index === state.snake.length - 1 ? tailMaterial : bodyMaterial;
    mesh.scale.setScalar(index === 0 ? 1.13 : index === state.snake.length - 1 ? 0.9 : 1);
  }
}

function updateFood() {
  const world = cellToWorld(state.food);
  foodGroup.position.set(world.x, 0.28 + Math.sin(state.time * 4) * 0.05, world.z);
  foodGroup.rotation.y = state.time * 0.55;
  foodGroup.scale.setScalar(1 + Math.sin(state.time * 5) * 0.035 + state.pulse * 0.16);
  foodLight.intensity = 8.5 + Math.sin(state.time * 6) * 1.1 + state.pulse * 3;
}

function updateHeadEffects(alpha) {
  const world = worldForSnake(0, alpha);
  headAura.position.set(world.x, 0.28, world.z);
  headAura.scale.setScalar(1 + Math.sin(state.time * 7) * 0.03 + state.pulse * 0.12);
  headLight.position.set(world.x, 1.35, world.z);
  headLight.intensity = 5.5 + state.pulse * 2.2;
}

function updateCamera(alpha) {
  const head = worldForSnake(0, alpha);
  const direction = state.direction;
  const breath = state.reducedMotion ? 0 : Math.sin(state.time * 0.35) * 0.25;
  const shakeScale = state.shake * (state.reducedMotion ? 0.18 : 0.46);
  const shakeX = (Math.random() - 0.5) * shakeScale;
  const shakeY = (Math.random() - 0.5) * shakeScale * 0.5;
  const shakeZ = (Math.random() - 0.5) * shakeScale;
  const boardScale = viewport.boardScale;

  const targetPosition = new THREE.Vector3(
    head.x * 0.16 * boardScale + direction.x * 2.8 * boardScale + shakeX,
    14.9 * viewport.cameraHeightScale + breath + shakeY,
    17.5 * viewport.cameraDepthScale + head.z * 0.16 * boardScale + direction.z * 2.8 * boardScale + shakeZ,
  );

  camera.position.lerp(targetPosition, 0.08);
  camera.lookAt(head.x * 0.2 * boardScale, 0.1, head.z * 0.2 * boardScale);
}

function updateBoardMotion() {
  gridScene.position.y = Math.sin(state.time * 1.08) * 0.045;
  gridScene.rotation.y = Math.sin(state.time * 0.24) * 0.05 + state.direction.x * 0.02;
  stars.rotation.y = state.time * 0.03;
  stars.rotation.x = Math.sin(state.time * 0.12) * 0.03;
}

function animate(delta) {
  state.time += delta;
  state.pulse = Math.max(0, state.pulse - delta * 2.5);
  state.shake = Math.max(0, state.shake - delta * 2.8);

  if (state.phase === 'levelup') {
    state.levelTransitionTimer = Math.max(0, state.levelTransitionTimer - delta);
    if (state.levelTransitionTimer === 0) {
      state.previousSnake = state.snake.map(cloneCell);
      state.phase = 'playing';
      syncUi();
    }
    state.moveTimer = 0;
  } else if (state.phase === 'playing') {
    state.moveTimer += delta;
    while (state.moveTimer >= state.moveInterval) {
      state.moveTimer -= state.moveInterval;
      if (state.phase === 'playing') {
        advanceSnake();
      }
    }
  } else {
    state.moveTimer = 0;
  }

  const alpha = state.phase === 'playing' ? clamp(state.moveTimer / state.moveInterval, 0, 1) : 1;

  updateSnakeMeshes(alpha);
  syncObstacleMeshes();
  updateFood();
  updateHeadEffects(alpha);
  updateBoardMotion();
  updateCamera(alpha);

  if (state.phase === 'gameover') {
    scene.fog.density = 0.032 + Math.sin(state.time * 2.4) * 0.001;
  } else {
    scene.fog.density = 0.028;
  }

  renderer.render(scene, camera);
}

function tick() {
  const delta = Math.min(clock.getDelta(), 0.05);
  animate(delta);
  requestAnimationFrame(tick);
}

function resize() {
  const width = window.innerWidth;
  const height = window.innerHeight;
  syncViewportScale();
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, MAX_PIXELS_PER_BUFFER));
  renderer.setSize(width, height, false);
}

function installPointerControls() {
  touchPad.querySelectorAll('[data-direction]').forEach((button) => {
    button.addEventListener('click', () => {
      ensureAudioContext();
      handleTouchDirection(button.dataset.direction);
      button.blur();
    });
  });

  touchPrimaryAction.addEventListener('click', () => {
    ensureAudioContext();
    togglePrimaryAction();
    touchPrimaryAction.blur();
  });

  canvas.addEventListener('pointerdown', beginSwipe);
  canvas.addEventListener('pointerup', completeSwipe);
  canvas.addEventListener('pointercancel', () => {
    swipeStart = null;
  });
  canvas.addEventListener('lostpointercapture', () => {
    swipeStart = null;
  });
}

function installKeyboardControls() {
  window.addEventListener('keydown', handleKeyboard);
}

function installButtons() {
  overlayCard.addEventListener('click', (event) => {
    if (event.target === overlayRestartAction) {
      return;
    }

    ensureAudioContext();
    togglePrimaryAction();
    overlayCard.blur();
  });

  overlayCard.addEventListener('keydown', (event) => {
    if (event.target !== overlayCard) {
      return;
    }

    if (event.code !== 'Space' && event.code !== 'Enter') {
      return;
    }

    event.preventDefault();
    ensureAudioContext();
    togglePrimaryAction();
  });

  overlayRestartAction.addEventListener('click', (event) => {
    event.stopPropagation();
    ensureAudioContext();
    restartGame();
    overlayRestartAction.blur();
  });
}

const clock = new THREE.Clock();

function boot() {
  resetGame({ autoStart: false });

  // Hide unused meshes until the first render pass.
  for (let index = state.snake.length; index < snakeMeshes.length; index += 1) {
    if (snakeMeshes[index]) {
      snakeMeshes[index].visible = false;
    }
  }

  installPointerControls();
  installKeyboardControls();
  installButtons();
  window.addEventListener('resize', resize);

  syncUi();
  resize();
  tick();
}

boot();
