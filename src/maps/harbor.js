// NEON HARBOR // PIER-09 —— 霓虹雨夜港湾（180×180m，五层立体深水港）
//
// 空间布局（俯视，中心为原点，单位米，+Z 为北 / -Z 为南）：
//   y = -2.0   深水航道（z ∈ [-8, +8]）与外海，动态波纹+霓虹倒影，落水 y < -5.5 重生
//   y =  0.0   湿滑码头主地面（南/北双码头）、中央无人货驳（x ∈ [-20,20]）、东西双钢桥（x = ±56）
//   y =  3.2   一层集装箱迷宫、南观测起跑台、储油罐低层管廊（0.5m 工业台阶 / 二段跳直达）
//   y =  6.4~8 双层叠放集装箱、北区两层海关装卸库顶层（y=7.6）、高架钢栈桥（y=7.0）
//   y = 11.5~16 4 组悬吊集装箱（钩锁跨河中继）、西北/东南双雷达灯塔平台（y=16，对角射界 165m+）
//   y = 19~25  西/东双巨型龙门吊（x = ±28，横梁长 116m，带攀爬塔与狙击掩体）
//   x = ±88    东西 160m 连续海堤霓虹跑墙走廊（高速侧翼通道）
//
// 纯程序化 Three.js + CanvasTexture + GLSL，零外部 GLB 依赖，离线/打包开箱即玩。

import * as THREE from 'three';

// ---------------------------------------------------------------- 尺寸常量
const HALF = 90;            // 场地半径（180×180m）
const CANAL_HALF = 8;       // 中央航道半宽（总宽 16m）
const WATER_Y = -1.4;       // 浅水表面高度（下方 -1.65m 为可踩踏涉水池底，落水不传送）
const CANAL_FLOOR_Y = -1.65;
const KILL_Y = -60;         // 边缘全由空气墙限制，仅作极端穿模兜底

const SEAWALL_H = 13.5;     // 东西海堤跑墙高度
const CONT_L = 10.0;        // 标准集装箱长
const CONT_W = 3.4;         // 标准集装箱宽（适合 Alter 穿越门打穿）
const CONT_H = 3.2;         // 标准集装箱高

const CRANE_X = 28;         // 双龙门吊 X 坐标（间距 56m）
const CRANE_SPAN = 116;     // 龙门吊横梁总长（z ∈ [-58, +58]）
const CRANE_W_Y = 19.0;     // 西龙门吊主梁顶面
const CRANE_E_Y = 21.0;     // 东龙门吊主梁顶面

// ---------------------------------------------------------------- 调色与随机（温暖海岸黄昏基调：金橙落日 + 暮蓝紫天顶 + 港口霓虹点缀）
const COL = {
  skyTop: 0x2d4870,
  skyMid: 0x7c5d78,
  skyHorizon: 0xe89866,
  fog: 0x8e6b6b,
  cyan: 0x2beaff,
  magenta: 0xff4c9a,
  amber: 0xffb347,
  redBeacon: 0xff3b47,
  lime: 0x48ffa8,
  asphalt: 0x525c68,
  concrete: 0x7b8694,
  steel: 0x6b7888,
  steelLight: 0x95a4b5,
  craneWest: 0x487690,
  craneEast: 0xa6693a,
};

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function canvasTex(w, h, draw, { repeat = [1, 1] } = {}) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  draw(ctx, w, h);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat[0], repeat[1]);
  tex.anisotropy = 4;
  return tex;
}

// ---------------------------------------------------------------- 程序化贴图
/** 雨湿码头混凝土铺装：分格缝 + 轮胎印 + 积水反光斑块 */
function makeWetDockTex() {
  return canvasTex(512, 512, (ctx, w, h) => {
    const r = rng(901);
    ctx.fillStyle = '#586370';
    ctx.fillRect(0, 0, w, h);

    // 积水深浅斑块
    for (let i = 0; i < 42; i++) {
      const x = r() * w;
      const y = r() * h;
      const rad = 22 + r() * 75;
      const g = ctx.createRadialGradient(x, y, 2, x, y, rad);
      const dark = r() > 0.4;
      g.addColorStop(0, dark ? 'rgba(42,50,62,0.34)' : 'rgba(175,155,145,0.22)');
      g.addColorStop(1, 'rgba(65,75,88,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x - rad, y - rad, rad * 2, rad * 2);
    }

    // 大板混凝土接缝
    ctx.strokeStyle = 'rgba(18,24,33,0.68)';
    ctx.lineWidth = 3;
    for (let i = 0; i <= w; i += 128) {
      ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, h); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(w, i); ctx.stroke();
    }
    // 细颗粒噪点
    for (let i = 0; i < 3600; i++) {
      const v = 55 + Math.floor(r() * 55);
      ctx.fillStyle = `rgba(${v},${v + 12},${v + 24},${0.06 + r() * 0.1})`;
      ctx.fillRect(r() * w, r() * h, 2, 2);
    }
  }, { repeat: [18, 8] });
}

/** 瓦楞钢板集装箱贴图 */
function makeContainerTex(baseHex, stripeHex, code, seed) {
  return canvasTex(512, 256, (ctx, w, h) => {
    const r = rng(seed);
    ctx.fillStyle = baseHex;
    ctx.fillRect(0, 0, w, h);

    // 垂直波纹钢肋
    for (let x = 0; x < w; x += 16) {
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      ctx.fillRect(x, 0, 5, h);
      ctx.fillStyle = 'rgba(255,255,255,0.11)';
      ctx.fillRect(x + 5, 0, 3, h);
    }

    // 上下加厚钢框
    ctx.fillStyle = 'rgba(10,16,24,0.45)';
    ctx.fillRect(0, 0, w, 18);
    ctx.fillRect(0, h - 18, w, 18);
    ctx.fillRect(0, 0, 14, h);
    ctx.fillRect(w - 14, 0, 14, h);

    // 工业识别色带
    ctx.fillStyle = stripeHex;
    ctx.fillRect(22, h - 54, w - 44, 14);

    // 编号喷涂
    ctx.fillStyle = 'rgba(240,248,255,0.88)';
    ctx.font = 'bold 42px "Bahnschrift", "Consolas", sans-serif';
    ctx.textBaseline = 'middle';
    ctx.fillText(code, 34, 86);
    ctx.font = '18px "Consolas", monospace';
    ctx.fillStyle = 'rgba(220,238,255,0.65)';
    ctx.fillText('NEON HARBOR // PIER-09', 36, 130);

    // 雨水锈迹竖痕
    for (let i = 0; i < 45; i++) {
      ctx.fillStyle = `rgba(18,12,8,${0.06 + r() * 0.14})`;
      ctx.fillRect(r() * w, 16, 2 + r() * 4, 24 + r() * 140);
    }
  }, { repeat: [1, 1] });
}

/** 工业混凝土墙面板贴图（海堤/仓库/雷达塔） */
function makeConcreteWallTex() {
  return canvasTex(512, 512, (ctx, w, h) => {
    const r = rng(404);
    ctx.fillStyle = '#737f8e';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(20,28,38,0.55)';
    ctx.lineWidth = 3;
    for (let y = 0; y <= h; y += 64) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
    }
    for (let x = 0; x <= w; x += 128) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
    }
    // 顶部雨水流痕
    for (let i = 0; i < 80; i++) {
      const gx = r() * w;
      const gh = 40 + r() * 240;
      const grad = ctx.createLinearGradient(0, 0, 0, gh);
      grad.addColorStop(0, 'rgba(12,18,26,0.34)');
      grad.addColorStop(1, 'rgba(12,18,26,0)');
      ctx.fillStyle = grad;
      ctx.fillRect(gx, 0, 2 + r() * 6, gh);
    }
  }, { repeat: [2, 2] });
}

/** 黄黑工业警示条贴图 */
function makeHazardTex() {
  return canvasTex(256, 64, (ctx, w, h) => {
    ctx.fillStyle = '#192028';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#f2a429';
    for (let x = -h; x < w + h; x += 48) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x + 22, 0);
      ctx.lineTo(x + 22 - h, h);
      ctx.lineTo(x - h, h);
      ctx.closePath();
      ctx.fill();
    }
  }, { repeat: [6, 1] });
}

/** 港口发光巨幅霓虹招牌贴图 */
function makeBillboardTex(title, sub, accent = '#1ee8ff') {
  return canvasTex(512, 192, (ctx, w, h) => {
    ctx.fillStyle = '#09131f';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 6;
    ctx.strokeRect(8, 8, w - 16, h - 16);

    ctx.fillStyle = accent;
    ctx.fillRect(20, 20, 12, h - 40);
    ctx.font = 'bold 62px "Bahnschrift", "Consolas", sans-serif';
    ctx.textBaseline = 'middle';
    ctx.fillText(title, 50, 78);

    ctx.fillStyle = '#dff6ff';
    ctx.font = '24px "Consolas", monospace';
    ctx.fillText(sub, 52, 136);
  });
}

/** 黄昏天空反射 IBL，让湿码头与金属龙门吊呈现落日金橙+暮蓝高光 */
function buildDuskEnv(renderer) {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0.0, '#2e4b74');
  g.addColorStop(0.38, '#7e607c');
  g.addColorStop(0.55, '#e89864');
  g.addColorStop(0.66, '#f2bd82');
  g.addColorStop(1.0, '#4f5564');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 512, 256);

  // 低空落日反光与港口霓虹微光点
  const spots = [
    [160, 118, 92, 'rgba(255,214,150,0.88)'],
    [320, 126, 62, 'rgba(50,225,255,0.42)'],
    [420, 126, 58, 'rgba(255,115,155,0.42)'],
  ];
  for (const [x, y, r, col] of spots) {
    const rg = ctx.createRadialGradient(x, y, 2, x, y, r);
    rg.addColorStop(0, col);
    rg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = rg;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromEquirectangular(tex).texture;
  pmrem.dispose();
  tex.dispose();
  return env;
}

// ---------------------------------------------------------------- 主构建入口
export function buildHarbor(scene, physics, renderer) {
  const root = new THREE.Group();
  root.name = 'world';
  scene.add(root);

  physics.legacy = true;    // 轴对齐 AABB 碰撞 + 自由跑墙，与 NEON//DIVE 动量手感完全一致
  physics.wrap = null;      // 180×180m 有限海港
  physics.stepUp = 0.55;    // 0.5m 级工业台阶顺滑抬脚

  scene.background = new THREE.Color(COL.fog);
  scene.fog = new THREE.FogExp2(COL.fog, 0.0038);
  if (renderer) {
    scene.environment = buildDuskEnv(renderer);
    scene.environmentIntensity = 0.78;
  }

  // ---------------------------------------------------------------- 材质库
  const dockTex = makeWetDockTex();
  const wallTex = makeConcreteWallTex();
  const hazardTex = makeHazardTex();

  const M = {
    dock: new THREE.MeshStandardMaterial({
      color: 0xaab4c0, map: dockTex, roughness: 0.34, metalness: 0.18, envMapIntensity: 1.05,
    }),
    bargeDeck: new THREE.MeshStandardMaterial({
      color: 0x7b8896, roughness: 0.48, metalness: 0.36,
    }),
    bargeHull: new THREE.MeshStandardMaterial({
      color: 0x5c4349, roughness: 0.65, metalness: 0.32,
    }),
    concrete: new THREE.MeshStandardMaterial({
      color: 0xa2aab4, map: wallTex, roughness: 0.76, metalness: 0.10,
    }),
    concreteDark: new THREE.MeshStandardMaterial({
      color: 0x6f7a88, map: wallTex, roughness: 0.80, metalness: 0.14,
    }),
    steel: new THREE.MeshStandardMaterial({
      color: 0x8d9aa8, roughness: 0.46, metalness: 0.56,
    }),
    steelDark: new THREE.MeshStandardMaterial({
      color: 0x586575, roughness: 0.52, metalness: 0.62,
    }),
    catwalk: new THREE.MeshStandardMaterial({
      color: 0x9aa9b8, roughness: 0.55, metalness: 0.44,
    }),
    craneW: new THREE.MeshStandardMaterial({
      color: 0x538dad, roughness: 0.48, metalness: 0.48,
    }),
    craneE: new THREE.MeshStandardMaterial({
      color: 0xb87544, roughness: 0.48, metalness: 0.48,
    }),
    silo: new THREE.MeshStandardMaterial({
      color: 0xaab4c0, roughness: 0.38, metalness: 0.55,
    }),
    hazard: new THREE.MeshStandardMaterial({
      color: 0xffffff, map: hazardTex, roughness: 0.58, metalness: 0.15,
    }),
    glass: new THREE.MeshStandardMaterial({
      color: 0xa2d6f0, roughness: 0.16, metalness: 0.76, transparent: true, opacity: 0.56,
    }),
    // 5 种高辨识度集装箱涂装（黄昏提亮，远近轮廓清晰可读）
    containers: [
      new THREE.MeshStandardMaterial({ map: makeContainerTex('#a63f48', '#ffb347', 'KWL-09', 101), roughness: 0.54, metalness: 0.30 }),
      new THREE.MeshStandardMaterial({ map: makeContainerTex('#2e7c8f', '#42f0ff', 'ND-42', 102), roughness: 0.52, metalness: 0.32 }),
      new THREE.MeshStandardMaterial({ map: makeContainerTex('#b87830', '#ffe694', 'PIER-7', 103), roughness: 0.56, metalness: 0.28 }),
      new THREE.MeshStandardMaterial({ map: makeContainerTex('#4e6484', '#ff5ea6', 'TYPH-8', 104), roughness: 0.50, metalness: 0.36 }),
      new THREE.MeshStandardMaterial({ map: makeContainerTex('#3b7360', '#58ffad', 'HARB-3', 105), roughness: 0.54, metalness: 0.30 }),
    ],
    neonC: new THREE.MeshBasicMaterial({ color: COL.cyan }),
    neonM: new THREE.MeshBasicMaterial({ color: COL.magenta }),
    neonA: new THREE.MeshBasicMaterial({ color: COL.amber }),
    neonR: new THREE.MeshBasicMaterial({ color: COL.redBeacon }),
    neonGlowC: new THREE.MeshBasicMaterial({ color: COL.cyan, transparent: true, opacity: 0.42 }),
    neonGlowA: new THREE.MeshBasicMaterial({ color: COL.amber, transparent: true, opacity: 0.42 }),
    neonGlowM: new THREE.MeshBasicMaterial({ color: COL.magenta, transparent: true, opacity: 0.42 }),
    cable: new THREE.MeshBasicMaterial({ color: 0x8ea6bd }),
    // 体积雾探照灯光束：沿光束轴向自然衰减至透明 + 菲涅尔边缘柔化，彻底消除硬切管感
    beamCone: new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uColor: { value: new THREE.Color(0xffdfa8) },
      },
      vertexShader: /* glsl */`
        varying vec2 vUv;
        varying vec3 vNormalV;
        varying vec3 vViewPos;
        void main() {
          vUv = uv;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vViewPos = -mv.xyz;
          vNormalV = normalize(normalMatrix * normal);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */`
        uniform vec3 uColor;
        varying vec2 vUv;
        varying vec3 vNormalV;
        varying vec3 vViewPos;
        void main() {
          // ConeGeometry: uv.y = 1 在灯头尖端，uv.y = 0 在远端开口
          float axial = smoothstep(0.0, 0.78, vUv.y) * smoothstep(1.0, 0.88, vUv.y);
          float edge = pow(abs(dot(normalize(vNormalV), normalize(vViewPos))), 1.75);
          float alpha = axial * edge * 0.15;
          gl_FragColor = vec4(uColor, alpha);
        }`,
    }),
    distantCity: new THREE.MeshBasicMaterial({ color: 0x4c485a }),
  };

  const unitBox = new THREE.BoxGeometry(1, 1, 1);

  /** 实体方块：视觉 + AABB 1:1 严格一致 */
  function slab(x, y, z, sx, sy, sz, mat, tag = 'solid', opts = {}) {
    const mesh = new THREE.Mesh(unitBox, mat);
    mesh.position.set(x, y, z);
    mesh.scale.set(sx, sy, sz);
    mesh.castShadow = opts.cast !== false;
    mesh.receiveShadow = opts.receive !== false;
    root.add(mesh);
    if (opts.collide !== false) {
      physics.addBox(x, y, z, sx, sy, sz, tag, opts.material || 'panel');
    }
    return mesh;
  }

  /** 纯视觉装饰块（不参与碰撞） */
  function decor(x, y, z, sx, sy, sz, mat) {
    const mesh = new THREE.Mesh(unitBox, mat);
    mesh.position.set(x, y, z);
    mesh.scale.set(sx, sy, sz);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    root.add(mesh);
    return mesh;
  }

  /** 标准集装箱：底面在 baseY，支持沿 X 或沿 Z 放置，自动加顶边微光导视 */
  let contSeq = 0;
  function container(x, baseY, z, alongZ = true, colorIdx = -1, accentMat = null) {
    const sx = alongZ ? CONT_W : CONT_L;
    const sz = alongZ ? CONT_L : CONT_W;
    const mat = M.containers[(colorIdx >= 0 ? colorIdx : contSeq++) % M.containers.length];
    const m = slab(x, baseY + CONT_H / 2, z, sx, CONT_H, sz, mat, 'solid', { material: 'metal' });
    if (accentMat) {
      decor(x, baseY + CONT_H + 0.03, z, sx * 0.94, 0.06, 0.12, accentMat);
    }
    return m;
  }

  /**
   * 工业直跑楼梯：从 baseY 升至 topY，每级不超过 0.5m（匹配 stepUp=0.55）。
   * dirX / dirZ 指明「往上走」的水平方向（单位轴向量）。
   */
  function stairs(startX, startZ, baseY, topY, width, runTotal, dirX, dirZ, mat = M.steel) {
    const riseTotal = topY - baseY;
    const steps = Math.max(2, Math.ceil(riseTotal / 0.48));
    const stepRise = riseTotal / steps;
    const stepRun = runTotal / steps;
    const alongX = Math.abs(dirX) > 0.5;
    for (let i = 0; i < steps; i++) {
      const h = stepRise * (i + 1);
      const dist = (i + 0.5) * stepRun;
      const cx = startX + dirX * dist;
      const cz = startZ + dirZ * dist;
      const sx = alongX ? stepRun : width;
      const sz = alongX ? width : stepRun;
      slab(cx, baseY + h / 2, cz, sx, h, sz, mat, 'stair', { material: 'metal' });
    }
    // 顶部前沿琥珀指引线
    const ex = startX + dirX * (runTotal - 0.12);
    const ez = startZ + dirZ * (runTotal - 0.12);
    decor(ex, topY + 0.04, ez, alongX ? 0.16 : width, 0.06, alongX ? width : 0.16, M.neonA);
  }

  // ---------------------------------------------------------------- 黄昏天空盒 + 落日光照
  const skySunDir = new THREE.Vector3(-0.62, 0.22, 0.75).normalize();
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uTop: { value: new THREE.Color(COL.skyTop) },
      uMid: { value: new THREE.Color(COL.skyMid) },
      uHorizon: { value: new THREE.Color(COL.skyHorizon) },
      uSunDir: { value: skySunDir },
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */`
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 uTop; uniform vec3 uMid; uniform vec3 uHorizon;
      uniform vec3 uSunDir; uniform float uTime;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        float h = clamp(d.y * 0.5 + 0.5, 0.0, 1.0);
        vec3 col = mix(uHorizon, uMid, smoothstep(0.47, 0.64, h));
        col = mix(col, uTop, smoothstep(0.60, 0.94, h));
        // 温暖落日圆盘与余晖光晕（不刺眼、不过曝 Bloom）
        float sDot = max(dot(d, uSunDir), 0.0);
        float sunDisc = pow(sDot, 260.0) * 1.15;
        float sunHalo = pow(sDot, 7.5) * 0.36;
        col += vec3(1.0, 0.74, 0.44) * (sunDisc + sunHalo);
        // 暖橙晚霞云纹
        float cloud = sin(d.x * 6.5 + uTime * 0.04) * sin(d.z * 5.5 - uTime * 0.03);
        col += vec3(0.18, 0.10, 0.08) * max(0.0, cloud) * smoothstep(0.50, 0.78, h) * 0.55;
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(450, 32, 20), skyMat);
  sky.name = 'sky';
  scene.add(sky);

  // 黄昏暖金低角度主太阳光（清晰通透、长斜影富有海岸暮色层次，同时控制亮度不过曝 Bloom）
  const sunDir = new THREE.Vector3(-0.55, 0.58, 0.60).normalize();
  const sun = new THREE.DirectionalLight(0xffcb8e, 2.55);
  sun.position.copy(sunDir).multiplyScalar(140);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -105;
  sun.shadow.camera.right = 105;
  sun.shadow.camera.top = 105;
  sun.shadow.camera.bottom = -105;
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 310;
  sun.shadow.bias = -0.0008;
  sun.shadow.normalBias = 0.04;
  scene.add(sun);
  scene.add(sun.target);

  const hemi = new THREE.HemisphereLight(0xffd2b0, 0x62738a, 1.32);
  scene.add(hemi);
  const ambient = new THREE.AmbientLight(0xd8c2b8, 0.66);
  scene.add(ambient);

  // 分区港口高杆泛光补光（南暖琥珀 / 中央冷青 / 北晚霞品红，黄昏下温和点缀）
  const portLights = [
    new THREE.PointLight(0xffb45c, 55, 115, 1.5),
    new THREE.PointLight(0x52e8ff, 50, 115, 1.5),
    new THREE.PointLight(0xff6eb0, 50, 115, 1.5),
  ];
  portLights[0].position.set(0, 22, -48);
  portLights[1].position.set(0, 24, 0);
  portLights[2].position.set(0, 22, 52);
  for (const l of portLights) scene.add(l);

  // ---------------------------------------------------------------- 动态黄昏海面
  const waterMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uDeep: { value: new THREE.Color(0x1f354d) },
      uSunCol: { value: new THREE.Color(0xffb670) },
      uFogCol: { value: new THREE.Color(COL.fog) },
      uCyan: { value: new THREE.Color(COL.cyan) },
      uMag: { value: new THREE.Color(COL.magenta) },
      uAmb: { value: new THREE.Color(COL.amber) },
    },
    vertexShader: /* glsl */`
      varying vec3 vWorld;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */`
      uniform float uTime;
      uniform vec3 uDeep; uniform vec3 uSunCol; uniform vec3 uFogCol;
      uniform vec3 uCyan; uniform vec3 uMag; uniform vec3 uAmb;
      varying vec3 vWorld;
      void main() {
        vec2 p = vWorld.xz;
        // 双层波浪 + 细雨碎光
        float w1 = sin(p.x * 0.35 + uTime * 1.6) * cos(p.y * 0.42 - uTime * 1.2);
        float w2 = sin(p.x * 0.9 - p.y * 0.7 + uTime * 2.5) * 0.5;
        float ripple = sin(length(fract(p * 0.18) - 0.5) * 28.0 - uTime * 5.2);
        float spec = smoothstep(0.42, 0.96, (w1 + w2) * 0.5 + ripple * 0.22);

        vec3 col = uDeep + vec3(0.08, 0.06, 0.07) * (w1 * 0.5 + 0.5);
        // 落日海面金橙碎光 + 港口分区倒影
        float inCanal = exp(-pow(p.y * 0.08, 2.0));
        vec3 refl = mix(uSunCol, uMag, smoothstep(-50.0, 55.0, p.y) * 0.45);
        refl = mix(refl, mix(uSunCol, uCyan, 0.5), inCanal);
        col += refl * spec * (0.34 + inCanal * 0.24);

        // 远海随距离柔滑融入黄昏海雾（与场景雾色/雾密度一致，彻底淡化边界截断感）
        float dist = length(p);
        float fogK = clamp(1.0 - exp(-pow(dist * 0.0040, 2.0)), 0.0, 0.98);
        col = mix(col, uFogCol, fogK);
        gl_FragColor = vec4(col, 0.88);
      }`,
    transparent: true,
  });
  const water = new THREE.Mesh(new THREE.PlaneGeometry(860, 860), waterMat);
  water.rotation.x = -Math.PI / 2;
  water.position.y = WATER_Y;
  root.add(water);

  // 中央航道浅水硬底（y = -1.65m，涉水可踩可跳，彻底替代落水传送回出生点）
  slab(0, CANAL_FLOOR_Y - 0.5, 0, HALF * 2, 1.0, CANAL_HALF * 2 + 2, M.concreteDark, 'floor',
    { material: 'concrete', cast: false });
  // 航道两岸 4 组涉水上岸钢台阶（y = -1.65 → 0.0m，走下航道可随时顺畅跑上岸）
  for (const sx of [-36, 36]) {
    stairs(sx, -2.5, CANAL_FLOOR_Y, 0, 3.6, 5.5, 0, -1, M.steel);
    stairs(sx, 2.5, CANAL_FLOOR_Y, 0, 3.6, 5.5, 0, 1, M.steel);
  }

  // ---------------------------------------------------------------- 南北双码头地面（留出 z ∈ [-8, +8] 航道）
  const pierLen = HALF - CANAL_HALF;            // 82m
  const pierZ = CANAL_HALF + pierLen / 2;       // 49m
  const floorSouth = slab(0, -1, -pierZ, HALF * 2, 2, pierLen, M.dock, 'floor', { material: 'concrete', cast: false });
  const floorNorth = slab(0, -1, pierZ, HALF * 2, 2, pierLen, M.dock, 'floor', { material: 'concrete', cast: false });
  const floor = floorSouth;

  // 航道深水混凝土护岸壁（让码头下方落进水里，不会像浮空纸片）
  decor(0, -1.6, -CANAL_HALF - 0.3, HALF * 2, 3.2, 0.6, M.concreteDark);
  decor(0, -1.6, CANAL_HALF + 0.3, HALF * 2, 3.2, 0.6, M.concreteDark);
  // 码头临水警示条 + 青色水岸灯带
  for (const s of [-1, 1]) {
    decor(0, 0.02, s * (CANAL_HALF + 0.5), HALF * 2 - 4, 0.04, 0.85, M.hazard);
    decor(0, 0.06, s * (CANAL_HALF + 0.06), HALF * 2 - 4, 0.08, 0.14, M.neonC);
  }

  // 中央主干道标线（x = ±9.5，供 14 m/s 滑铲参考速度）
  for (const sx of [-1, 1]) {
    decor(sx * 9.5, 0.02, -49, 0.18, 0.02, 74, M.neonGlowA);
    decor(sx * 9.5, 0.02, 49, 0.18, 0.02, 74, M.neonGlowM);
  }
  for (let z = -80; z <= -14; z += 8) decor(0, 0.02, z, 0.28, 0.02, 3.4, M.neonGlowA);
  for (let z = 14; z <= 80; z += 8) decor(0, 0.02, z, 0.28, 0.02, 3.4, M.neonGlowM);

  // ---------------------------------------------------------------- 中央航道：无人货驳 + 东西双钢桥 + 护岸柱
  // 1) 中央无人货驳（x ∈ [-20, 20], z ∈ [-5.2, 5.2]，甲板平齐 y=0）
  slab(0, -1.1, 0, 40, 2.2, 10.4, M.bargeDeck, 'floor', { material: 'metal', cast: false });
  decor(0, -1.5, -5.3, 40.4, 1.4, 0.25, M.bargeHull);
  decor(0, -1.5, 5.3, 40.4, 1.4, 0.25, M.bargeHull);
  decor(0, 0.04, -5.1, 39.6, 0.07, 0.14, M.neonC);
  decor(0, 0.04, 5.1, 39.6, 0.07, 0.14, M.neonC);

  // 四条宽栈桥连接货驳与南北码头（宽 6.6m，AI 与玩家顺畅通行）
  for (const bx of [-12, 12]) {
    for (const sz of [-1, 1]) {
      slab(bx, -0.3, sz * 6.6, 6.6, 0.6, 3.2, M.steel, 'floor', { material: 'metal' });
      decor(bx - 3.25, 0.08, sz * 6.6, 0.1, 0.1, 3.1, M.neonA);
      decor(bx + 3.25, 0.08, sz * 6.6, 0.1, 0.1, 3.1, M.neonA);
    }
  }
  // 货驳甲板上的错位集装箱掩体（留出中通道 + 可跳上箱顶）
  container(-3.5, 0, -1.3, false, 1, M.neonC);
  container(8.0, 0, 1.5, false, 0, M.neonA);
  // 货驳小跳箱（y=1.1 / 2.2）方便直接上货驳集装箱顶
  slab(-10.2, 0.55, -1.3, 2.2, 1.1, 2.2, M.steel, 'solid', { material: 'metal' });
  slab(-8.6, 1.1, -1.3, 1.4, 2.2, 2.2, M.steel, 'solid', { material: 'metal' });

  // 2) 东西双钢桁架桥（x = ±56，宽 12m，跨整个航道）
  for (const sx of [-1, 1]) {
    const bx = sx * 56;
    slab(bx, -0.35, 0, 12, 0.7, CANAL_HALF * 2 + 1.0, M.steel, 'floor', { material: 'metal' });
    // 桥两侧低栏板（高 0.9m，保护走位但不挡视线）
    for (const side of [-1, 1]) {
      slab(bx + side * 5.75, 0.45, 0, 0.5, 0.9, CANAL_HALF * 2, M.steelDark, 'solid', { material: 'metal' });
      decor(bx + side * 5.75, 0.94, 0, 0.16, 0.08, CANAL_HALF * 2, sx < 0 ? M.neonC : M.neonA);
    }
    // 桥上高架钢门架（y=7.2，可当钩锁锚点）
    for (const side of [-1, 1]) {
      slab(bx + side * 5.5, 3.6, 0, 0.9, 7.2, 0.9, M.steelDark, 'solid', { material: 'metal' });
    }
    slab(bx, 7.2, 0, 12.2, 0.8, 1.0, M.steel, 'solid', { material: 'metal' });
    decor(bx, 7.66, 0, 11.8, 0.12, 0.16, M.neonC);
  }

  // 3) 航道岸边安全护墩（避免 AI 巡逻无脑掉水，同时留出宽阔飞跃口）
  const curbSpans = [
    [-81, -64], [-48, -17], [-6.5, 6.5], [17, 48], [64, 81],
  ];
  for (const [x1, x2] of curbSpans) {
    const cx = (x1 + x2) / 2;
    const len = x2 - x1;
    for (const sz of [-1, 1]) {
      slab(cx, 0.45, sz * (CANAL_HALF + 0.45), len, 0.9, 0.55, M.concreteDark, 'solid', { material: 'concrete' });
    }
  }

  // ---------------------------------------------------------------- 外围海堤与南北护栏
  // 东西连续 13.5m 高海堤跑墙走廊（x = ±89）
  for (const sx of [-1, 1]) {
    const wx = sx * (HALF - 1);
    slab(wx, SEAWALL_H / 2, 0, 2.0, SEAWALL_H, HALF * 2, M.concrete, 'solid', { material: 'concrete' });
    // 顶/底长条霓虹，指引高速跑墙线
    decor(wx - sx * 1.05, SEAWALL_H - 0.35, 0, 0.14, 0.2, HALF * 2 - 4, sx < 0 ? M.neonC : M.neonM);
    decor(wx - sx * 1.05, 4.2, 0, 0.12, 0.14, HALF * 2 - 4, M.neonGlowC);
    decor(wx - sx * 1.05, 0.18, 0, 0.12, 0.12, HALF * 2 - 4, M.neonC);

    // 沿海堤内壁的巨幅雨夜港口灯牌（纯视觉贴墙，不阻碍跑墙）
    const signs = sx < 0
      ? [['PIER-09', 'WEST SEAWALL // RUNWAY', '#1ee8ff'], ['CARGO BAY', 'DEEPWATER TERMINAL', '#ff9e2c'], ['TYPHOON', 'HIGH-SPEED FLANK', '#ff2e88']]
      : [['NEON PORT', 'EAST SEAWALL // RUNWAY', '#ff2e88'], ['GANTRY 02', 'HEAVY LIFT ZONE', '#ff9e2c'], ['SECTOR 09', 'RESTRICTED QUAY', '#1ee8ff']];
    const signZs = [-52, 0, 52];
    for (let i = 0; i < 3; i++) {
      const [t, s, c] = signs[i];
      const matSign = new THREE.MeshBasicMaterial({ map: makeBillboardTex(t, s, c) });
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(14, 5.2), matSign);
      plane.position.set(wx - sx * 1.08, 7.2, signZs[i]);
      plane.rotation.y = sx < 0 ? Math.PI / 2 : -Math.PI / 2;
      root.add(plane);
    }

    // 海堤旁航道口两侧的高速起跳助跑台（y = 2.6m），方便滑铲起跳直接贴海堤飞跃航道
    for (const sz of [-1, 1]) {
      slab(sx * 84.5, 1.3, sz * 15, 5.0, 2.6, 5.0, M.steel, 'solid', { material: 'metal' });
      stairs(sx * 84.5, sz * 23, 0, 2.6, 4.4, 5.5, 0, -sz, M.steelDark);
    }
  }

  // 南北临海低矮护沿 + 缆桩（取代生硬 3.4m 实心高墙，让可玩码头自然过渡到外港海面）
  for (const sz of [-1, 1]) {
    const wz = sz * (HALF - 0.6);
    slab(0, 0.3, wz, HALF * 2 - 4, 0.6, 1.1, M.concreteDark, 'solid', { material: 'concrete' });
    decor(0, 0.64, wz - sz * 0.45, HALF * 2 - 4, 0.08, 0.14, sz < 0 ? M.neonGlowA : M.neonGlowM);
    for (let bx = -80; bx <= 80; bx += 16) {
      decor(bx, 0.72, wz, 0.7, 0.9, 0.7, M.steelDark);
    }
  }
  // 四周隐形空气墙（高 44m）：彻底限制在 ±88.5m 活动区内，既不挡外港视野，也不再掉落传送
  for (const s of [-1, 1]) {
    physics.addBox(0, 20, s * (HALF - 1.2), HALF * 2 + 4, 44, 1.2, 'solid', 'panel');
    physics.addBox(s * (HALF - 1.2), 20, 0, 1.2, 44, HALF * 2 + 4, 'solid', 'panel');
  }

  // ---------------------------------------------------------------- 双巨型龙门吊（x = ±28，y = 19m / 21m）
  const beacons = [];
  function buildGantryCrane(cx, deckY, craneMat, accentMat) {
    const legHalfX = 4.2;
    const legZs = [-24, 24];

    // 4 根粗壮钢支腿（底部跨在南北码头上）
    for (const lx of [-legHalfX, legHalfX]) {
      for (const lz of legZs) {
        slab(cx + lx, deckY / 2, lz, 2.1, deckY, 2.1, craneMat, 'solid', { material: 'metal' });
        // 支腿发光竖线，雨雾中远距极易识别
        decor(cx + lx + (lx < 0 ? -1.08 : 1.08), deckY / 2, lz, 0.12, deckY - 1.5, 0.16, accentMat);
      }
      // 沿 Z 轴联系纵梁（y = 11m，装饰兼钩锁点）
      slab(cx + lx, 11.2, 0, 1.0, 1.1, 48, M.steelDark, 'solid', { material: 'metal' });
    }
    // 门架横撑
    for (const lz of legZs) {
      slab(cx, deckY - 1.4, lz, legHalfX * 2 + 2.4, 1.4, 1.6, craneMat, 'solid', { material: 'metal' });
    }

    // 主走道大梁（长 116m，宽 5.4m，顶面在 deckY，绝佳狙击走廊）
    slab(cx, deckY - 0.55, 0, 5.4, 1.1, CRANE_SPAN, craneMat, 'solid', { material: 'metal' });
    decor(cx - 2.75, deckY + 0.04, 0, 0.14, 0.1, CRANE_SPAN, accentMat);
    decor(cx + 2.75, deckY + 0.04, 0, 0.14, 0.1, CRANE_SPAN, accentMat);

    // 梁上分段半身掩体护栏（高 1.15m，给狙击手掩体但不封死视野）
    for (let z = -52; z <= 52; z += 13) {
      for (const side of [-1, 1]) {
        slab(cx + side * 2.45, deckY + 0.58, z, 0.35, 1.16, 4.8, M.steelDark, 'solid', { material: 'metal' });
      }
    }
    // 梁两端防坠挡板
    for (const sz of [-1, 1]) {
      slab(cx, deckY + 0.6, sz * (CRANE_SPAN / 2 - 0.3), 5.4, 1.2, 0.5, M.hazard, 'solid', { material: 'metal' });
    }

    // 顶部龙门桁架高塔 + 航空红灯（纯视觉+超高钩锁锚点）
    const topY = deckY + 6.2;
    for (const lz of [-24, 24]) {
      for (const side of [-1, 1]) {
        slab(cx + side * 2.5, deckY + 3.1, lz, 0.8, 6.2, 0.8, craneMat, 'solid', { material: 'metal' });
      }
      slab(cx, topY, lz, 6.0, 0.9, 1.0, craneMat, 'solid', { material: 'metal' });
      const b = decor(cx, topY + 0.8, lz, 0.55, 0.55, 0.55, M.neonR);
      beacons.push(b);
    }
    // 中央司机天车控制室（南北通透，东西侧有墙体可放穿越门/躲狙）
    for (const side of [-1, 1]) {
      slab(cx + side * 2.45, deckY + 1.9, 0, 0.45, 3.8, 7.0, M.steel, 'solid', { material: 'metal' });
    }
    slab(cx, deckY + 3.9, 0, 5.6, 0.5, 7.4, craneMat, 'solid', { material: 'metal' });
    decor(cx, deckY + 4.22, 0, 5.4, 0.14, 7.2, accentMat);

    // 无钩锁攀爬塔（建在南支腿外侧 z=-24 和北支腿外侧 z=+24，四级台阶+折返平台直登 deckY）
    // 放在龙门吊外侧（西吊往 -X，东吊往 +X），不堵中路视野
    const out = cx < 0 ? -1 : 1;
    for (const lz of [-24, 24]) {
      const tx = cx + out * 7.6;
      // 垂直跑墙井背板（19~21m 高），跑墙/二段跳/攀爬轻松上顶
      slab(tx + out * 2.6, deckY / 2, lz, 0.7, deckY + 1.2, 7.0, M.concreteDark, 'solid', { material: 'concrete' });
      decor(tx + out * 2.2, deckY / 2, lz, 0.1, deckY, 0.18, accentMat);
      // 底层楼梯（0 → 3.4m）
      stairs(tx, lz + (lz < 0 ? -9.5 : 9.5), 0, 3.4, 3.6, 6.2, 0, lz < 0 ? 1 : -1, M.steel);
      // 分级交错跳台（每级升 2.6m，二段跳+翻越/贴背板跑墙稳稳上达）
      const tiers = [];
      for (let y = 3.4; y < deckY - 1.5; y += 2.6) tiers.push(y);
      tiers.push(deckY);
      tiers.forEach((ty, idx) => {
        const zOff = (idx % 2 === 0 ? -1.6 : 1.6) * (lz < 0 ? 1 : -1);
        const wX = idx === tiers.length - 1 ? 6.2 : 3.8;
        const px = idx === tiers.length - 1 ? cx + out * 5.2 : tx;
        slab(px, ty - 0.25, lz + zOff, wX, 0.5, 3.4, M.catwalk, 'solid', { material: 'metal' });
        decor(px, ty + 0.04, lz + zOff, wX * 0.9, 0.06, 0.14, accentMat);
      });
    }
  }

  buildGantryCrane(-CRANE_X, CRANE_W_Y, M.craneW, M.neonC);
  buildGantryCrane(CRANE_X, CRANE_E_Y, M.craneE, M.neonA);

  // ---------------------------------------------------------------- 4 组悬吊集装箱（半空钩锁/跳台）
  const hanging = [
    [-CRANE_X, 10.5, 0, CRANE_W_Y, 1, M.neonC],
    [CRANE_X, 11.2, 0, CRANE_E_Y, 2, M.neonA],
    [-CRANE_X, 9.6, -42, CRANE_W_Y, 0, M.neonC],
    [CRANE_X, 9.8, 42, CRANE_E_Y, 3, M.neonM],
  ];
  for (const [hx, hy, hz, topBeam, cIdx, acc] of hanging) {
    container(hx, hy, hz, true, cIdx, acc);
    // 4 根吊索连到龙门吊横梁（纯视觉）
    const cableLen = Math.max(1, topBeam - (hy + CONT_H));
    for (const dx of [-1.4, 1.4]) {
      for (const dz of [-4.2, 4.2]) {
        decor(hx + dx, hy + CONT_H + cableLen / 2, hz + dz, 0.1, cableLen, 0.1, M.cable);
      }
    }
  }

  // ---------------------------------------------------------------- 南区码头：集装箱迷宫 + 观测起跑台（z ∈ [-84, -14]）
  // 1) 南端出生观测高台（x ∈ [-10, 10], z ∈ [-82, -70]，顶面 y=3.2m，开局直瞰整个雨夜港湾）
  slab(0, 1.6, -76, 20, 3.2, 12, M.concrete, 'solid', { material: 'concrete' });
  decor(0, 3.24, -70.05, 19.6, 0.08, 0.18, M.neonA);
  // 观测台前向宽阶梯（从主大道 -63.8 升至台沿 -70.0）
  stairs(0, -63.8, 0, 3.2, 9.0, 6.2, 0, -1, M.steel);
  // 观测台左右两侧台阶（从 ±16 升至 ±10）
  stairs(-16.0, -76, 0, 3.2, 5.0, 6.0, 1, 0, M.steel);
  stairs(16.0, -76, 0, 3.2, 5.0, 6.0, -1, 0, M.steel);

  // 2) 南区东西集装箱迷宫（规则巷道 + 双层叠放 + Alter 穿越门厚壁）
  // 单层底箱：[x, z, alongZ, colorIdx]
  const southBase = [
    // 西南区（x: -16 ~ -76, z: -18 ~ -62）
    [-16, -20, true, 0], [-16, -34, true, 1], [-16, -50, true, 2],
    [-40, -18, false, 3], [-42, -32, true, 0], [-42, -48, true, 4],
    [-56, -24, true, 1], [-58, -42, false, 2], [-56, -56, true, 3],
    [-72, -30, true, 4], [-72, -48, true, 0],
    // 东南区（x: +16 ~ +76, z: -18 ~ -62，略带非对称错位）
    [16, -22, true, 2], [16, -36, true, 3], [16, -52, true, 1],
    [40, -18, false, 0], [42, -34, true, 4], [42, -50, true, 2],
    [56, -24, true, 3], [58, -40, false, 1], [56, -54, true, 0],
    [72, -28, true, 2], [72, -46, true, 4],
  ];
  for (const [x, z, az, ci] of southBase) {
    container(x, 0, z, az, ci, M.neonA);
  }
  // 二层叠箱（y = 3.2 → 顶面 6.4m）形成立体二层走道与遮蔽
  const southTop = [
    [-16, -34, true, 3], [-42, -32, true, 2], [-56, -24, true, 0], [-58, -42, false, 4],
    [16, -36, true, 0], [42, -34, true, 1], [56, -24, true, 2], [58, -40, false, 3],
  ];
  for (const [x, z, az, ci] of southTop) {
    container(x, CONT_H, z, az, ci, M.neonC);
  }
  // 南区钢楼梯（地面 → 3.2m 一层箱顶，精准贴合箱边）
  stairs(-23.9, -20, 0, CONT_H, 3.2, 6.2, 1, 0, M.steel);
  stairs(23.9, -22, 0, CONT_H, 3.2, 6.2, -1, 0, M.steel);
  stairs(-42, -59.2, 0, CONT_H, 3.2, 6.2, 0, 1, M.steel);
  stairs(42, -61.2, 0, CONT_H, 3.2, 6.2, 0, 1, M.steel);

  // 南区高架钢栈桥（y = 6.4m，跨过主卡车大道连接东西双层集装箱，创造中层交叉火力）
  slab(0, 6.2, -35, 34, 0.45, 3.8, M.catwalk, 'solid', { material: 'metal' });
  decor(0, 6.48, -33.15, 33.6, 0.08, 0.14, M.neonA);
  decor(0, 6.48, -36.85, 33.6, 0.08, 0.14, M.neonA);
  // 桥上半身掩体
  slab(-6, 7.0, -33.3, 3.6, 1.15, 0.4, M.steelDark, 'solid', { material: 'metal' });
  slab(6, 7.0, -36.7, 3.6, 1.15, 0.4, M.steelDark, 'solid', { material: 'metal' });

  // 南主大道低掩体（滑铲对枪用，不堵中轴视距）
  slab(-4.2, 0.65, -24, 1.4, 1.3, 4.2, M.concrete, 'solid', { material: 'concrete' });
  slab(4.2, 0.65, -46, 1.4, 1.3, 4.2, M.concrete, 'solid', { material: 'concrete' });
  slab(0, 0.6, -58, 5.0, 1.2, 1.1, M.hazard, 'solid', { material: 'concrete' });

  // ---------------------------------------------------------------- 北区码头：两层海关装卸库 + 北集装箱堆场（z ∈ [+14, +84]）
  // 1) 两层通透海关装卸库（x ∈ [-20, +20], z ∈ [44, 66]，顶面 y = 7.6m）
  const whY = 7.6;
  // 屋顶整板（y = 7.0..7.6）
  slab(0, whY - 0.3, 55, 40, 0.6, 22, M.concrete, 'solid', { material: 'concrete' });
  decor(0, whY + 0.05, 44.1, 39.8, 0.12, 0.18, M.neonM);
  decor(0, whY + 0.05, 65.9, 39.8, 0.12, 0.18, M.neonM);

  // 底层 4 列粗壮承重混凝土隔墙（厚 2.4m，开出 3 个 10m 宽通透货车泊位，完美适配 Alter 穿越门与霰弹拉扯）
  const whPillarXs = [-18.8, -6.4, 6.4, 18.8];
  for (const px of whPillarXs) {
    // 前后两段墙体，中间留出 6m 横向穿行通道！
    slab(px, 3.5, 48.2, 2.4, 7.0, 7.6, M.concreteDark, 'solid', { material: 'concrete' });
    slab(px, 3.5, 61.8, 2.4, 7.0, 7.6, M.concreteDark, 'solid', { material: 'concrete' });
    decor(px, 6.4, 44.3, 2.3, 0.14, 0.12, M.neonC);
  }
  // 仓库内部散落货箱掩体
  slab(-12.5, 0.8, 55, 3.2, 1.6, 2.4, M.steel, 'solid', { material: 'metal' });
  slab(0, 0.85, 52, 4.0, 1.7, 1.8, M.hazard, 'solid', { material: 'metal' });
  slab(12.5, 0.8, 56, 3.2, 1.6, 2.4, M.steel, 'solid', { material: 'metal' });

  // 仓库屋顶掩体（天窗机房 + 女儿墙缺口）
  slab(-10, whY + 1.1, 55, 6.0, 2.2, 4.5, M.steelDark, 'solid', { material: 'metal' });
  slab(10, whY + 1.1, 55, 6.0, 2.2, 4.5, M.steelDark, 'solid', { material: 'metal' });
  for (const sx of [-1, 1]) {
    slab(sx * 14, whY + 0.6, 44.4, 8.0, 1.2, 0.5, M.concreteDark, 'solid', { material: 'concrete' });
    slab(sx * 14, whY + 0.6, 65.6, 8.0, 1.2, 0.5, M.concreteDark, 'solid', { material: 'concrete' });
  }
  // 仓库南立面巨型品红霓虹招牌（朝向玩家出生方向！）
  {
    const whSignMat = new THREE.MeshBasicMaterial({
      map: makeBillboardTex('CUSTOMS // 09', 'NEON HARBOR TERMINAL', '#ff2e88'),
    });
    const whSign = new THREE.Mesh(new THREE.PlaneGeometry(16, 4.6), whSignMat);
    whSign.position.set(0, whY + 3.0, 44.15);
    whSign.rotation.y = Math.PI;
    root.add(whSign);
    // 招牌支架
    decor(-6.5, whY + 1.6, 44.4, 0.35, 3.2, 0.35, M.steelDark);
    decor(6.5, whY + 1.6, 44.4, 0.35, 3.2, 0.35, M.steelDark);
  }
  // 仓库东西双侧外部大楼梯（地面 → 屋顶 y=7.6，分两段折返，顺畅不陡）
  for (const sx of [-1, 1]) {
    const lx = sx * 22.5;
    slab(lx, 3.55, 61, 4.4, 0.5, 5.0, M.catwalk, 'solid', { material: 'metal' });
    stairs(lx, 49.5, 0, 3.8, 4.0, 9.0, 0, 1, M.steel);
    stairs(lx, 63.5, 3.8, whY, 4.0, 8.5, 0, 1, M.steel);
    // 顶平台接仓库屋顶
    slab(sx * 21.8, whY - 0.25, 74, 5.6, 0.5, 4.0, M.catwalk, 'solid', { material: 'metal' });
    slab(sx * 16.5, whY - 0.25, 70, 5.6, 0.5, 8.0, M.catwalk, 'solid', { material: 'metal' });
  }

  // 2) 北区集装箱堆场（环绕海关库左右与前场）
  const northBase = [
    [-16, 22, true, 1], [-16, 36, true, 3],
    [16, 20, true, 4], [16, 34, true, 0],
    [-42, 18, false, 2], [-42, 34, true, 1], [-44, 52, true, 3],
    [-58, 26, true, 0], [-58, 44, false, 4], [-72, 34, true, 2],
    [42, 18, false, 3], [42, 36, true, 0], [44, 52, true, 1],
    [58, 24, true, 2], [58, 44, false, 3], [72, 34, true, 4],
    // 北端后场掩体箱（z=78）
    [-28, 78, false, 0], [0, 78, false, 1], [28, 78, false, 2],
  ];
  for (const [x, z, az, ci] of northBase) {
    container(x, 0, z, az, ci, M.neonM);
  }
  const northTop = [
    [-42, 34, true, 0], [-58, 44, false, 1], [42, 36, true, 2], [58, 44, false, 0],
  ];
  for (const [x, z, az, ci] of northTop) {
    container(x, CONT_H, z, az, ci, M.neonC);
  }
  // 北区登箱楼梯（精准贴合箱边）
  stairs(-23.9, 22, 0, CONT_H, 3.2, 6.2, 1, 0, M.steel);
  stairs(23.9, 20, 0, CONT_H, 3.2, 6.2, -1, 0, M.steel);
  stairs(-42, 45.2, 0, CONT_H, 3.2, 6.2, 0, -1, M.steel);
  stairs(42, 47.2, 0, CONT_H, 3.2, 6.2, 0, -1, M.steel);

  // 北区中路低掩体
  slab(-4.2, 0.65, 26, 1.4, 1.3, 4.2, M.concrete, 'solid', { material: 'concrete' });
  slab(4.2, 0.65, 34, 1.4, 1.3, 4.2, M.concrete, 'solid', { material: 'concrete' });

  // ---------------------------------------------------------------- 四角地标建筑
  // 1) 西北(-68, +68) & 东南(+68, -68) 港口雷达灯塔（y = 16m 狙击观察台，对角射界 165m+）
  const lightBeams = [];
  function buildLighthouse(tx, tz, accentMat) {
    const H = 16.0;
    const W = 11.0;
    // 主塔身
    slab(tx, H / 2, tz, W, H, W, M.concrete, 'solid', { material: 'concrete' });
    // 四角霓虹竖条
    for (const dx of [-1, 1]) {
      for (const dz of [-1, 1]) {
        decor(tx + dx * (W / 2 + 0.06), H / 2, tz + dz * (W / 2 + 0.06), 0.16, H - 1, 0.16, accentMat);
      }
    }
    // 观察甲板挑檐（14×14m，便于钩锁/翻越）
    slab(tx, H + 0.35, tz, W + 3.0, 0.7, W + 3.0, M.steel, 'solid', { material: 'metal' });
    decor(tx, H + 0.76, tz - (W / 2 + 1.45), W + 3.0, 0.12, 0.16, accentMat);
    decor(tx, H + 0.76, tz + (W / 2 + 1.45), W + 3.0, 0.12, 0.16, accentMat);
    // 平台四角半身狙击掩体
    for (const sx of [-1, 1]) {
      slab(tx + sx * 4.0, H + 1.3, tz + (tz > 0 ? -6.7 : 6.7), 4.0, 1.2, 0.5, M.steelDark, 'solid', { material: 'metal' });
      slab(tx + (tx > 0 ? -6.7 : 6.7), H + 1.3, tz + sx * 4.0, 0.5, 1.2, 4.0, M.steelDark, 'solid', { material: 'metal' });
    }
    // 顶部雷达灯罩与旋转光束（高悬于平台上方，不挡狙击站位）
    slab(tx, H + 4.8, tz, 4.2, 2.2, 4.2, M.steelDark, 'solid', { material: 'metal' });
    decor(tx, H + 4.8, tz, 4.45, 0.7, 4.45, M.neonC);
    // 四根纤细支柱托起灯罩
    for (const dx of [-1.8, 1.8]) {
      for (const dz of [-1.8, 1.8]) {
        decor(tx + dx, H + 2.3, tz + dz, 0.35, 3.4, 0.35, M.steel);
      }
    }
    // 旋转探照光束（双侧对向圆锥）
    const pivot = new THREE.Group();
    pivot.userData.dynamic = true;
    pivot.position.set(tx, H + 4.8, tz);
    const coneGeo = new THREE.ConeGeometry(8.5, 95, 20, 1, true);
    coneGeo.translate(0, -47.5, 0);
    coneGeo.rotateX(Math.PI / 2);
    const cone1 = new THREE.Mesh(coneGeo, M.beamCone);
    cone1.rotation.x = 0.18;
    const cone2 = new THREE.Mesh(coneGeo, M.beamCone);
    cone2.rotation.y = Math.PI;
    cone2.rotation.x = 0.18;
    pivot.add(cone1, cone2);
    root.add(pivot);
    lightBeams.push(pivot);

    // 塔外盘旋阶梯与跳台（0 → 4 → 8 → 12 → 16.7m，全程绕出挑檐外侧不穿模）
    const inX = tx > 0 ? -1 : 1;
    const inZ = tz > 0 ? -1 : 1;
    stairs(tx + inX * 8.6, tz + inZ * 12, 0, 4.0, 3.2, 7.6, 0, -inZ, M.steel);
    slab(tx + inX * 8.6, 3.75, tz + inZ * 2.5, 3.6, 0.5, 4.2, M.catwalk, 'solid', { material: 'metal' });
    stairs(tx + inX * 8.6, tz + inZ * 0.4, 4.0, 8.0, 3.2, 7.6, 0, -inZ, M.steel);
    slab(tx + inX * 8.6, 7.75, tz - inZ * 9.0, 3.8, 0.5, 4.2, M.catwalk, 'solid', { material: 'metal' });
    stairs(tx + inX * 6.7, tz - inZ * 9.0, 8.0, 12.0, 3.2, 13.4, -inX, 0, M.steel);
    slab(tx - inX * 8.6, 11.75, tz - inZ * 9.0, 3.8, 0.5, 4.2, M.catwalk, 'solid', { material: 'metal' });
    stairs(tx - inX * 8.6, tz - inZ * 6.9, 12.0, H + 0.7, 3.2, 8.4, 0, inZ, M.steel);
    // 顶部入台短桥（把外梯接到观察甲板外沿）
    slab(tx - inX * 7.8, H + 0.45, tz + inZ * 3.0, 3.6, 0.5, 3.6, M.catwalk, 'solid', { material: 'metal' });
  }

  buildLighthouse(-68, 68, M.neonM);
  buildLighthouse(68, -68, M.neonA);

  // 2) 东北(+68, +68) & 西南(-68, -68) 储油罐区与高架管廊
  const siloGeo = new THREE.CylinderGeometry(4.0, 4.0, 10.5, 18);
  function buildSiloFarm(fx, fz, accentMat) {
    const offsets = [[-6.5, -6.5], [6.5, -6.5], [-6.5, 6.5], [6.5, 6.5]];
    for (const [ox, oz] of offsets) {
      const sx = fx + ox;
      const sz = fz + oz;
      const cyl = new THREE.Mesh(siloGeo, M.silo);
      cyl.position.set(sx, 5.25, sz);
      cyl.castShadow = true;
      cyl.receiveShadow = true;
      root.add(cyl);
      // 内切 AABB 碰撞盒（走位贴合不穿模）
      physics.addBox(sx, 5.25, sz, 7.2, 10.5, 7.2, 'solid', 'metal');
      decor(sx, 10.65, sz, 5.2, 0.16, 0.16, accentMat);
      decor(sx, 10.65, sz, 0.16, 0.16, 5.2, accentMat);
    }
    // 中央高架十字检修管廊（y = 6.2m）
    slab(fx, 6.0, fz, 18, 0.45, 3.4, M.catwalk, 'solid', { material: 'metal' });
    slab(fx, 6.0, fz, 3.4, 0.45, 18, M.catwalk, 'solid', { material: 'metal' });
    decor(fx, 6.28, fz, 17.6, 0.08, 0.14, accentMat);
    // 登管廊楼梯（朝港湾内侧方向，精准接管廊边缘）
    const inZ = fz > 0 ? -1 : 1;
    stairs(fx, fz + inZ * 18.0, 0, 6.2, 3.4, 9.0, 0, -inZ, M.steel);
  }

  buildSiloFarm(68, 68, M.neonC);
  buildSiloFarm(-68, -68, M.neonA);

  // ---------------------------------------------------------------- 港口路灯高杆（视觉氛围）
  const lampCoords = [
    [-11, -60], [11, -60], [-11, -28], [11, -28],
    [-11, 24], [11, 24], [-46, -12], [46, -12], [-46, 12], [46, 12],
  ];
  for (const [lx, lz] of lampCoords) {
    decor(lx, 5.5, lz, 0.28, 11.0, 0.28, M.steelDark);
    decor(lx, 11.0, lz, 1.8, 0.22, 0.55, lz < 0 ? M.neonA : M.neonC);
  }

  // ---------------------------------------------------------------- 外围过渡港区 & 远景海雾淡化（消除 ±90m 戛然而止的边缘）
  // 1) 向外海自然延伸的视觉栈桥、防波堤与远岸堆场（92m ~ 195m 过渡带，无碰撞）
  for (const sz of [-1, 1]) {
    // 延伸防波堤与外港辅助泊位
    decor(-54, -0.8, sz * 124, 34, 1.4, 68, M.concreteDark);
    decor(54, -0.8, sz * 124, 34, 1.4, 68, M.concreteDark);
    decor(0, -1.0, sz * 116, 22, 1.0, 50, M.concreteDark);
    // 外港低矮集装箱剪影群（随海雾自然隐去）
    for (const [ox, oz, w, h, d] of [
      [-56, sz * 114, 12, 5, 18], [-44, sz * 136, 16, 7, 10],
      [56, sz * 116, 12, 6, 18], [46, sz * 138, 14, 5, 12],
      [-8, sz * 126, 10, 4.5, 14], [10, sz * 130, 12, 6, 10],
    ]) {
      decor(ox, h / 2 - 0.1, oz, w, h, d, M.distantCity);
      decor(ox, h - 0.1, oz, w * 0.9, 0.18, 0.2, sz < 0 ? M.neonGlowA : M.neonGlowM);
    }
    // 外港远景龙门吊剪影（让主港两台龙门吊不是孤零零的）
    for (const gx of [-54, 54]) {
      const gz = sz * 142;
      decor(gx - 4, 11, gz, 1.8, 22, 1.8, M.distantCity);
      decor(gx + 4, 11, gz, 1.8, 22, 1.8, M.distantCity);
      decor(gx, 22, gz, 5.0, 1.6, 56, M.distantCity);
      decor(gx, 22.8, gz, 5.2, 0.2, 56, M.neonGlowC);
    }
  }
  for (const sx of [-1, 1]) {
    // 东西外海防波堤长臂与系泊桩
    decor(sx * 122, -0.9, -46, 62, 1.2, 24, M.concreteDark);
    decor(sx * 122, -0.9, 46, 62, 1.2, 24, M.concreteDark);
    decor(sx * 118, 2.5, -46, 22, 5.5, 12, M.distantCity);
    decor(sx * 118, 3.0, 46, 24, 6.5, 12, M.distantCity);
  }

  // 2) 环绕外港的海雾淡化光幕（柔和模糊水面与夜空的硬交界）
  const mistMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.BackSide,
    uniforms: { uColor: { value: new THREE.Color(COL.fog) } },
    vertexShader: /* glsl */`
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 uColor;
      varying vec2 vUv;
      void main() {
        float band = smoothstep(0.0, 0.25, vUv.y) * smoothstep(1.0, 0.35, vUv.y);
        gl_FragColor = vec4(uColor, band * 0.46);
      }`,
  });
  const mistRing = new THREE.Mesh(new THREE.CylinderGeometry(185, 185, 52, 48, 1, true), mistMat);
  mistRing.position.y = 14;
  root.add(mistRing);

  // 3) 远海航标灯浮筒
  const buoys = [[-115, -2], [-145, 6], [118, 3], [150, -5], [-40, -128], [55, 132]];
  for (const [bx, bz] of buoys) {
    decor(bx, WATER_Y + 1.0, bz, 1.8, 2.0, 1.8, M.steelDark);
    beacons.push(decor(bx, WATER_Y + 2.4, bz, 0.5, 0.5, 0.5, M.neonR));
  }
  // 停泊在南北外海的巨型集装箱母船剪影
  for (const [sx, sz, len, acc] of [[-145, 58, 72, M.neonC], [152, -52, 78, M.neonA], [18, 156, 92, M.neonM]]) {
    decor(sx, WATER_Y + 4.5, sz, len, 9, 18, M.distantCity);
    decor(sx - len * 0.34, WATER_Y + 14, sz, 14, 18, 15, M.distantCity);
    decor(sx, WATER_Y + 9.2, sz, len * 0.85, 0.35, 18.2, acc);
  }
  // 对岸高楼远景天际线
  const rSky = rng(777);
  for (let i = 0; i < 36; i++) {
    const a = (i / 36) * Math.PI * 2;
    const dist = 215 + rSky() * 85;
    const x = Math.cos(a) * dist;
    const z = Math.sin(a) * dist;
    const w = 14 + rSky() * 24;
    const d = 14 + rSky() * 24;
    const h = 36 + rSky() * 98;
    decor(x, WATER_Y + h / 2, z, w, h, d, M.distantCity);
    const stripCol = i % 3 === 0 ? M.neonC : (i % 3 === 1 ? M.neonM : M.neonA);
    decor(x, WATER_Y + h - 1.5, z, w * 1.01, 0.6, d * 1.01, stripCol);
  }

  // ---------------------------------------------------------------- 动态斜落雨丝粒子（GPU 顶点着色器驱动，零 CPU 循环与每帧缓冲区上传）
  const RAIN_N = 900;
  const RAIN_BOX_XZ = 72;
  const RAIN_BOX_Y = 38;
  const rainSeeds = new Float32Array(RAIN_N * 6);
  const rainEnds = new Float32Array(RAIN_N * 2);
  const rRain = rng(2026);
  for (let i = 0; i < RAIN_N; i++) {
    const sx = (rRain() - 0.5) * RAIN_BOX_XZ;
    const sy = rRain() * RAIN_BOX_Y;
    const sz = (rRain() - 0.5) * RAIN_BOX_XZ;
    const o = i * 6;
    rainSeeds[o + 0] = sx; rainSeeds[o + 1] = sy; rainSeeds[o + 2] = sz;
    rainSeeds[o + 3] = sx; rainSeeds[o + 4] = sy; rainSeeds[o + 5] = sz;
    rainEnds[i * 2 + 0] = 0;
    rainEnds[i * 2 + 1] = 1;
  }
  const rainGeo = new THREE.BufferGeometry();
  rainGeo.setAttribute('position', new THREE.BufferAttribute(rainSeeds, 3));
  rainGeo.setAttribute('aEnd', new THREE.BufferAttribute(rainEnds, 1));
  const rainMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uCamPos: { value: new THREE.Vector3(0, 6, 0) },
    },
    vertexShader: /* glsl */`
      uniform float uTime;
      uniform vec3 uCamPos;
      attribute float aEnd;
      void main() {
        float fall = uTime * 28.0;
        float rx = mod(position.x - uCamPos.x + 36.0, 72.0) - 36.0;
        float rz = mod(position.z - uCamPos.z + 36.0, 72.0) - 36.0;
        float ry = mod(position.y - fall - uCamPos.y, 38.0) - 13.3;
        vec3 wp = uCamPos + vec3(rx, ry, rz) + aEnd * vec3(0.14, -1.15, 0.06);
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }`,
    fragmentShader: /* glsl */`
      void main() {
        gl_FragColor = vec4(0.96, 0.86, 0.78, 0.18);
      }`,
  });
  const rainMesh = new THREE.LineSegments(rainGeo, rainMat);
  rainMesh.frustumCulled = false;
  root.add(rainMesh);

  // ---------------------------------------------------------------- 出生点（36 个无碰撞遮挡点位）
  // 所有坐标均避开集装箱/支柱/水体，覆盖地面、货驳、海关库、高台与中层箱顶
  const spawnPoints = [
    // 南区主道与广场
    new THREE.Vector3(0, 0.2, -52),
    new THREE.Vector3(-8, 0.2, -32),
    new THREE.Vector3(8, 0.2, -32),
    new THREE.Vector3(-8, 0.2, -16),
    new THREE.Vector3(8, 0.2, -16),
    new THREE.Vector3(-28, 0.2, -58),
    new THREE.Vector3(28, 0.2, -58),
    new THREE.Vector3(-30, 0.2, -36),
    new THREE.Vector3(30, 0.2, -36),
    new THREE.Vector3(-50, 0.2, -14),
    new THREE.Vector3(50, 0.2, -14),
    new THREE.Vector3(-64, 0.2, -32),
    new THREE.Vector3(64, 0.2, -32),
    new THREE.Vector3(-78, 0.2, -40),
    new THREE.Vector3(78, 0.2, -40),
    // 中央货驳与东西钢桥
    new THREE.Vector3(-12, 0.2, 0),
    new THREE.Vector3(14, 0.2, -2),
    new THREE.Vector3(-56, 0.2, 0),
    new THREE.Vector3(56, 0.2, 0),
    // 北区主道、海关库泊位与堆场
    new THREE.Vector3(0, 0.2, 18),
    new THREE.Vector3(-8, 0.2, 34),
    new THREE.Vector3(8, 0.2, 34),
    new THREE.Vector3(-12, 0.2, 48),
    new THREE.Vector3(0, 0.2, 58),
    new THREE.Vector3(12, 0.2, 48),
    new THREE.Vector3(-30, 0.2, 26),
    new THREE.Vector3(30, 0.2, 26),
    new THREE.Vector3(-32, 0.2, 56),
    new THREE.Vector3(32, 0.2, 56),
    new THREE.Vector3(-50, 0.2, 14),
    new THREE.Vector3(50, 0.2, 14),
    new THREE.Vector3(-66, 0.2, 48),
    new THREE.Vector3(66, 0.2, 48),
    new THREE.Vector3(-78, 0.2, 40),
    new THREE.Vector3(78, 0.2, 40),
    // 中层战术刷点（海关屋顶）
    new THREE.Vector3(0, whY + 0.2, 55),
  ];

  // 玩家出生在南观测高台正中央，面向 +Z 直瞰整个雨夜港湾与双龙门吊
  const playerSpawn = new THREE.Vector3(0, 3.4, -75);
  const playerSpawnYaw = Math.PI;

  // ---------------------------------------------------------------- 每帧更新
  let tAcc = 0;
  function update(dt, camPos) {
    tAcc += dt;
    skyMat.uniforms.uTime.value = tAcc;
    waterMat.uniforms.uTime.value = tAcc;

    // 霓虹轻微呼吸（幅度可控，不干扰瞄准）
    const pulse = 0.88 + Math.sin(tAcc * 1.8) * 0.12;
    M.neonGlowC.opacity = 0.38 * pulse;
    M.neonGlowA.opacity = 0.38 * pulse;
    M.neonGlowM.opacity = 0.38 * pulse;

    // 航空障碍红灯与浮筒频闪
    const blink = Math.sin(tAcc * 3.4) > 0.25 ? 1 : 0.18;
    M.neonR.color.setRGB(blink, 0.12 * blink, 0.18 * blink);

    // 双灯塔探照灯缓慢旋转
    for (let i = 0; i < lightBeams.length; i++) {
      lightBeams[i].rotation.y = tAcc * (i === 0 ? 0.32 : -0.27) + i * 2.1;
    }

    // 阴影视锥 ±105m 已覆盖 180×180m 整个港口，固定在原点零抖动；雨丝由 GPU 着色器按相机包裹
    rainMat.uniforms.uTime.value = tAcc;
    if (camPos) {
      sky.position.copy(camPos);
      rainMat.uniforms.uCamPos.value.copy(camPos);
    }
  }

  return {
    name: 'harbor',
    root,
    floor,
    playerSpawn,
    playerSpawnYaw,
    spawnPoints,
    killY: KILL_Y,
    update,
    materials: { matGround: M.dock, matPanel: M.concrete, matMetal: M.steel, matDark: M.concreteDark },
    textures: { dockTex, wallTex },
    lights: { sun, hemi, ambient },
    applyUnpackedTextures() { /* 纯程序化港口贴图，不覆盖 */ },
    stats: { colliders: physics.boxes.length },
  };
}
