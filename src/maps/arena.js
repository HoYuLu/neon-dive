// SOLARIS ARENA // 晴空八人竞技场（120×120m，明亮现代天空场馆，面向 8 人快节奏联机）
//
// 设计目标：
//   - 色彩明亮通透：晴空湛蓝天光 + 暖白石材面板 + 天蓝玻璃幕墙 + 碧青/珊瑚橙/翠绿/蔚蓝四色清晰报点分区
//   - 8 人联机节奏：120×120m 三线 + 8 字立体回环，32 个防堵出生点（落地即有掩体、2~4 秒接战）
//   - 四层畅爽机动：
//       y =  0.0m  明亮石材地坪 + 中心十字下穿通道 + 四角柱廊穿行区 + 碧水镜面浅池
//       y =  3.4m  中央晴空决斗台（四面 0.42m 宽阶梯，配合新台阶物理丝滑冲刺/滑铲直上）
//       y =  7.4m  十字高空玻璃天桥 + 四角观景亭二层环廊（可贯通跑图、无死角蹲坑点）
//       y = 11.0m  四角露天观景平台（多向楼梯 + 跑墙 + 钩锁皆可上，三面可反架）
//       y = 17.5m  四道纯白体育场高空钢拱（探路者 90° 甩钩绝佳支点）+ 浮空云岛远景
//   - 零外部 GLB 依赖，纯程序化 Three.js + CanvasTexture，单机与 8 人联机通用。

import * as THREE from 'three';

// ---------------------------------------------------------------- 尺寸常量
const HALF = 60;            // 场地半径（120×120m，8 人联机黄金尺度）
const CORE_HALF = 13;       // 中央平台半宽（26×26m）
const CORE_TOP = 3.4;       // 中央决斗台标高
const DECK_Y = 7.4;         // 二层十字天桥与四角亭标高
const DECK_T = 0.6;         // 二层板厚
const PAV_AT = 36;          // 四角观景亭中心坐标
const PAV_HALF = 9.5;       // 观景亭半宽
const TOP_DECK_Y = 11.0;    // 四角三层观景台标高
const KILL_Y = -50;         // 四周空气墙兜底，仅防极端穿模

// ---------------------------------------------------------------- 明快调色
const COL = {
  skyTop: 0x2482e0,
  skyMid: 0x8ad0fa,
  skyHorizon: 0xfff1d6,
  fog: 0xd8ecfa,
  white: 0xf3f0e8,
  stone: 0xdbe2ea,
  metal: 0xb8c5d4,
  slate: 0x5c6b7a,
  // 四色清晰报点分区
  northAqua: 0x00c8e8,      // 北：碧水青
  southCoral: 0xff6e3a,     // 南：珊瑚橙
  westMint: 0x20c978,       // 西：翠绿
  eastAzure: 0x2d8cff,      // 东：蔚蓝
  gold: 0xffb838,
  green: 0x5bc268,
  water: 0x5cd8ee,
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

// ---------------------------------------------------------------- 明亮程序化贴图
/** 晴空广场浅石材铺装贴图（明快干净，敌我剪影高对比） */
function makeBrightFloorTex() {
  return canvasTex(512, 512, (ctx, w, h) => {
    const r = rng(510);
    ctx.fillStyle = '#dce3eb';
    ctx.fillRect(0, 0, w, h);
    // 浅灰石砖分格
    ctx.strokeStyle = 'rgba(150,168,186,0.62)';
    ctx.lineWidth = 2;
    for (let i = 0; i <= w; i += 128) {
      ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, h); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(w, i); ctx.stroke();
    }
    // 细格点缀
    ctx.strokeStyle = 'rgba(175,190,206,0.35)';
    ctx.lineWidth = 1;
    for (let i = 64; i < w; i += 128) {
      ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, h); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(w, i); ctx.stroke();
    }
    // 轻微石材微粒
    for (let i = 0; i < 3200; i++) {
      const v = 185 + Math.floor(r() * 48);
      ctx.fillStyle = `rgba(${v},${v + 4},${v + 10},0.08)`;
      ctx.fillRect(r() * w, r() * h, 2, 2);
    }
  }, { repeat: [14, 14] });
}

/** 暖白现代建筑面板贴图 */
function makeWhitePanelTex() {
  return canvasTex(512, 512, (ctx, w, h) => {
    ctx.fillStyle = '#f2f0ea';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#cbd4de';
    ctx.lineWidth = 2;
    for (let y = 0; y <= h; y += 64) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
    }
    for (let x = 0; x <= w; x += 128) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
    }
    ctx.fillStyle = 'rgba(255,255,255,0.4)';
    for (let y = 2; y < h; y += 64) ctx.fillRect(0, y, w, 2);
  }, { repeat: [2, 2] });
}

/** 晴空反光玻璃幕墙贴图 */
function makeSkyGlassTex() {
  return canvasTex(256, 512, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#daf3ff');
    g.addColorStop(0.5, '#9ed9f7');
    g.addColorStop(1, '#79c2ec');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(255,255,255,0.72)';
    ctx.lineWidth = 3;
    for (let x = 0; x <= w; x += 42) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(255,255,255,0.34)';
    for (let y = 0; y <= h; y += 64) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
    }
  });
}

/** 明亮白底高对比报点标识牌 */
function makeCalloutTex(title, sub, accentHex) {
  return canvasTex(512, 144, (ctx, w, h) => {
    ctx.fillStyle = '#f8fbff';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = accentHex;
    ctx.fillRect(0, 0, 18, h);
    ctx.fillRect(0, h - 8, w, 8);
    ctx.fillStyle = '#142436';
    ctx.font = 'bold 54px "Bahnschrift", "Consolas", sans-serif';
    ctx.textBaseline = 'middle';
    ctx.fillText(title, 42, 58);
    ctx.fillStyle = '#4e6780';
    ctx.font = '22px "Consolas", monospace';
    ctx.fillText(sub, 44, 108);
  });
}

/** 明媚晴空 IBL */
function buildSolarisEnv(renderer) {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0.0, '#3a98ec');
  g.addColorStop(0.45, '#9cd8f8');
  g.addColorStop(0.70, '#eef5fa');
  g.addColorStop(1.0, '#f8e6cb');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 512, 256);

  const sg = ctx.createRadialGradient(148, 86, 0, 148, 86, 90);
  sg.addColorStop(0, 'rgba(255,253,245,1)');
  sg.addColorStop(0.4, 'rgba(255,244,216,0.75)');
  sg.addColorStop(1, 'rgba(255,240,200,0)');
  ctx.fillStyle = sg;
  ctx.fillRect(0, 0, 512, 256);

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
export function buildArena(scene, physics, renderer) {
  const root = new THREE.Group();
  root.name = 'world';
  scene.add(root);

  physics.legacy = true;
  physics.wrap = null;
  physics.stepUp = 0.55;

  scene.background = new THREE.Color(COL.fog);
  scene.fog = new THREE.FogExp2(COL.fog, 0.0022);
  if (renderer) {
    scene.environment = buildSolarisEnv(renderer);
    scene.environmentIntensity = 0.56;
  }

  const floorTex = makeBrightFloorTex();
  const panelTex = makeWhitePanelTex();
  const glassTex = makeSkyGlassTex();

  const M = {
    // 校准反照率在 Bloom 阈值以下：保持明快阳光质感，同时避免白墙过曝发雾
    ground: new THREE.MeshStandardMaterial({
      color: 0xc5d0dc, map: floorTex, roughness: 0.78, metalness: 0.06,
    }),
    panel: new THREE.MeshStandardMaterial({
      color: 0xd8d2c7, map: panelTex, roughness: 0.68, metalness: 0.08,
    }),
    panelCool: new THREE.MeshStandardMaterial({
      color: 0xc4d0dc, map: panelTex, roughness: 0.64, metalness: 0.14,
    }),
    deck: new THREE.MeshStandardMaterial({
      color: 0xb6c3d0, roughness: 0.68, metalness: 0.16,
    }),
    metal: new THREE.MeshStandardMaterial({
      color: 0xaab7c4, roughness: 0.36, metalness: 0.76, envMapIntensity: 0.9,
    }),
    slate: new THREE.MeshStandardMaterial({
      color: 0x526170, roughness: 0.58, metalness: 0.42,
    }),
    glass: new THREE.MeshStandardMaterial({
      color: 0xaadcf7, map: glassTex, roughness: 0.14, metalness: 0.82,
      transparent: true, opacity: 0.78, envMapIntensity: 1.1,
    }),
    water: new THREE.MeshStandardMaterial({
      color: 0x4ccce6, roughness: 0.08, metalness: 0.88, envMapIntensity: 1.3,
    }),
    green: new THREE.MeshStandardMaterial({
      color: COL.green, roughness: 0.86, metalness: 0,
    }),
    // 四大明快报点分区色带（高饱和度、克制自发光，不发糊）
    aqua: new THREE.MeshStandardMaterial({
      color: COL.northAqua, emissive: new THREE.Color(COL.northAqua), emissiveIntensity: 0.35, roughness: 0.35,
    }),
    coral: new THREE.MeshStandardMaterial({
      color: COL.southCoral, emissive: new THREE.Color(COL.southCoral), emissiveIntensity: 0.35, roughness: 0.35,
    }),
    mint: new THREE.MeshStandardMaterial({
      color: COL.westMint, emissive: new THREE.Color(COL.westMint), emissiveIntensity: 0.35, roughness: 0.35,
    }),
    azure: new THREE.MeshStandardMaterial({
      color: COL.eastAzure, emissive: new THREE.Color(COL.eastAzure), emissiveIntensity: 0.35, roughness: 0.35,
    }),
    gold: new THREE.MeshStandardMaterial({
      color: COL.gold, emissive: new THREE.Color(COL.gold), emissiveIntensity: 0.35, roughness: 0.35,
    }),
    cloudIsland: new THREE.MeshStandardMaterial({
      color: 0xcbd8e6, roughness: 0.85, metalness: 0.05,
    }),
  };

  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  const foliageGeo = new THREE.SphereGeometry(1, 10, 8);
  const cylGeo = new THREE.CylinderGeometry(1, 1, 1, 12);

  /** 实体块：视觉与 AABB 1:1 严格一致 */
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

  /** 纯视觉装饰块 */
  function decor(x, y, z, sx, sy, sz, mat, cast = false, recv = false) {
    const mesh = new THREE.Mesh(unitBox, mat);
    mesh.position.set(x, y, z);
    mesh.scale.set(sx, sy, sz);
    mesh.castShadow = cast;
    mesh.receiveShadow = recv;
    root.add(mesh);
    return mesh;
  }

  /** 顺滑现代大台阶：每级 ≤ 0.44m，配新版 player.js 走/跑/滑铲零掉速 */
  function stairs(startX, startZ, baseY, topY, width, runTotal, dirX, dirZ, mat = M.deck, trimMat = M.aqua) {
    const rise = topY - baseY;
    const steps = Math.max(2, Math.ceil(rise / 0.44));
    const stepH = rise / steps;
    const stepRun = runTotal / steps;
    const alongX = Math.abs(dirX) > 0.5;
    for (let i = 0; i < steps; i++) {
      const h = stepH * (i + 1);
      const dist = (i + 0.5) * stepRun;
      const cx = startX + dirX * dist;
      const cz = startZ + dirZ * dist;
      const sx = alongX ? stepRun : width;
      const sz = alongX ? width : stepRun;
      slab(cx, baseY + h / 2, cz, sx, h, sz, mat, 'stair', { material: 'panel' });
    }
    const ex = startX + dirX * (runTotal - 0.1);
    const ez = startZ + dirZ * (runTotal - 0.1);
    decor(ex, topY + 0.03, ez, alongX ? 0.16 : width, 0.05, alongX ? width : 0.16, trimMat);
  }

  /** 阳光绿化树池（白石边框 + 翠绿灌木） */
  function planter(x, baseY, z, sx = 3.0, sz = 1.8, r = 0.8) {
    slab(x, baseY + 0.3, z, sx, 0.6, sz, M.panel, 'solid', { material: 'panel' });
    const g1 = new THREE.Mesh(foliageGeo, M.green);
    g1.position.set(x, baseY + 0.6 + r * 0.72, z);
    g1.scale.setScalar(r);
    g1.castShadow = true;
    root.add(g1);
    if (sx > 2.4 || sz > 2.4) {
      const g2 = new THREE.Mesh(foliageGeo, M.green);
      g2.position.set(x + (sx > sz ? 0.75 : 0.2), baseY + 0.6 + r * 0.58, z + (sz >= sx ? 0.75 : 0.2));
      g2.scale.setScalar(r * 0.72);
      g2.castShadow = true;
      root.add(g2);
    }
  }

  /** 白底高对比报点标识牌 */
  function calloutSign(title, sub, accentHex, x, y, z, ry, w = 8.4, h = 2.4) {
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ map: makeCalloutTex(title, sub, accentHex) }),
    );
    m.position.set(x, y, z);
    m.rotation.y = ry;
    root.add(m);
    const back = new THREE.Mesh(unitBox, M.metal);
    back.scale.set(w + 0.24, h + 0.24, 0.16);
    back.position.set(x, y, z);
    back.rotation.y = ry;
    back.translateZ(-0.1);
    root.add(back);
  }

  // ---------------------------------------------------------------- 明媚晴空与光照
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uTop: { value: new THREE.Color(COL.skyTop) },
      uMid: { value: new THREE.Color(COL.skyMid) },
      uHorizon: { value: new THREE.Color(COL.skyHorizon) },
      uSunDir: { value: new THREE.Vector3(0.48, 0.64, -0.60).normalize() },
    },
    vertexShader: /* glsl */`
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 uTop; uniform vec3 uMid; uniform vec3 uHorizon; uniform vec3 uSunDir;
      varying vec3 vDir;
      void main() {
        float h = clamp(vDir.y * 0.5 + 0.5, 0.0, 1.0);
        vec3 col = mix(uHorizon, uMid, smoothstep(0.45, 0.64, h));
        col = mix(col, uTop, smoothstep(0.62, 0.96, h));
        float sun = pow(max(dot(normalize(vDir), uSunDir), 0.0), 180.0);
        float halo = pow(max(dot(normalize(vDir), uSunDir), 0.0), 7.0) * 0.32;
        col += vec3(1.0, 0.97, 0.88) * (sun * 2.0 + halo);
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(460, 32, 20), skyMat);
  sky.name = 'sky';
  scene.add(sky);

  const sunDir = new THREE.Vector3(0.48, 0.72, -0.50).normalize();
  const sun = new THREE.DirectionalLight(0xfff4e0, 2.05);
  sun.position.copy(sunDir).multiplyScalar(135);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -78;
  sun.shadow.camera.right = 78;
  sun.shadow.camera.top = 78;
  sun.shadow.camera.bottom = -78;
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 280;
  sun.shadow.bias = -0.0008;
  sun.shadow.normalBias = 0.03;
  scene.add(sun);
  scene.add(sun.target);

  const hemi = new THREE.HemisphereLight(0xcfe8ff, 0x8998a8, 0.88);
  scene.add(hemi);
  const ambient = new THREE.AmbientLight(0xdce8f4, 0.28);
  scene.add(ambient);
  const bounceFill = new THREE.DirectionalLight(0xbcdbff, 0.62);
  bounceFill.position.set(-55, 42, 60);
  scene.add(bounceFill);

  // ---------------------------------------------------------------- 主地坪 + 镜面水景 + 四色分区跑道
  const floor = slab(0, -1, 0, HALF * 2 + 4, 2, HALF * 2 + 4, M.ground, 'floor',
    { material: 'concrete', cast: false });

  // 四方位彩色导视主线（8 人联机一目了然识别自己在哪个区）
  decor(0, 0.02, 34, 6.4, 0.02, 46, M.panelCool, false, true);
  decor(0, 0.02, -34, 6.4, 0.02, 46, M.panelCool, false, true);
  decor(-34, 0.02, 0, 46, 0.02, 6.4, M.panelCool, false, true);
  decor(34, 0.02, 0, 46, 0.02, 6.4, M.panelCool, false, true);
  for (const s of [-1, 1]) {
    decor(s * 3.3, 0.035, 34, 0.24, 0.02, 44, M.aqua);
    decor(s * 3.3, 0.035, -34, 0.24, 0.02, 44, M.coral);
    decor(-34, 0.035, s * 3.3, 44, 0.02, 0.24, M.mint);
    decor(34, 0.035, s * 3.3, 44, 0.02, 0.24, M.azure);
  }
  // 碧水装饰镜面浅池（北/南大道两侧，明亮清爽，不阻挡走位）
  for (const sx of [-1, 1]) {
    decor(sx * 16.5, 0.03, 30, 5.2, 0.03, 14, M.water);
    decor(sx * 16.5, 0.03, -30, 5.2, 0.03, 14, M.water);
  }

  // ---------------------------------------------------------------- 边界通透玻璃护栏 + 跑墙屏风 + 空气墙
  // 告别压抑的密闭黑箱高墙！外围采用 1.25m 玻璃观景栏板 + 间隔 10m 高白/玻璃跑墙翼墙，
  // 视野直通晴空与远方浮空岛，外围加隐形空气墙防止掉出地图。
  for (const s of [-1, 1]) {
    // 低矮通透玻璃栏板
    slab(0, 0.65, s * (HALF - 0.5), HALF * 2, 1.3, 0.5, M.glass, 'solid', { material: 'panel', cast: false });
    slab(s * (HALF - 0.5), 0.65, 0, 0.5, 1.3, HALF * 2, M.glass, 'solid', { material: 'panel', cast: false });
    decor(0, 1.34, s * (HALF - 0.5), HALF * 2, 0.1, 0.55, s > 0 ? M.aqua : M.coral);
    decor(s * (HALF - 0.5), 1.34, 0, 0.55, 0.1, HALF * 2, s < 0 ? M.mint : M.azure);

    // 隐形边界空气墙（高 32m，彻底防飞出场地，不挡晴空风景）
    physics.addBox(0, 16, s * (HALF + 0.4), HALF * 2 + 4, 32, 1.2, 'solid', 'panel');
    physics.addBox(s * (HALF + 0.4), 16, 0, 1.2, 32, HALF * 2 + 4, 'solid', 'panel');
  }

  // 四边各 3 段 10.5m 高明快白板+天蓝玻璃跑墙翼墙（形成高速 360° 外环跑墙通道！）
  for (const off of [-34, 0, 34]) {
    // 北/南跑墙屏风
    for (const sz of [-1, 1]) {
      const wz = sz * (HALF - 2.0);
      slab(off, 5.25, wz, 15.0, 10.5, 0.8, M.panel, 'solid', { material: 'panel' });
      decor(off, 6.2, wz - sz * 0.44, 14.0, 4.4, 0.12, M.glass);
      decor(off, 10.56, wz - sz * 0.44, 15.0, 0.14, 0.16, sz > 0 ? M.aqua : M.coral);
    }
    // 西/东跑墙屏风
    for (const sx of [-1, 1]) {
      const wx = sx * (HALF - 2.0);
      slab(wx, 5.25, off, 0.8, 10.5, 15.0, M.panel, 'solid', { material: 'panel' });
      decor(wx - sx * 0.44, 6.2, off, 0.12, 4.4, 14.0, M.glass);
      decor(wx - sx * 0.44, 10.56, off, 0.16, 0.14, 15.0, sx < 0 ? M.mint : M.azure);
    }
  }
  // 四面分区报点大牌（装在中段跑墙翼墙上部）
  calloutSign('AQUA COURT', 'NORTH SECTOR · 01', '#00c8e8', 0, 8.2, HALF - 2.55, Math.PI);
  calloutSign('SOLAR PLAZA', 'SOUTH SECTOR · 02', '#ff6e3a', 0, 8.2, -HALF + 2.55, 0);
  calloutSign('VERDANT WALK', 'WEST SECTOR · 03', '#20c978', -HALF + 2.55, 8.2, 0, Math.PI / 2);
  calloutSign('AZURE DECK', 'EAST SECTOR · 04', '#2d8cff', HALF - 2.55, 8.2, 0, -Math.PI / 2);

  // ---------------------------------------------------------------- 中央晴空决斗台（y = 3.4m）+ 十字下穿通道
  // 顶板厚 0.6m（y = 2.8..3.4），下方 8.4m 宽十字通道完全通透（明亮无压抑感）
  slab(0, CORE_TOP - 0.3, 0, CORE_HALF * 2, 0.6, CORE_HALF * 2, M.panel, 'solid', { material: 'panel' });
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      slab(sx * 8.6, (CORE_TOP - 0.6) / 2, sz * 8.6, 8.4, CORE_TOP - 0.6, 8.4, M.panelCool, 'solid', { material: 'panel' });
      decor(sx * 4.35, 2.7, sz * 8.6, 0.1, 0.12, 8.2, M.gold);
      decor(sx * 8.6, 2.7, sz * 4.35, 8.2, 0.12, 0.1, M.gold);
    }
  }
  // 中央决斗台环形阳光徽记
  const coreRing = new THREE.Mesh(
    new THREE.RingGeometry(4.9, 5.25, 56),
    new THREE.MeshBasicMaterial({ color: COL.northAqua, transparent: true, opacity: 0.85, side: THREE.DoubleSide }),
  );
  coreRing.rotation.x = -Math.PI / 2;
  coreRing.position.set(0, CORE_TOP + 0.025, 0);
  root.add(coreRing);
  const coreRingIn = new THREE.Mesh(
    new THREE.RingGeometry(2.1, 2.28, 40),
    new THREE.MeshBasicMaterial({ color: COL.southCoral, transparent: true, opacity: 0.85, side: THREE.DoubleSide }),
  );
  coreRingIn.rotation.x = -Math.PI / 2;
  coreRingIn.position.set(0, CORE_TOP + 0.025, 0);
  root.add(coreRingIn);

  // 四面宽大顺滑上台楼梯（错开十字隧道口，设在 x = ±8.4 和 z = ±8.4，每级 0.425m 丝滑冲刺直上！）
  for (const sx of [-1, 1]) {
    stairs(sx * 8.4, 19.8, 0, CORE_TOP, 5.4, 6.8, 0, -1, M.deck, M.aqua);
    stairs(sx * 8.4, -19.8, 0, CORE_TOP, 5.4, 6.8, 0, 1, M.deck, M.coral);
  }
  // 中央台上低矮白板+玻璃战术掩体（四向均衡遮蔽）
  for (const [cx, cz, sx, sz, acc] of [
    [-7.2, 0, 0.65, 4.4, M.mint], [7.2, 0, 0.65, 4.4, M.azure],
    [0, -7.2, 4.4, 0.65, M.coral], [0, 7.2, 4.4, 0.65, M.aqua],
  ]) {
    slab(cx, CORE_TOP + 0.58, cz, sx, 1.16, sz, M.panel, 'solid', { material: 'panel' });
    decor(cx, CORE_TOP + 1.2, cz, sx, 0.08, sz, acc);
  }

  // ---------------------------------------------------------------- 二层十字高空玻璃天桥（y = 7.4m）
  const deckMid = DECK_Y - DECK_T / 2;
  // 南北桥（连接南北高台，宽 4.2m）+ 东西桥（连接东西翼廊，宽 4.2m）+ 中心 9×9m 晴空交汇中枢
  slab(0, deckMid, 0, 4.2, DECK_T, PAV_AT * 2, M.panel, 'solid', { material: 'panel' });
  slab(0, deckMid, 0, PAV_AT * 2, DECK_T, 4.2, M.panel, 'solid', { material: 'panel' });
  slab(0, deckMid, 0, 9.2, DECK_T, 9.2, M.panelCool, 'solid', { material: 'panel' });
  // 天桥两侧彩色导视边条与低矮分段玻璃护栏（提供架枪掩体同时保持 360° 通透）
  for (const s of [-1, 1]) {
    decor(s * 2.12, DECK_Y + 0.04, 0, 0.12, 0.08, PAV_AT * 2, M.aqua);
    decor(0, DECK_Y + 0.04, s * 2.12, PAV_AT * 2, 0.08, 0.12, M.coral);
    for (const off of [-20, 20]) {
      slab(s * 2.0, DECK_Y + 0.52, off, 0.16, 1.04, 7.0, M.glass, 'solid', { cast: false });
      slab(off, DECK_Y + 0.52, s * 2.0, 7.0, 1.04, 0.16, M.glass, 'solid', { cast: false });
    }
  }
  // 十字天桥尽头落地大阶梯（地面 → y=7.4m，8 人多向快速转点）
  stairs(0, 48.0, 0, DECK_Y, 4.2, 12.0, 0, -1, M.deck, M.aqua);
  stairs(0, -48.0, 0, DECK_Y, 4.2, 12.0, 0, 1, M.deck, M.coral);
  stairs(-48.0, 0, 0, DECK_Y, 4.2, 12.0, 1, 0, M.deck, M.mint);
  stairs(48.0, 0, 0, DECK_Y, 4.2, 12.0, -1, 0, M.deck, M.azure);

  // ---------------------------------------------------------------- 四角阳光观景亭（x = ±36, z = ±36）
  // 底层开放柱廊（通透明亮，无阴暗小黑屋）+ 二层环廊连通（y=7.4m）+ 三层观景台（y=11.0m）
  const pavSpecs = [
    [-PAV_AT, PAV_AT, M.mint, M.aqua],     // 西北：翠绿×碧青
    [PAV_AT, PAV_AT, M.azure, M.aqua],     // 东北：蔚蓝×碧青
    [-PAV_AT, -PAV_AT, M.mint, M.coral],   // 西南：翠绿×珊瑚
    [PAV_AT, -PAV_AT, M.azure, M.coral],   // 东南：蔚蓝×珊瑚
  ];
  for (const [px, pz, matA, matB] of pavSpecs) {
    const sx = Math.sign(px);
    const sz = Math.sign(pz);
    // 二层大露台（19×19m，y=7.4m）
    slab(px, deckMid, pz, PAV_HALF * 2, DECK_T, PAV_HALF * 2, M.panel, 'solid', { material: 'panel' });
    decor(px, DECK_Y + 0.04, pz - sz * (PAV_HALF - 0.1), PAV_HALF * 2, 0.08, 0.2, matB);
    decor(px - sx * (PAV_HALF - 0.1), DECK_Y + 0.04, pz, 0.2, 0.08, PAV_HALF * 2, matA);

    // 底层 4 根 2.4m 厚纯白建筑承重墩（宽敞采光柱廊 + Alter 穿越门穿墙极佳）
    for (const dx of [-6.8, 6.8]) {
      for (const dz of [-6.8, 6.8]) {
        slab(px + dx, (DECK_Y - DECK_T) / 2, pz + dz, 2.4, DECK_Y - DECK_T, 2.4, M.panelCool, 'solid', { material: 'panel' });
      }
    }
    // 连接四角亭到十字天桥端点的二层连廊（形成完整外方环廊！）
    // 连向 (0, sz*36) 的水平段（长 24.5m）和连向 (sx*36, 0) 的纵段（长 24.5m）
    const linkMidX = sx * ((PAV_AT - PAV_HALF + 2.1) / 2);
    const linkLenX = (PAV_AT - PAV_HALF) - 2.1;
    slab(linkMidX, deckMid, pz, linkLenX, DECK_T, 4.2, M.panelCool, 'solid', { material: 'panel' });
    decor(linkMidX, DECK_Y + 0.04, pz - sz * 2.05, linkLenX, 0.08, 0.14, matB);

    const linkMidZ = sz * ((PAV_AT - PAV_HALF + 2.1) / 2);
    const linkLenZ = (PAV_AT - PAV_HALF) - 2.1;
    slab(px, deckMid, linkMidZ, 4.2, DECK_T, linkLenZ, M.panelCool, 'solid', { material: 'panel' });
    decor(px - sx * 2.05, DECK_Y + 0.04, linkMidZ, 0.14, 0.08, linkLenZ, matA);

    // 三层露天观景高台（10×10m，位于亭子外角，顶面 y=11.0m）
    const ox = px + sx * 3.8;
    const oz = pz + sz * 3.8;
    slab(ox, DECK_Y + (TOP_DECK_Y - DECK_Y) / 2, oz, 10.0, TOP_DECK_Y - DECK_Y, 10.0, M.panel, 'solid', { material: 'panel' });
    decor(ox, TOP_DECK_Y + 0.04, oz - sz * 4.9, 10.0, 0.1, 0.18, matA);
    decor(ox - sx * 4.9, TOP_DECK_Y + 0.04, oz, 0.18, 0.1, 10.0, matB);
    // 三层观景台半身玻璃掩体（无死守碉堡，三向可反架）
    slab(ox, TOP_DECK_Y + 0.56, oz - sz * 4.75, 5.4, 1.12, 0.2, M.glass, 'solid', { cast: false });
    slab(ox - sx * 4.75, TOP_DECK_Y + 0.56, oz, 0.2, 1.12, 5.4, M.glass, 'solid', { cast: false });

    // 顺滑楼梯：二层露台（7.4m）→ 三层观景台（11.0m）
    stairs(px - sx * 4.2, oz, DECK_Y, TOP_DECK_Y, 3.6, 5.6, sx, 0, M.deck, matA);
    // 顺滑楼梯：地面（0m）→ 二层露台（7.4m，沿亭子内侧升起）
    stairs(px - sx * (PAV_HALF + 10.8), pz - sz * 5.0, 0, DECK_Y, 3.8, 10.8, sx, 0, M.deck, matB);
  }

  // ---------------------------------------------------------------- 高空纯白体育场拱架（y = 17.5m，探路者钩锁天堂）
  const ARCH_Y = 17.5;
  for (const s of [-1, 1]) {
    // 两条南北高空白色钢梁 + 两条东西高空白色钢梁（间距 44m，探路者 90° 大摆荡完美锚点）
    slab(s * 22, ARCH_Y, 0, 1.4, 1.1, 78, M.panel, 'solid', { material: 'metal' });
    decor(s * 22, ARCH_Y - 0.58, 0, 0.3, 0.1, 78, s < 0 ? M.mint : M.azure);
    slab(0, ARCH_Y, s * 22, 78, 1.1, 1.4, M.panel, 'solid', { material: 'metal' });
    decor(0, ARCH_Y - 0.58, s * 22, 78, 0.1, 0.3, s > 0 ? M.aqua : M.coral);
    // 立柱扎实落到四角亭二层露台/地面（绝不悬空）
    for (const s2 of [-1, 1]) {
      const col1 = new THREE.Mesh(cylGeo, M.metal);
      col1.scale.set(0.55, ARCH_Y, 0.55);
      col1.position.set(s * 38.5, ARCH_Y / 2, s2 * 22);
      root.add(col1);
      const col2 = new THREE.Mesh(cylGeo, M.metal);
      col2.scale.set(0.55, ARCH_Y, 0.55);
      col2.position.set(s2 * 22, ARCH_Y / 2, s * 38.5);
      root.add(col2);
    }
  }
  // 空中旋转晴空太阳装饰环（纯视觉轻盈地标）
  const solarHalo = new THREE.Group();
  solarHalo.userData.dynamic = true;
  solarHalo.position.set(0, 19.2, 0);
  const h1 = new THREE.Mesh(
    new THREE.TorusGeometry(10.5, 0.22, 8, 56),
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.25, metalness: 0.65 }),
  );
  h1.rotation.x = Math.PI / 2;
  const h2 = new THREE.Mesh(
    new THREE.TorusGeometry(8.2, 0.12, 8, 48),
    new THREE.MeshBasicMaterial({ color: COL.gold }),
  );
  h2.rotation.x = Math.PI / 2 + 0.14;
  solarHalo.add(h1, h2);
  root.add(solarHalo);

  // ---------------------------------------------------------------- 地面明快掩体与绿化树池（8 人转点零真空）
  for (const [px, pz] of [
    [-16, -16], [16, -16], [-16, 16], [16, 16],
    [-24, 0], [24, 0], [0, -24], [0, 24],
    [-50, -24], [50, -24], [-50, 24], [50, 24],
    [-24, -50], [24, -50], [-24, 50], [24, 50],
  ]) {
    planter(px, 0, pz, 3.0, 1.8, 0.78);
  }
  // 错落低墙白石+玻璃掩体（防跨图直穿秒杀，鼓励高机动切角）
  for (const [cx, cz, sx, sz, acc] of [
    [-10, -42, 4.4, 1.0, M.coral], [10, -42, 4.4, 1.0, M.coral],
    [-10, 42, 4.4, 1.0, M.aqua], [10, 42, 4.4, 1.0, M.aqua],
    [-42, -10, 1.0, 4.4, M.mint], [-42, 10, 1.0, 4.4, M.mint],
    [42, -10, 1.0, 4.4, M.azure], [42, 10, 1.0, 4.4, M.azure],
  ]) {
    slab(cx, 0.75, cz, sx, 1.5, sz, M.panel, 'solid', { material: 'panel' });
    decor(cx, 1.54, cz, sx * 0.96, 0.08, sz * 0.96, acc);
  }

  // ---------------------------------------------------------------- 远景阳光浮空岛与都市云塔（开阔明快，告别闭塞）
  const rSky = rng(712);
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    const dist = 140 + rSky() * 110;
    const x = Math.cos(a) * dist;
    const z = Math.sin(a) * dist;
    const w = 18 + rSky() * 26;
    const d = 18 + rSky() * 26;
    const h = 16 + rSky() * 68;
    const baseY = -28 + rSky() * 24;
    decor(x, baseY + h / 2, z, w, h, d, M.cloudIsland);
    decor(x, baseY + h + 0.3, z, w * 1.02, 0.45, d * 1.02, i % 2 ? M.aqua : M.coral);
  }

  // ---------------------------------------------------------------- 32 个 8 人联机防堵出生点
  const spawnPoints = [
    // 四方位外圈 16 个（紧邻掩体或柱廊，防出生即被架死）
    new THREE.Vector3(0, 0.2, -52),
    new THREE.Vector3(0, 0.2, 52),
    new THREE.Vector3(-52, 0.2, 0),
    new THREE.Vector3(52, 0.2, 0),
    new THREE.Vector3(-18, 0.2, -52),
    new THREE.Vector3(18, 0.2, -52),
    new THREE.Vector3(-18, 0.2, 52),
    new THREE.Vector3(18, 0.2, 52),
    new THREE.Vector3(-52, 0.2, -18),
    new THREE.Vector3(-52, 0.2, 18),
    new THREE.Vector3(52, 0.2, -18),
    new THREE.Vector3(52, 0.2, 18),
    new THREE.Vector3(-36, 0.2, -36),
    new THREE.Vector3(36, 0.2, -36),
    new THREE.Vector3(-36, 0.2, 36),
    new THREE.Vector3(36, 0.2, 36),
    // 中圈与中心通道 8 个
    new THREE.Vector3(0, 0.2, 0),
    new THREE.Vector3(0, CORE_TOP + 0.2, 0),
    new THREE.Vector3(-22, 0.2, -22),
    new THREE.Vector3(22, 0.2, -22),
    new THREE.Vector3(-22, 0.2, 22),
    new THREE.Vector3(22, 0.2, 22),
    new THREE.Vector3(-14, 0.2, 0),
    new THREE.Vector3(14, 0.2, 0),
    // 二层天桥与四角观景亭 8 个
    new THREE.Vector3(0, DECK_Y + 0.2, -28),
    new THREE.Vector3(0, DECK_Y + 0.2, 28),
    new THREE.Vector3(-28, DECK_Y + 0.2, 0),
    new THREE.Vector3(28, DECK_Y + 0.2, 0),
    new THREE.Vector3(-32, DECK_Y + 0.2, -32),
    new THREE.Vector3(32, DECK_Y + 0.2, -32),
    new THREE.Vector3(-32, DECK_Y + 0.2, 32),
    new THREE.Vector3(32, DECK_Y + 0.2, 32),
  ];

  // 玩家出生在旭日南庭，面向 +Z 直瞰中央晴空决斗台、十字天桥、四角亭与高空白色拱架
  const playerSpawn = new THREE.Vector3(0, 0.2, -52);
  const playerSpawnYaw = Math.PI;

  // ---------------------------------------------------------------- 每帧更新
  let tAcc = 0;
  function update(dt, camPos) {
    tAcc += dt;
    solarHalo.rotation.y = tAcc * 0.24;
    h2.rotation.z = Math.sin(tAcc * 0.65) * 0.16;
    // 阴影视锥 ±78m 已完全覆盖 120×120m 全场，固定在原点避免移动阴影锯齿抖动
    if (camPos) sky.position.copy(camPos);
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
    materials: { matGround: M.ground, matPanel: M.panel, matMetal: M.metal, matDark: M.slate },
    textures: { floorTex, panelTex, glassTex },
    lights: { sun, hemi, ambient },
    applyUnpackedTextures() { /* 明亮晴空场馆程序化贴图，不覆盖 */ },
    stats: { colliders: physics.boxes.length },
  };
}
