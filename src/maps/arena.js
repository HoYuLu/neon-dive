// NEON RING —— 夜战竞技场（100×100），三层垂直结构
//
// 布局（俯视，中心为原点，单位米）：
//   y=0    开阔地面，围墙高 14，外圈半径 40 处散布出生点
//   y=3    中央高台 30×30，四面各有 6 级台阶（每级 0.5m，好上）
//   y=6    方形环廊（四条 60×4 的走廊，半径 26），靠中央台的跳台上去，或直接钩索
//   y=6    脊桥 2.6 宽，从环廊北段贯穿到南段，跨过中央台上方 3m
//   y=16   四角塔楼顶面，只能钩索/蹬墙上
//
// 与 city 地图的区别：不依赖任何 GLB 素材，纯程序化，离线/联机都能直接跑。

import * as THREE from 'three';

// ---------------------------------------------------------------- 尺寸常量
const HALF = 50;            // 场地半径
const WALL_H = 14;          // 围墙高
const CORE_HALF = 15;       // 中央高台半宽
const CORE_TOP = 3;
const RING_R = 26;          // 环廊中心线半径
const RING_W = 4;           // 环廊宽度
const RING_TOP = 6;
const RING_T = 0.6;         // 环廊厚度
const TOWER_AT = 38;        // 塔楼中心
const TOWER_HALF = 5;
const TOWER_TOP = 16;
const KILL_Y = -20;

const SPAWN_R = 40;

// ---------------------------------------------------------------- 调色
const COL = {
  ground: 0x7d8ea6,
  groundLine: 0x2a3a4d,
  wall: 0x63758e,
  core: 0x879bb4,
  ring: 0x93a6bf,
  tower: 0x77899f,
  cover: 0xa2b3c9,
  cyan: 0x21e6ff,
  magenta: 0xff2a9d,
  amber: 0xffae2b,
};

function buildMaterials() {
  const std = (color, rough = 0.82, metal = 0.18) => new THREE.MeshStandardMaterial({
    color, roughness: rough, metalness: metal,
  });
  return {
    ground: std(COL.ground, 0.92, 0.06),
    wall: std(COL.wall, 0.88, 0.12),
    core: std(COL.core, 0.8, 0.22),
    ring: std(COL.ring, 0.72, 0.34),
    tower: std(COL.tower, 0.75, 0.3),
    cover: std(COL.cover, 0.7, 0.28),
    neonC: new THREE.MeshBasicMaterial({ color: COL.cyan }),
    neonM: new THREE.MeshBasicMaterial({ color: COL.magenta }),
    neonA: new THREE.MeshBasicMaterial({ color: COL.amber }),
    // 半透明发光面（会做呼吸），每个实例独立，避免互相影响
    grid: new THREE.MeshBasicMaterial({ color: COL.cyan, transparent: true, opacity: 0.18 }),
    padGlow: new THREE.MeshBasicMaterial({ color: COL.cyan, transparent: true, opacity: 0.35 }),
    coverGlow: new THREE.MeshBasicMaterial({ color: COL.amber, transparent: true, opacity: 0.42 }),
  };
}

export function buildArena(scene, physics, renderer) {
  const root = new THREE.Group();
  root.name = 'world';
  scene.add(root);

  physics.legacy = true;     // 与 city 保持同一套 AABB 运动学，手感一致
  physics.wrap = null;       // 有限竞技场，不做无限城环绕
  physics.stepUp = 0.55;     // 台阶抬脚高度：本图 0.5m 一级，留一点余量

  scene.background = new THREE.Color(0x16212f);
  scene.fog = new THREE.FogExp2(0x16212f, 0.0045);
  if (renderer) scene.environmentIntensity = 0.6;

  const M = buildMaterials();
  const neons = [];          // 供 update() 做呼吸
  const colliders = 0;

  // ---------------------------------------------------------------- 工具
  /** 实体块：视觉网格 + AABB 碰撞盒，一一对应 */
  function slab(x, y, z, sx, sy, sz, mat, tag = 'solid', opts = {}) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), mat);
    mesh.position.set(x, y, z);
    mesh.castShadow = opts.cast !== false;
    mesh.receiveShadow = opts.receive !== false;
    root.add(mesh);
    if (opts.collide !== false) {
      physics.addBox(x, y, z, sx, sy, sz, tag, opts.material || 'panel');
    }
    return mesh;
  }

  /** 纯视觉霓虹条（不参与碰撞） */
  function neon(x, y, z, sx, sy, sz, mat) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), mat);
    mesh.position.set(x, y, z);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    root.add(mesh);
    neons.push(mesh);
    return mesh;
  }

  // ---------------------------------------------------------------- 天空与光
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uTop: { value: new THREE.Color(0x0e1b2c) },
      uMid: { value: new THREE.Color(0x1e3247) },
      uHorizon: { value: new THREE.Color(0x3d5a78) },
      uGlow: { value: new THREE.Color(0x21e6ff) },
    },
    vertexShader: /* glsl */`
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 uTop; uniform vec3 uMid; uniform vec3 uHorizon; uniform vec3 uGlow;
      varying vec3 vDir;
      void main() {
        float h = clamp(vDir.y * 0.5 + 0.5, 0.0, 1.0);
        vec3 col = mix(uHorizon, uMid, smoothstep(0.46, 0.66, h));
        col = mix(col, uTop, smoothstep(0.64, 0.99, h));
        // 地平线一圈霓虹辉光，给城市夜景的底味
        float band = exp(-pow((h - 0.5) * 9.0, 2.0));
        col += uGlow * band * 0.07;
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(420, 32, 20), skyMat);
  sky.name = 'sky';
  scene.add(sky);

  const sunDir = new THREE.Vector3(-0.45, 0.78, 0.42).normalize();
  const sun = new THREE.DirectionalLight(0xd8e6ff, 2.6);
  sun.position.copy(sunDir).multiplyScalar(110);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -70;
  sun.shadow.camera.right = 70;
  sun.shadow.camera.top = 70;
  sun.shadow.camera.bottom = -70;
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 240;
  sun.shadow.bias = -0.0008;
  sun.shadow.normalBias = 0.03;
  scene.add(sun);
  scene.add(sun.target);

  const hemi = new THREE.HemisphereLight(0x9fc8ff, 0x2a3444, 1.05);
  scene.add(hemi);
  const ambient = new THREE.AmbientLight(0xa8bcd4, 0.5);
  scene.add(ambient);

  // 中央高台上方的补光，避免核心区域死黑
  const coreLight = new THREE.PointLight(0xbfefff, 40, 55, 2);
  coreLight.position.set(0, 12, 0);
  scene.add(coreLight);

  // ---------------------------------------------------------------- 地面
  const floor = slab(0, -1, 0, HALF * 2 + 8, 2, HALF * 2 + 8, M.ground, 'floor',
    { material: 'concrete', cast: false });
  floor.receiveShadow = true;

  // 地面网格线：纵横各 8 条，纯视觉，给移动提供速度参照
  for (let i = -4; i <= 4; i++) {
    if (i === 0) continue;
    const d = i * 10;
    neon(0, 0.02, d, HALF * 2 - 4, 0.04, 0.12, M.grid);
    neon(d, 0.02, 0, 0.12, 0.04, HALF * 2 - 4, M.grid);
  }

  // ---------------------------------------------------------------- 围墙
  slab(0, WALL_H / 2, -HALF, HALF * 2 + 4, WALL_H, 2, M.wall, 'solid', { material: 'panel' });
  slab(0, WALL_H / 2, HALF, HALF * 2 + 4, WALL_H, 2, M.wall, 'solid', { material: 'panel' });
  slab(-HALF, WALL_H / 2, 0, 2, WALL_H, HALF * 2 + 4, M.wall, 'solid', { material: 'panel' });
  slab(HALF, WALL_H / 2, 0, 2, WALL_H, HALF * 2 + 4, M.wall, 'solid', { material: 'panel' });

  // 墙顶与墙脚各一圈霓虹
  for (const s of [-1, 1]) {
    neon(0, WALL_H - 0.25, s * (HALF - 0.9), HALF * 2 + 4, 0.16, 0.2, M.neonM);
    neon(s * (HALF - 0.9), WALL_H - 0.25, 0, 0.2, 0.16, HALF * 2 + 4, M.neonM);
    neon(0, 0.12, s * (HALF - 0.9), HALF * 2 + 4, 0.1, 0.14, M.neonC);
    neon(s * (HALF - 0.9), 0.12, 0, 0.14, 0.1, HALF * 2 + 4, M.neonC);
  }

  // ---------------------------------------------------------------- 中央高台
  const core = slab(0, CORE_TOP / 2, 0, CORE_HALF * 2, CORE_TOP, CORE_HALF * 2,
    M.core, 'solid', { material: 'panel' });
  core.receiveShadow = true;

  // 台面边缘一圈青色描边（贴地，不挡视线）
  const edgeY = CORE_TOP + 0.03;
  neon(0, edgeY, -CORE_HALF, CORE_HALF * 2, 0.06, 0.22, M.neonC);
  neon(0, edgeY, CORE_HALF, CORE_HALF * 2, 0.06, 0.22, M.neonC);
  neon(-CORE_HALF, edgeY, 0, 0.22, 0.06, CORE_HALF * 2, M.neonC);
  neon(CORE_HALF, edgeY, 0, 0.22, 0.06, CORE_HALF * 2, M.neonC);

  // 四面台阶：每面 6 级 × 0.5m，向外延伸 9.6m（15 → 24.6）
  const STEP_N = 6;
  const STEP_RUN = 1.6;
  const STEP_RISE = CORE_TOP / STEP_N;   // 0.5
  const STEP_W = 6;
  for (const [ax, sign] of [['x', 1], ['x', -1], ['z', 1], ['z', -1]]) {
    for (let j = 0; j < STEP_N; j++) {
      const top = STEP_RISE * (j + 1);
      const dist = CORE_HALF + (STEP_N - 0.5 - j) * STEP_RUN;
      const sx = ax === 'x' ? STEP_RUN : STEP_W;
      const sz = ax === 'x' ? STEP_W : STEP_RUN;
      const px = ax === 'x' ? sign * dist : 0;
      const pz = ax === 'z' ? sign * dist : 0;
      slab(px, top / 2, pz, sx, top, sz, M.core, 'solid', { material: 'panel' });
      // 台阶前沿的霓虹，指引上行路线
      if (j === STEP_N - 1) {
        const nx = ax === 'x' ? sign * (dist + STEP_RUN / 2 - 0.1) : 0;
        const nz = ax === 'z' ? sign * (dist + STEP_RUN / 2 - 0.1) : 0;
        neon(nx, top + 0.03, nz, ax === 'x' ? 0.12 : STEP_W, 0.06, ax === 'x' ? STEP_W : 0.12, M.neonA);
      }
    }
  }

  // 台上掩体：十字矮墙
  slab(-7, CORE_TOP + 0.6, 0, 0.6, 1.2, 4, M.cover, 'solid', { material: 'metal' });
  slab(7, CORE_TOP + 0.6, 0, 0.6, 1.2, 4, M.cover, 'solid', { material: 'metal' });
  slab(0, CORE_TOP + 0.6, -7, 4, 1.2, 0.6, M.cover, 'solid', { material: 'metal' });
  slab(0, CORE_TOP + 0.6, 7, 4, 1.2, 0.6, M.cover, 'solid', { material: 'metal' });

  // ---------------------------------------------------------------- 四角阶梯塔（中央台 → 环廊）
  // 沿对角线做三级平台，每级升 1.0m（单跳上限 1.4m），从台面 3m 爬到环廊 6m。
  // 用轴对齐方块堆叠，AABB 物理才走得上去；台阶沿轴放，避免和四面积木重叠。
  const ZIG = [
    { at: 18.5, size: 8.0, top: 4.0 },
    { at: 18.5, size: 5.5, top: 5.0 },
    { at: 18.5, size: 3.5, top: 6.0 },
  ];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      for (const L of ZIG) {
        slab(sx * L.at, L.top / 2, sz * L.at, L.size, L.top, L.size,
          M.ring, 'solid', { material: 'metal' });
      }
      // 最上一级的边缘描边，提示可以跳向环廊角
      neon(sx * 18.5, 6.03, sz * 18.5, 3.5, 0.06, 3.5, M.padGlow);
    }
  }

  // ---------------------------------------------------------------- 环廊
  const ringY = RING_TOP - RING_T / 2;
  // 南北两段（沿 x 延伸），东西两段（沿 z 延伸），四角自然交叠
  slab(0, ringY, -RING_R, RING_R * 2 + RING_W, RING_T, RING_W, M.ring, 'solid', { material: 'metal' });
  slab(0, ringY, RING_R, RING_R * 2 + RING_W, RING_T, RING_W, M.ring, 'solid', { material: 'metal' });
  slab(-RING_R, ringY, 0, RING_W, RING_T, RING_R * 2 + RING_W, M.ring, 'solid', { material: 'metal' });
  slab(RING_R, ringY, 0, RING_W, RING_T, RING_R * 2 + RING_W, M.ring, 'solid', { material: 'metal' });

  // 环廊外沿霓虹（四段，沿外缘走）
  const ringOut = RING_R + RING_W / 2 + 0.1;
  const ringIn = RING_R - RING_W / 2 - 0.1;
  neon(0, RING_TOP + 0.05, -ringOut, RING_R * 2 + RING_W, 0.1, 0.16, M.neonM);
  neon(0, RING_TOP + 0.05, ringOut, RING_R * 2 + RING_W, 0.1, 0.16, M.neonM);
  neon(-ringOut, RING_TOP + 0.05, 0, 0.16, 0.1, RING_R * 2 + RING_W, M.neonM);
  neon(ringOut, RING_TOP + 0.05, 0, 0.16, 0.1, RING_R * 2 + RING_W, M.neonM);
  // 内沿 + 底面轮廓：从地面仰视时环廊才不会糊成一块黑板
  neon(0, RING_TOP + 0.05, -ringIn, RING_R * 2 + RING_W, 0.09, 0.14, M.neonC);
  neon(0, RING_TOP + 0.05, ringIn, RING_R * 2 + RING_W, 0.09, 0.14, M.neonC);
  neon(-ringIn, RING_TOP + 0.05, 0, 0.14, 0.09, RING_R * 2 + RING_W, M.neonC);
  neon(ringIn, RING_TOP + 0.05, 0, 0.14, 0.09, RING_R * 2 + RING_W, M.neonC);
  const underY = RING_TOP - RING_T - 0.06;
  neon(0, underY, -RING_R, RING_R * 2 + RING_W, 0.1, 0.12, M.neonC);
  neon(0, underY, RING_R, RING_R * 2 + RING_W, 0.1, 0.12, M.neonC);
  neon(-RING_R, underY, 0, 0.12, 0.1, RING_R * 2 + RING_W, M.neonC);
  neon(RING_R, underY, 0, 0.12, 0.1, RING_R * 2 + RING_W, M.neonC);

  // 环廊支柱：让悬空的环廊有结构支撑，同时在地面形成绕柱走位
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      slab(sx * RING_R, (RING_TOP - RING_T) / 2, sz * RING_R,
        1.4, RING_TOP - RING_T, 1.4, M.tower, 'solid', { material: 'metal' });
    }
  }
  for (const s of [-1, 1]) {
    for (const off of [-13, 13]) {
      slab(off, (RING_TOP - RING_T) / 2, s * RING_R,
        1.0, RING_TOP - RING_T, 1.0, M.tower, 'solid', { material: 'metal' });
      slab(s * RING_R, (RING_TOP - RING_T) / 2, off,
        1.0, RING_TOP - RING_T, 1.0, M.tower, 'solid', { material: 'metal' });
    }
  }

  // 环廊上的矮墙掩体：每条边 2 段
  for (const s of [-1, 1]) {
    for (const off of [-13, 13]) {
      slab(off, RING_TOP + 0.6, s * (RING_R + 1), 2.6, 1.2, 0.5, M.cover, 'solid', { material: 'metal' });
      slab(s * (RING_R + 1), RING_TOP + 0.6, off, 0.5, 1.2, 2.6, M.cover, 'solid', { material: 'metal' });
    }
  }

  // ---------------------------------------------------------------- 四角塔楼
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const x = sx * TOWER_AT;
      const z = sz * TOWER_AT;
      slab(x, TOWER_TOP / 2, z, TOWER_HALF * 2, TOWER_TOP, TOWER_HALF * 2,
        M.tower, 'solid', { material: 'panel' });
      // 塔顶挑檐（比塔身宽 1m，便于抓边）
      slab(x, TOWER_TOP + 0.3, z, TOWER_HALF * 2 + 2, 0.6, TOWER_HALF * 2 + 2,
        M.tower, 'solid', { material: 'metal' });
      // 塔身竖条霓虹
      for (const dx of [-1, 1]) {
        for (const dz of [-1, 1]) {
          neon(x + dx * (TOWER_HALF - 0.05), TOWER_TOP / 2, z + dz * (TOWER_HALF - 0.05),
            0.14, TOWER_TOP - 1, 0.14, M.neonM);
        }
      }
      neon(x, TOWER_TOP + 0.62, z, TOWER_HALF * 2 + 2, 0.1, 0.16, M.neonC);
    }
  }

  // ---------------------------------------------------------------- 地面掩体
  // 两圈：内圈 12 组矮掩体（遮挡腰线），外圈 8 组高箱（切断超远视线）
  const coverRing = 31;
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2 + Math.PI / 12;
    const x = Math.cos(a) * coverRing;
    const z = Math.sin(a) * coverRing;
    const h = i % 3 === 0 ? 3.0 : 2.0;
    slab(x, h / 2, z, 3.2, h, 3.2, M.cover, 'solid', { material: 'metal' });
    neon(x, h + 0.04, z, 3.2, 0.06, 3.2, M.coverGlow);
  }
  const outerRing = 44.5;
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
    const x = Math.cos(a) * outerRing;
    const z = Math.sin(a) * outerRing;
    // L 形：一块长墙 + 一块短墙，形成绕后通道而不是死柱
    const long = 5.5;
    const short = 2.6;
    slab(x, 2.0, z, long, 4.0, 1.2, M.cover, 'solid', { material: 'panel' });
    const side = i % 2 ? 1 : -1;
    slab(x + side * (long / 2 - short / 2), 1.4, z + 2.4, short, 2.8, 1.2,
      M.cover, 'solid', { material: 'panel' });
    neon(x, 4.06, z, long, 0.06, 1.2, M.coverGlow);
  }

  // ---------------------------------------------------------------- 出生点
  const spawnPoints = [];
  // 外圈 16 个：半径 40，均匀分布（塔楼在半径 47 以外，不会出生在塔里）
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    spawnPoints.push(new THREE.Vector3(Math.cos(a) * SPAWN_R, 0.1, Math.sin(a) * SPAWN_R));
  }

  const playerSpawn = new THREE.Vector3(0, 0.2, -SPAWN_R);
  const playerSpawnYaw = Math.PI;   // 面向 +Z，也就是正对中央

  // ---------------------------------------------------------------- 每帧
  let tAcc = 0;
  function update(dt) {
    tAcc += dt;
    // 霓虹呼吸：幅度控制在 15% 以内，避免闪烁干扰瞄准
    const k = 0.9 + Math.sin(tAcc * 1.5) * 0.1;
    M.padGlow.opacity = 0.28 * k;
    M.coverGlow.opacity = 0.36 * k;
    coreLight.intensity = 22 + k * 8;
  }

  return {
    name: 'arena',
    root,
    floor,
    playerSpawn,
    playerSpawnYaw,
    spawnPoints,
    killY: KILL_Y,
    update,
    materials: { matGround: M.ground, matPanel: M.wall, matMetal: M.cover, matDark: M.tower },
    textures: {},
    lights: { sun, hemi, ambient },
    applyUnpackedTextures() { /* 本图不用解包贴图 */ },
    stats: { colliders: physics.boxes.length },
  };
}
