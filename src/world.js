import * as THREE from 'three';
import { RENDER } from './config.js';
import { loadKit, cloneNoneSkeletal, fitTo } from './kit.js';
import { buildArena } from './maps/arena.js';

/**
 * 场景：科技风现代都市（不是赛博朋克霓虹堆砌）
 * 语言：白/浅灰面板 + 大面积玻璃幕墙 + 蓝青导视 + 暖阳点缀
 * 光照：黄昏太阳 + 天光 + 程序化天空 IBL，软阴影
 */

const C = {
  panel: 0xdfe5ec,
  panelWarm: 0xece6da,
  metal: 0xa7b2c0,
  dark: 0x5b6674,
  glass: 0x9fd4f0,
  cyan: 0x35d8ff,
  orange: 0xffb04a,
  green: 0x6fbf73,
  water: 0x66c8e8,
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
  tex.anisotropy = 8;
  return tex;
}

/** 白色建筑面板：接缝 + 细密分格 + 少量污渍 */
function makePanelTex(seed = 11, base = '#e2e8ef', line = '#b7c2cf') {
  return canvasTex(512, 512, (ctx, w, h) => {
    const r = rng(seed);
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = line;
    ctx.lineWidth = 2;
    for (let y = 0; y <= h; y += 64) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
    }
    for (let x = 0; x <= w; x += 128) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
    }
    for (let i = 0; i < 60; i++) {
      ctx.fillStyle = `rgba(150,165,185,${0.03 + r() * 0.05})`;
      ctx.fillRect(r() * w, r() * h, 6 + r() * 40, 2 + r() * 6);
    }
  }, { repeat: [2, 2] });
}

/** 玻璃幕墙：冷色渐变 + 竖框 */
function makeGlassTex(seed = 5) {
  return canvasTex(256, 512, (ctx, w, h) => {
    const r = rng(seed);
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#bfe6fb');
    g.addColorStop(0.45, '#8fc9e8');
    g.addColorStop(1, '#6fa9cf');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.lineWidth = 3;
    for (let x = 0; x <= w; x += 42) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(255,255,255,0.28)';
    for (let y = 0; y <= h; y += 64) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
    }
    for (let i = 0; i < 30; i++) {
      ctx.fillStyle = `rgba(255,255,255,${0.05 + r() * 0.14})`;
      ctx.fillRect(r() * w, r() * h, 20 + r() * 60, 2 + r() * 10);
    }
  }, { repeat: [1, 1] });
}

/** 导视牌：白底 + 青字（现代标识，不是霓虹招牌） */
function makeSignTex(text, sub = '', color = '#12a8cc') {
  return canvasTex(512, 128, (ctx, w, h) => {
    ctx.fillStyle = '#f4f8fb';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, 14, h);
    ctx.fillStyle = '#12202c';
    ctx.font = 'bold 46px "Bahnschrift", "Consolas", sans-serif';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 40, sub ? h / 2 - 12 : h / 2);
    if (sub) {
      ctx.font = '20px "Consolas", monospace';
      ctx.fillStyle = 'rgba(30,50,70,0.55)';
      ctx.fillText(sub, 42, h / 2 + 26);
    }
  });
}

function makeGroundTex() {
  return canvasTex(512, 512, (ctx, w, h) => {
    const r = rng(23);
    ctx.fillStyle = '#c3cad3';
    ctx.fillRect(0, 0, w, h);
    // 铺装分格
    ctx.strokeStyle = 'rgba(150,162,176,0.85)';
    ctx.lineWidth = 2;
    for (let i = 0; i <= w; i += 128) {
      ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, h); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(w, i); ctx.stroke();
    }
    // 细石纹理
    for (let i = 0; i < 5000; i++) {
      ctx.fillStyle = `rgba(${120 + r() * 80},${130 + r() * 80},${145 + r() * 70},${0.05 + r() * 0.1})`;
      ctx.fillRect(r() * w, r() * h, 2, 2);
    }
  }, { repeat: [14, 14] });
}

/** 程序化天空 IBL */
export function buildEnvironment(renderer) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 256;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, '#5fa8e8');
  g.addColorStop(0.45, '#a8d3f0');
  g.addColorStop(0.72, '#e6eef5');
  g.addColorStop(1, '#f7e3c6');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 512, 256);
  const sg = ctx.createRadialGradient(150, 96, 0, 150, 96, 96);
  sg.addColorStop(0, 'rgba(255,252,240,1)');
  sg.addColorStop(0.35, 'rgba(255,240,205,0.75)');
  sg.addColorStop(1, 'rgba(255,235,200,0)');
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

export function buildWorld(scene, physics, renderer) {
  // 地图选择：URL 的 ?mp= 同时充当联机开关和选图。
  //   ?mp=1 → 城市（无限城）
  //   ?mp=2 → 竞技场
  // 不带的旧写法 ?map=arena 仍兼容，方便老链接。
  const q = (typeof location !== 'undefined') ? new URLSearchParams(location.search) : null;
  const mpVal = q ? q.get('mp') : null;
  const legacy = q ? q.get('map') : null;
  if (mpVal === '2' || legacy === 'arena') return buildArena(scene, physics, renderer);

  const root = new THREE.Group();
  root.name = 'world';
  scene.add(root);
  physics.legacy = true;   // 原自制地图使用最初的 AABB 碰撞，不启用新平整推挤/跑墙
  // 无限城：400×400 为一个周期 tile，越界后从另一侧回来。
  physics.wrap = { minX: -200, maxX: 200, minZ: -200, maxZ: 200, sizeX: 400, sizeZ: 400 };

  scene.background = new THREE.Color(0xd9e9f6);
  // 扩建后稍微放远雾，并带一点冷蓝灰，远处街区不会糊成纯白
  scene.fog = new THREE.FogExp2(0xcfdeea, RENDER.fogDensity * 0.85);

  // ---------- 天空 ----------
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uTop: { value: new THREE.Color(0x3d8fd8) },
      uMid: { value: new THREE.Color(0xa9d4f0) },
      uHorizon: { value: new THREE.Color(0xf6e6cc) },
      uSunDir: { value: new THREE.Vector3(0.45, 0.55, -0.7).normalize() },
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
        vec3 col = mix(uHorizon, uMid, smoothstep(0.42, 0.62, h));
        col = mix(col, uTop, smoothstep(0.6, 0.98, h));
        float sun = pow(max(dot(normalize(vDir), uSunDir), 0.0), 220.0);
        float halo = pow(max(dot(normalize(vDir), uSunDir), 0.0), 8.0) * 0.35;
        col += vec3(1.0, 0.95, 0.85) * (sun * 2.2 + halo);
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(600, 32, 20), skyMat);
  sky.name = 'sky';
  scene.add(sky);

  if (renderer) {
    scene.environment = buildEnvironment(renderer);
    scene.environmentIntensity = 0.55;
  }

  // ---------- 光照 ----------
  const sunDir = new THREE.Vector3(0.45, 0.62, -0.7).normalize();
  const sun = new THREE.DirectionalLight(0xfff2de, 2.1);
  sun.position.copy(sunDir).multiplyScalar(120);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -60;
  sun.shadow.camera.right = 60;
  sun.shadow.camera.top = 60;
  sun.shadow.camera.bottom = -60;
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 260;
  sun.shadow.bias = -0.0008;
  sun.shadow.normalBias = 0.03;
  scene.add(sun);
  scene.add(sun.target);

  const hemi = new THREE.HemisphereLight(0xcfe6ff, 0x8f98a2, 0.8);
  scene.add(hemi);
  const ambient = new THREE.AmbientLight(0xdfeaf5, 0.26);
  scene.add(ambient);

  // 建筑间的冷光补光
  const fill1 = new THREE.DirectionalLight(0xbfd9ff, 0.9);
  fill1.position.set(-40, 30, 40);
  scene.add(fill1);

  // ---------- 材质 ----------
  const panelTex = makePanelTex(11);
  const glassTex = makeGlassTex(5);

  const matPanel = new THREE.MeshStandardMaterial({
    color: 0xcbbfae, map: panelTex, roughness: 0.66, metalness: 0.1,
  });
  const matPanelWarm = new THREE.MeshStandardMaterial({
    color: 0xf3ecdf, map: panelTex, roughness: 0.7, metalness: 0.08,
  });
  const matGlass = new THREE.MeshStandardMaterial({
    color: 0xbfe4f7, map: glassTex, roughness: 0.12, metalness: 0.85,
    transparent: true, opacity: 0.92, envMapIntensity: 1.1,
  });
  const matMetal = new THREE.MeshStandardMaterial({
    color: 0xb3bcc8, roughness: 0.34, metalness: 0.9, envMapIntensity: 0.9,
  });
  const matDark = new THREE.MeshStandardMaterial({
    color: 0x4e5764, roughness: 0.55, metalness: 0.6,
  });
  const matDeck = new THREE.MeshStandardMaterial({
    color: 0xb9c2cc, roughness: 0.74, metalness: 0.15,
  });
  const matCyan = new THREE.MeshStandardMaterial({
    color: 0x0b3946, emissive: new THREE.Color(C.cyan), emissiveIntensity: 1.5, roughness: 0.3,
  });
  const matOrange = new THREE.MeshStandardMaterial({
    color: 0x3a2408, emissive: new THREE.Color(C.orange), emissiveIntensity: 1.2, roughness: 0.35,
  });
  const matGreen = new THREE.MeshStandardMaterial({ color: C.green, roughness: 0.9, metalness: 0 });
  const matWater = new THREE.MeshStandardMaterial({
    color: 0x8fd8f0, roughness: 0.08, metalness: 0.95, envMapIntensity: 1.3,
  });

  const groundTex = makeGroundTex();
  groundTex.repeat.set(42, 42);   // 1200×1200 地面，保持原来的铺装尺度
  const matGround = new THREE.MeshStandardMaterial({
    color: 0xc0a887, map: groundTex, roughness: 0.86, metalness: 0.06,
  });

  const add = (geo, mat, pos, rot = [0, 0, 0], cast = true, recv = true) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(pos[0], pos[1], pos[2]);
    m.rotation.set(rot[0], rot[1], rot[2]);
    m.castShadow = cast;
    m.receiveShadow = recv;
    root.add(m);
    return m;
  };

  // ---------- 地面 ----------
  const floor = add(new THREE.PlaneGeometry(1200, 1200), matGround, [0, 0, 0], [-Math.PI / 2, 0, 0], false, true);
  physics.addBox(0, -1, 0, 420, 2, 420, 'floor', 'concrete');

  // 广场铺装：中央浅色圆盘
  add(new THREE.CylinderGeometry(26, 26, 0.04, 64), matDeck, [0, 0.02, 0], [0, 0, 0], false, true);

  // 蓝色导视标线（简洁直线，不是满屏霓虹）
  for (const x of [-9, 9]) {
    add(new THREE.BoxGeometry(0.16, 0.01, 66), matCyan, [x, 0.03, 4], [0, 0, 0], false, false);
  }
  for (const z of [-18, 26]) {
    add(new THREE.BoxGeometry(52, 0.01, 0.16), matCyan, [0, 0.03, z], [0, 0, 0], false, false);
  }

  // 绿化带
  for (const x of [-14, 14]) {
    for (const z of [-6, 4, 14]) {
      add(new THREE.BoxGeometry(3.2, 0.5, 1.6), matPanel, [x, 0.25, z]);
      add(new THREE.SphereGeometry(0.85, 10, 8), matGreen, [x, 1.05, z]);
      add(new THREE.SphereGeometry(0.6, 10, 8), matGreen, [x + 0.6, 0.95, z + 0.5]);
    }
  }

  // ---------- 中央高台（圆形广场舞台）----------
  const plateY = 1.25;
  const plate = add(new THREE.CylinderGeometry(9, 9.6, 2.5, 56), matPanel, [0, plateY, 0]);
  physics.addBox(0, plateY, 0, 18, 2.5, 18, 'solid', 'panel');
  // 台面装饰环
  const ring1 = add(new THREE.RingGeometry(5.4, 5.55, 64), matCyan, [0, 2.52, 0], [-Math.PI / 2, 0, 0], false, false);
  ring1.material = new THREE.MeshBasicMaterial({ color: C.cyan, transparent: true, opacity: 0.85, side: THREE.DoubleSide });
  const ring2 = add(new THREE.RingGeometry(2.0, 2.1, 48), matOrange, [0, 2.52, 0], [-Math.PI / 2, 0, 0], false, false);
  ring2.material = new THREE.MeshBasicMaterial({ color: C.orange, transparent: true, opacity: 0.75, side: THREE.DoubleSide });

  // 上台台阶（四面）
  for (const [dx, dz, rot] of [[0, 11.2, 0], [0, -11.2, Math.PI], [11.2, 0, Math.PI / 2], [-11.2, 0, -Math.PI / 2]]) {
    for (let i = 0; i < 3; i++) {
      const h = 0.62 * (i + 1);
      const off = 1.0 * i;
      const px = dx + Math.sign(dx) * off;
      const pz = dz + Math.sign(dz) * off;
      const g = new THREE.BoxGeometry(dz ? 5.4 : 1.0, h, dz ? 1.0 : 5.4);
      add(g, matDeck, [px, h / 2, pz]);
      physics.addBox(px, h / 2, pz, dz ? 5.4 : 1.0, h, dz ? 1.0 : 5.4, 'solid', 'panel');
    }
  }

  // ---------- 两侧跑墙走廊（玻璃幕墙）----------
  for (const sx of [-1, 1]) {
    const geo = new THREE.BoxGeometry(0.8, 12, 30);
    add(geo, matPanel, [sx * 6.6, 6, 19]);
    physics.addBox(sx * 6.6, 6, 19, 0.8, 12, 30, 'solid', 'panel');
    // 玻璃条带
    for (let i = 0; i < 5; i++) {
      add(new THREE.BoxGeometry(0.1, 1.6, 28), matGlass, [sx * 6.18, 2.4 + i * 2.1, 19], [0, 0, 0], false, false);
    }
    // 顶部导视线
    add(new THREE.BoxGeometry(0.12, 0.1, 29), matCyan, [sx * 6.1, 11.4, 19], [0, 0, 0], false, false);
  }
  // 走廊尽头墙：中央留 10m 大开口，避免敌人被困在中心走廊聚集
  for (const sx of [-1, 1]) {
    add(new THREE.BoxGeometry(2, 12, 0.8), matPanel, [sx * 6, 6, 33.6]);
    physics.addBox(sx * 6, 6, 33.6, 2, 12, 0.8, 'solid', 'panel');
  }
  // 开口上方保留过梁
  add(new THREE.BoxGeometry(10, 4, 0.8), matPanel, [0, 10, 33.6]);
  physics.addBox(0, 10, 33.6, 10, 4, 0.8, 'solid', 'panel');

  // ---------- 天桥（悬浮结构）----------
  const bridgeY = 8.6;
  const bridgeGeo = new THREE.BoxGeometry(40, 0.7, 4.6);
  add(bridgeGeo, matPanel, [0, bridgeY, -12]);
  physics.addBox(0, bridgeY, -12, 40, 0.7, 4.6, 'solid', 'panel');
  // 玻璃栏板
  for (const zz of [-14.35, -9.65]) {
    add(new THREE.BoxGeometry(40, 1.15, 0.1), matGlass, [0, bridgeY + 0.92, zz], [0, 0, 0], false, false);
    physics.addBox(0, bridgeY + 0.92, zz, 40, 1.15, 0.1, 'solid', 'panel');
    add(new THREE.BoxGeometry(40, 0.08, 0.16), matCyan, [0, bridgeY + 1.5, zz], [0, 0, 0], false, false);
  }
  // 桥下支撑
  for (const x of [-16, 0, 16]) {
    add(new THREE.CylinderGeometry(0.34, 0.42, 8.2, 12), matMetal, [x, 4.1, -12]);
    physics.addBox(x, 4.1, -12, 0.84, 8.2, 0.84, 'solid', 'metal');
  }

  // 上桥跳台（悬浮方台）
  const steps = [
    [-5.6, 4.4, -6.0, 3.2, 0.9, 3.2],
    [5.4, 5.6, -7.2, 3.0, 0.9, 3.0],
    [0, 6.9, -9.6, 3.2, 0.9, 3.2],
  ];
  for (const [x, y, z, sx, sy, sz] of steps) {
    add(new THREE.BoxGeometry(sx, sy, sz), matPanel, [x, y, z]);
    physics.addBox(x, y, z, sx, sy, sz, 'solid', 'panel');
    add(new THREE.BoxGeometry(sx, 0.06, sz), matCyan, [x, y + sy / 2 + 0.03, z], [0, 0, 0], false, false);
    // 悬浮支撑柱
    add(new THREE.CylinderGeometry(0.12, 0.12, y - sy / 2, 8), matMetal, [x, (y - sy / 2) / 2, z]);
  }

  // ---------- 掩体（白色低墙 / 长椅 / 花坛）----------
  const r = rng(2027);
  const coverSpots = [];
  for (let i = 0; i < 14; i++) {
    const ang = (i / 14) * Math.PI * 2 + 0.4;
    const rad = 13 + r() * 9;
    const x = Math.cos(ang) * rad;
    const z = Math.sin(ang) * rad;
    if (Math.abs(x) < 10 && Math.abs(z) < 10) continue;
    const w = 1.6 + r() * 1.8;
    const h = 0.9 + r() * 0.5;
    const d = 1.2 + r() * 1.2;
    add(new THREE.BoxGeometry(w, h, d), matPanel, [x, h / 2, z], [0, r() * Math.PI, 0]);
    physics.addBox(x, h / 2, z, w + 0.1, h, d + 0.1, 'solid', 'panel');
    if (r() > 0.5) add(new THREE.BoxGeometry(w * 0.9, 0.05, d * 0.9), matCyan, [x, h + 0.02, z], [0, r() * 0.4, 0], false, false);
    coverSpots.push([x, h, z]);
  }

  // ---------- 北区扩建：无限城 · 天际线街区 ----------
  // 走廊尽头打开后，北侧不再只有远景楼，而是一条可玩的 18m 主路 +
  // 东西横街 + 两侧有碰撞的塔楼/裙房。风格继续白灰面板 + 玻璃 + 青蓝导视。
  const matAsphalt = new THREE.MeshStandardMaterial({
    color: 0x555d68, roughness: 0.94, metalness: 0.06,
  });
  const matPaint = new THREE.MeshBasicMaterial({
    color: 0xcdefff, transparent: true, opacity: 0.5, depthWrite: false,
  });
  const unitBox = new THREE.BoxGeometry(1, 1, 1);

  /** 共享单位立方体：只改 scale，避免扩建区再生成几百个 BoxGeometry */
  const slab = (mat, x, y, z, sx, sy, sz, cast = false, recv = true) => {
    const m = add(unitBox, mat, [x, y, z], [0, 0, 0], cast, recv);
    m.scale.set(sx, sy, sz);
    return m;
  };

  /** 程序化塔楼：和原地图同语言，可选玻璃/鳍片/屋顶/碰撞 */
  const tower = (x, z, sx, sz, sy, opts = {}) => {
    const {
      warm = false, glass = true, fins = true, collider = true,
      y = 0, roof = true, trim = true, cast = true,
    } = opts;
    const g = new THREE.Group();
    g.position.set(x, y, z);
    root.add(g);

    const body = new THREE.Mesh(unitBox, warm ? matPanelWarm : matPanel);
    body.scale.set(sx, sy, sz);
    body.position.y = sy / 2;
    body.castShadow = cast;
    body.receiveShadow = cast;
    body.userData.noMeshCollider = !collider;   // 远景剪影只做视觉
    g.add(body);

    if (glass) {
      const gh = sy * 0.72;
      for (const zz of [sz / 2 + 0.06, -sz / 2 - 0.06]) {
        const gm = new THREE.Mesh(unitBox, matGlass);
        gm.scale.set(sx * 0.94, gh, 0.3);
        gm.position.set(0, sy * 0.55, zz);
        g.add(gm);
      }
      // 主路两侧看到的是 x 面；四面都上玻璃，街道才不会是一排白盒子
      for (const xx of [sx / 2 + 0.06, -sx / 2 - 0.06]) {
        const gm = new THREE.Mesh(unitBox, matGlass);
        gm.scale.set(0.3, gh, sz * 0.94);
        gm.position.set(xx, sy * 0.55, 0);
        g.add(gm);
      }
    }
    if (fins) {
      const finCount = Math.max(3, Math.floor(sx / 3.2));
      for (let f = 0; f < finCount; f++) {
        const fx = -sx / 2 + (f + 0.5) * (sx / finCount);
        const fin = new THREE.Mesh(unitBox, matMetal);
        fin.scale.set(0.3, sy * 0.9, 0.5);
        fin.position.set(fx, sy * 0.5, sz / 2 + 0.28);
        g.add(fin);
      }
    }
    if (roof) {
      const roofMesh = new THREE.Mesh(unitBox, matMetal);
      roofMesh.scale.set(sx * 0.5, 2.4, sz * 0.5);
      roofMesh.position.y = sy + 1.2;
      roofMesh.castShadow = cast;
      g.add(roofMesh);
    }
    if (trim) {
      const trimMesh = new THREE.Mesh(unitBox, sy > 50 ? matOrange : matCyan);
      trimMesh.scale.set(sx * 1.01, 0.22, sz * 1.01);
      trimMesh.position.y = sy - 0.6;
      g.add(trimMesh);
    }
    // 每 18m 一道结构腰线，避免整面玻璃/白墙过于平
    if (collider && glass && sy > 20) {
      for (let yy = 12; yy < sy - 6; yy += 18) {
        const ledge = new THREE.Mesh(unitBox, matMetal);
        ledge.scale.set(sx * 1.03, 0.2, sz * 1.03);
        ledge.position.y = yy;
        g.add(ledge);
      }
    }
    // 底部导视灯带，朝主路一侧
    if (collider && glass) {
      const strip = new THREE.Mesh(unitBox, matCyan);
      strip.scale.set(sx * 0.78, 0.14, 0.08);
      strip.position.set(0, 0.62, sz / 2 + 0.09);
      g.add(strip);
    }
    if (collider) physics.addBox(x, y + sy / 2, z, sx, sy, sz, 'solid', 'panel');
    return g;
  };

  // 主路（z 34..136）与横街（x -64..64，z 74..88）
  slab(matAsphalt, 0, 0.015, 85, 18, 0.03, 102);
  // 横街拆成左右两段，路口留给主路，避免两块共面地板 z-fighting
  for (const sx of [-1, 1]) slab(matAsphalt, sx * 36.5, 0.017, 81, 55, 0.03, 14);
  for (const sx of [-1, 1]) {
    // 人行道在横街路口断开，做出四个街角
    slab(matDeck, sx * 11, 0.05, 54, 4, 0.06, 40);
    slab(matDeck, sx * 11, 0.05, 112, 4, 0.06, 48);
    slab(matCyan, sx * 9.06, 0.04, 54, 0.12, 0.01, 40);
    slab(matCyan, sx * 9.06, 0.04, 112, 0.12, 0.01, 48);
  }
  // 车道虚线 / 斑马线
  for (let z = 42; z <= 132; z += 7) slab(matPaint, 0, 0.036, z, 0.28, 0.01, 3.2);
  for (let x = -60; x <= 60; x += 8) {
    if (Math.abs(x) < 12) continue;
    slab(matPaint, x, 0.038, 81, 3.4, 0.01, 0.28);
  }
  for (const cz of [38, 70, 92]) {
    for (let i = -4; i <= 4; i++) slab(matPaint, i * 2, 0.04, cz, 0.62, 0.01, 2.6);
  }

  // 沿主路的裙房/商铺：压出街道峡谷，也给 AI 和玩家提供掩体
  const shops = [
    [-17.5, 60, 9, 10, 7], [17.5, 60, 9, 10, 9],
    [-17.5, 69, 9, 8, 8], [17.5, 69, 9, 8, 10],
    [-17.5, 94, 9, 10, 9], [17.5, 94, 9, 10, 7],
    [-17.5, 106, 9, 10, 11], [17.5, 106, 9, 10, 9],
    [-17.5, 116, 9, 8, 8], [17.5, 116, 9, 8, 10],
  ];
  for (const [x, z, sx, sz, h] of shops) {
    const inward = x < 0 ? 1 : -1;
    const g = tower(x, z, sx, sz, h, { glass: false, fins: false, roof: false });
    // 一层通高橱窗 + 上层窗带，朝主路一侧
    const store = new THREE.Mesh(unitBox, matGlass);
    store.scale.set(0.18, 2.7, sz * 0.86);
    store.position.set(inward * (sx / 2 + 0.02), 1.55, 0);
    g.add(store);
    if (h >= 8) {
      const band = new THREE.Mesh(unitBox, matGlass);
      band.scale.set(0.14, h * 0.24, sz * 0.82);
      band.position.set(inward * (sx / 2 + 0.02), h * 0.66, 0);
      g.add(band);
    }
    const ax = x + inward * (sx / 2 + 0.9);
    slab(matDark, ax, 3.9, z, 1.8, 0.22, sz * 0.8);
    slab(matCyan, x + inward * (sx / 2 + 0.08), 3.74, z, 0.12, 0.07, sz * 0.7);
  }

  // 主路两侧塔楼 + 横街两侧塔楼
  tower(-34, 50, 22, 16, 40);
  tower(-52, 60, 18, 18, 30, { warm: true });
  tower(34, 50, 22, 16, 48, { warm: true });
  tower(52, 60, 18, 18, 34);
  tower(-34, 98, 24, 20, 58);
  tower(34, 98, 24, 20, 62, { warm: true });
  tower(-58, 96, 20, 20, 72);
  tower(58, 96, 20, 20, 68, { warm: true });
  tower(-36, 118, 20, 18, 44, { warm: true });
  tower(36, 118, 20, 18, 50);

  // 北端地标：裙房 + 高塔 + 天线，作为“无限城”方向的视觉终点
  tower(0, 126, 40, 16, 9, { glass: false, fins: false });
  tower(0, 142, 30, 22, 96);
  add(new THREE.CylinderGeometry(0.2, 0.2, 30, 6), matMetal, [0, 111, 142]);
  add(new THREE.CylinderGeometry(0.5, 0.5, 0.4, 8), matOrange, [0, 126.2, 142], [0, 0, 0], false, false);
  // 塔身巨型灯牌：雾里也能看见的“无限城”方向标
  {
    const tex = canvasTex(1024, 256, (ctx, w, h) => {
      ctx.fillStyle = '#0d1c28';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#35d8ff';
      ctx.font = 'bold 128px "Bahnschrift", "Consolas", sans-serif';
      ctx.textBaseline = 'middle';
      ctx.fillText('NEON//DIVE', 44, 96);
      ctx.fillStyle = '#ffb04a';
      ctx.font = '34px "Consolas", monospace';
      ctx.fillText('INFINITE CITY  ·  SECTOR 07', 48, 188);
      ctx.fillStyle = '#35d8ff';
      ctx.fillRect(44, 220, 760, 6);
    });
    const sign = new THREE.Mesh(
      new THREE.PlaneGeometry(18, 4.5),
      new THREE.MeshBasicMaterial({ map: tex })
    );
    sign.position.set(0, 30, 130.72);
    sign.rotation.y = Math.PI;
    root.add(sign);
  }

  // 地标入口导视：深底青字，白墙前也能读清
  {
    const tex = canvasTex(1024, 256, (ctx, w, h) => {
      ctx.fillStyle = '#0b1a26';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#35d8ff';
      ctx.font = 'bold 102px "Bahnschrift", "Consolas", sans-serif';
      ctx.textBaseline = 'middle';
      ctx.fillText('SECTOR 07', 44, 102);
      ctx.fillStyle = '#ffb04a';
      ctx.font = '34px "Consolas", monospace';
      ctx.fillText('SKYLINE  ·  NORTH GATE', 48, 190);
      ctx.fillStyle = '#35d8ff';
      ctx.fillRect(44, 220, 620, 6);
    });
    const sign = new THREE.Mesh(
      new THREE.PlaneGeometry(8, 2),
      new THREE.MeshBasicMaterial({ map: tex })
    );
    sign.position.set(0, 5.6, 117.9);
    sign.rotation.y = Math.PI;
    root.add(sign);
    const back = new THREE.Mesh(new THREE.BoxGeometry(8.2, 2.2, 0.14), matDark);
    back.position.set(0, 5.6, 118.02);
    root.add(back);
    const glow = new THREE.Mesh(new THREE.BoxGeometry(7.4, 0.1, 0.08), matCyan);
    glow.position.set(0, 4.45, 117.86);
    root.add(glow);
  }

  // 横街上空的磁悬浮轨道：顶面可站；支撑偏到北侧，带检修臂方便爬上来
  slab(matMetal, 0, 12.6, 81, 128, 0.6, 2.6, true);
  physics.addBox(0, 12.6, 81, 128, 0.6, 2.6, 'solid', 'metal');
  slab(matCyan, 0, 12.28, 81, 128, 0.08, 0.4);
  for (const sz of [-1, 1]) slab(matCyan, 0, 12.94, 81 + sz * 1.27, 128, 0.06, 0.06, false, false);
  for (const sx of [-1, 1]) {
    add(new THREE.CylinderGeometry(0.42, 0.55, 12.2, 10), matMetal, [sx * 48, 6.1, 84]);
    physics.addBox(sx * 48, 6.1, 84, 1.0, 12.2, 1.0, 'solid', 'metal');
    // 南侧 3m 宽检修墙：给垂直跑墙一个可吸附的平面
    slab(matMetal, sx * 48, 6.1, 83.35, 3.0, 12.2, 0.3, true);
    physics.addBox(sx * 48, 6.1, 83.35, 3.0, 12.2, 0.3, 'solid', 'metal');
    // 支撑顶部的检修平台：顶面 12.65，离轨道顶 12.9 只差 0.25m
    slab(matMetal, sx * 48, 12.4, 84, 1.1, 0.5, 1.0, true);
    physics.addBox(sx * 48, 12.4, 84, 1.1, 0.5, 1.0, 'solid', 'metal');
  }
  const railPod = new THREE.Group();
  const podBody = new THREE.Mesh(new THREE.CapsuleGeometry(0.55, 2.2, 4, 10), matPanel);
  podBody.rotation.z = Math.PI / 2;
  railPod.add(podBody);
  const podGlow = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.16, 0.1), matCyan);
  podGlow.position.set(0, 0, 0.62);
  railPod.add(podGlow);
  railPod.position.set(0, 11.45, 81);   // 挂在轨道下方，轨道顶面留给玩家站
  root.add(railPod);

  // 路侧花坛 / 低墙掩体
  for (const [x, z] of [[-11, 46], [11, 46], [-11, 56], [11, 56], [-11, 90], [11, 90], [-11, 110], [11, 110]]) {
    add(new THREE.BoxGeometry(1.35, 0.5, 1.35), matPanel, [x, 0.25, z]);
    add(new THREE.SphereGeometry(0.42, 8, 6), matGreen, [x, 0.78, z]);
    physics.addBox(x, 0.25, z, 1.45, 0.5, 1.45, 'solid', 'panel');
  }
  // 路口低墙（掩体）
  for (const [x, z, w, d] of [[-15, 76, 5, 1.0], [15, 76, 5, 1.0], [-15, 86, 5, 1.0], [15, 86, 5, 1.0]]) {
    add(new THREE.BoxGeometry(w, 1.0, d), matPanel, [x, 0.5, z]);
    physics.addBox(x, 0.5, z, w + 0.1, 1.0, d + 0.1, 'solid', 'panel');
  }

  // 沿主路的路灯
  for (const z of [44, 64, 96, 112]) {
    for (const sx of [-1, 1]) {
      add(new THREE.CylinderGeometry(0.09, 0.12, 6.4, 8), matMetal, [sx * 14.2, 3.2, z]);
      add(new THREE.BoxGeometry(1.5, 0.16, 0.5), matMetal, [sx * 13.6, 6.4, z]);
      const lamp = add(new THREE.BoxGeometry(1.3, 0.06, 0.36), matOrange, [sx * 13.6, 6.3, z], [0, 0, 0], false, false);
      lamp.material = new THREE.MeshBasicMaterial({ color: 0xffe3b0 });
    }
  }

  // ---------- 刷新点（外环道具生成需要避让）----------
  const spawnPoints = [
    new THREE.Vector3(0, 3.0, 0),
    new THREE.Vector3(-16, 0.1, -8),
    new THREE.Vector3(10, 0.1, -16),
    new THREE.Vector3(-15, 0.1, 6),
    new THREE.Vector3(15, 0.1, 6),
    new THREE.Vector3(0, 8.9, -12),
    new THREE.Vector3(-4.5, 0.1, 22),
    new THREE.Vector3(4.5, 0.1, 22),
    new THREE.Vector3(-19, 0.1, -4),
    new THREE.Vector3(19, 0.1, -4),
    new THREE.Vector3(0, 0.1, 28),
    new THREE.Vector3(-10, 0.1, -16),
    // 北区扩建后的刷新/巡逻点：主路、横街、地标前广场
    new THREE.Vector3(0, 0.1, 44),
    new THREE.Vector3(-12, 0.1, 58),
    new THREE.Vector3(12, 0.1, 58),
    new THREE.Vector3(0, 0.1, 81),
    new THREE.Vector3(-40, 0.1, 81),
    new THREE.Vector3(40, 0.1, 81),
    new THREE.Vector3(0, 0.1, 96),
    new THREE.Vector3(-10, 0.1, 104),
    new THREE.Vector3(10, 0.1, 104),
    new THREE.Vector3(0, 0.1, 114),
    // 外环 400m 周期街区：刷新点铺到四面八方，避免全挤在中央/北区
    new THREE.Vector3(0, 0.1, -160),
    new THREE.Vector3(0, 0.1, -120),
    new THREE.Vector3(0, 0.1, -80),
    new THREE.Vector3(-120, 0.1, 0),
    new THREE.Vector3(120, 0.1, 0),
    new THREE.Vector3(-80, 0.1, -80),
    new THREE.Vector3(80, 0.1, -80),
    new THREE.Vector3(-120, 0.1, -120),
    new THREE.Vector3(120, 0.1, -120),
    new THREE.Vector3(-160, 0.1, -80),
    new THREE.Vector3(160, 0.1, -80),
    new THREE.Vector3(-100, 0.1, 80),
    new THREE.Vector3(100, 0.1, 80),
    new THREE.Vector3(-160, 0.1, 120),
    new THREE.Vector3(160, 0.1, 120),
    new THREE.Vector3(-100, 0.1, 160),
    new THREE.Vector3(100, 0.1, 160),
    new THREE.Vector3(0, 0.1, 160),
  ];

  // ---------- 无限城：400m 周期外环街区 ----------
  // 中央 tile 的外环用 40m 网格铺低/中层街区；视觉再按 3×3 平铺到
  // ±400m，玩家/敌人越过 ±200 时 wrap 回来。因为网格和配色按局部格
  // 索引固定，越界后看到的下一格与 wrap 后的对应格完全一致。
  const TILE = 400;
  const GRID = 40;
  const ringBlocks = [];
  const emptyCells = [];
  const palettes = [
    [0xeaf2f8, 0xdce8f2, 0xcfe0ee, 0xbfd4e6],   // 玻璃塔
    [0xf4f0e8, 0xe8e2d7, 0xdcd6ca, 0xd0d8df],   // 面板办公
    [0xf0dfc8, 0xe6cdb0, 0xd8bfa4, 0xc9b49c],   // 暖色裙楼
    [0x8d99a6, 0x7b8794, 0x6d7885, 0x9aa5b1],   // 深色工业
  ];

  for (let gi = 0; gi < 10; gi++) {
    for (let gj = 0; gj < 10; gj++) {
      const cx = -180 + gi * GRID;
      const cz = -180 + gj * GRID;
      if (Math.hypot(cx, cz) < 50) continue;                 // 中央广场留空
      // 北区本体留空；但 z>158 的北端过渡带继续铺楼，缩短到边界的空带
      if (cz > 30 && cz < 158 && Math.abs(cx) < 72) continue;
      const seed = (((gi * 73856093) ^ (gj * 19349663)) >>> 0) + 17;
      const rr = rng(seed);
      if (rr() < 0.28) { emptyCells.push({ cx, cz }); continue; }  // 空地改成口袋公园/堆场

      const sx = 20 + rr() * 10;
      const sz = 20 + rr() * 10;
      const heightRoll = rr();
      const sy = heightRoll < 0.28 ? 8 + rr() * 8
        : heightRoll < 0.72 ? 16 + rr() * 12
          : 28 + rr() * 18;
      const styleRoll = rr();
      const style = styleRoll < 0.32 ? 0 : styleRoll < 0.58 ? 1 : styleRoll < 0.82 ? 2 : 3;
      const palette = palettes[style];
      const color = palette[Math.floor(rr() * palette.length)];
      const setback = sy > 28 && style !== 3 && rr() > 0.5;
      const podium = style === 2 && rr() > 0.45;
      const podiumH = podium ? 3 + rr() * 3 : 0;
      const roofBox = style >= 2 || rr() > 0.62;
      const fins = style === 0 ? 3 : style === 1 ? 2 : 0;
      const trimColor = style === 3 || sy > 30 ? 0xffb04a : 0x35d8ff;

      const b = { cx, cz, sx, sy, sz, style, color, trimColor, setback, podium, podiumH, roofBox, fins };
      ringBlocks.push(b);
      // 只给中央 tile 加碰撞；越界 wrap 后的对应格仍是同一栋
      physics.addBox(cx, sy / 2, cz, sx, sy, sz, 'solid', 'panel');
      if (podium) physics.addBox(cx, podiumH / 2, cz, sx * 1.12, podiumH, sz * 1.12, 'solid', 'panel');
      if (setback) {
        const sh = sy * 0.2;
        physics.addBox(cx, sy + sh / 2, cz, sx * 0.6, sh, sz * 0.6, 'solid', 'panel');
      }
    }
  }

  // 3×3 视觉平铺。每类建筑细节一个 InstancedMesh，避免几百个独立 draw call。
  const tiles = [];
  for (const dx of [-TILE, 0, TILE]) for (const dz of [-TILE, 0, TILE]) tiles.push([dx, dz]);
  const bodyItems = [];
  const trimItems = [];
  const bandItems = [];
  const canopyItems = [];
  const finItems = [];
  const roofItems = [];
  const setbackItems = [];
  const podiumItems = [];

  for (const b of ringBlocks) {
    bodyItems.push({ x: b.cx, y: b.sy / 2, z: b.cz, sx: b.sx, sy: b.sy, sz: b.sz, color: b.color });
    trimItems.push({ x: b.cx, y: b.sy - 0.5, z: b.cz, sx: b.sx * 1.02, sy: 0.22, sz: b.sz * 1.02, color: b.trimColor });

    const bandH = Math.min(3.2, Math.max(1.6, b.sy * 0.18));
    const bandCount = b.style === 0 ? 3 : b.style === 3 ? 1 : 2;
    const bandColor = b.style === 2 ? 0xffd6a0 : b.style === 3 ? 0x7fe6ff : 0xbfe4f7;
    for (let bi = 0; bi < bandCount; bi++) {
      const fr = bandCount === 1 ? 0.5 : 0.22 + (0.56 * bi) / (bandCount - 1);
      bandItems.push({ x: b.cx, y: b.sy * fr, z: b.cz, sx: b.sx * 1.025, sy: bandH, sz: b.sz * 1.025, color: bandColor });
    }

    const canopyCount = b.style === 3 ? 1 : 2;
    for (let ci = 0; ci < canopyCount; ci++) {
      const face = canopyCount === 1 ? 1 : (ci === 0 ? 1 : -1);
      canopyItems.push({
        x: b.cx, y: 3.05, z: b.cz + face * (b.sz / 2 + 0.75),
        sx: b.sx * 0.62, sy: 0.18, sz: 1.5,
      });
    }

    if (b.fins > 0) {
      for (const face of [1, -1]) {
        for (let fi = 0; fi < b.fins; fi++) {
          const fx = b.cx + (b.fins === 1 ? 0 : -b.sx * 0.32 + (fi / (b.fins - 1)) * b.sx * 0.64);
          finItems.push({
            x: fx, y: b.sy / 2, z: b.cz + face * (b.sz / 2 + 0.16),
            sx: 0.24, sy: b.sy * 0.82, sz: 0.5, color: 0x9aa6b4,
          });
        }
      }
    }
    if (b.roofBox) {
      roofItems.push({ x: b.cx, y: b.sy + 0.8, z: b.cz, sx: b.sx * 0.34, sy: 1.6, sz: b.sz * 0.34, color: 0x6d7885 });
    }
    if (b.setback) {
      const sh = b.sy * 0.2;
      setbackItems.push({ x: b.cx, y: b.sy + sh / 2, z: b.cz, sx: b.sx * 0.6, sy: sh, sz: b.sz * 0.6, color: b.color });
    }
    if (b.podium) {
      podiumItems.push({ x: b.cx, y: b.podiumH / 2, z: b.cz, sx: b.sx * 1.12, sy: b.podiumH, sz: b.sz * 1.12, color: b.color });
    }
  }

  const m4 = new THREE.Matrix4();
  const quat = new THREE.Quaternion();
  const posV = new THREE.Vector3();
  const scaleV = new THREE.Vector3();
  const instColor = new THREE.Color();
  const makeInstanced = (items, mat, opts = {}) => {
    if (!items.length) return null;
    const { cast = false, geo = unitBox, color = false } = opts;
    const mesh = new THREE.InstancedMesh(geo, mat, items.length * tiles.length);
    mesh.castShadow = cast;
    mesh.receiveShadow = cast;
    mesh.userData.noMeshCollider = true;
    let k = 0;
    for (const [dx, dz] of tiles) {
      for (const it of items) {
        posV.set(it.x + dx, it.y, it.z + dz);
        scaleV.set(it.sx, it.sy, it.sz);
        m4.compose(posV, quat, scaleV);
        mesh.setMatrixAt(k, m4);
        if (color && it.color != null) {
          instColor.setHex(it.color);
          mesh.setColorAt(k, instColor);
        }
        k++;
      }
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    root.add(mesh);
    return mesh;
  };

  makeInstanced(bodyItems, matPanel, { cast: true, color: true });
  makeInstanced(trimItems, matMetal, { color: true });
  makeInstanced(bandItems, matGlass, { color: true });
  makeInstanced(canopyItems, matDark);
  makeInstanced(finItems, matMetal, { color: true });
  makeInstanced(roofItems, matMetal, { color: true });
  makeInstanced(setbackItems, matPanel, { color: true });
  makeInstanced(podiumItems, matPanelWarm, { color: true });

  // ---------- 外环路边道具：绿植 / 箱子 / 高台 / 矮墙 / 长椅 ----------
  const planterItems = [];
  const foliageItems = [];
  const crateItems = [];
  const platformItems = [];
  const wallItems = [];
  const benchItems = [];
  const pavilionItems = [];
  const pavilionGlassItems = [];
  const pavilionRoofItems = [];
  const propSpots = [];
  const nearSpawn = (x, z, pad = 4) => spawnPoints.some((s) => Math.hypot(x - s.x, z - s.z) < pad);
  const insideRing = (x, z, pad = 2) => ringBlocks.some(
    (b) => Math.abs(x - b.cx) < b.sx / 2 + pad && Math.abs(z - b.cz) < b.sz / 2 + pad
  );
  const canPlaceProp = (x, z, pad = 2.3) => {
    if (Math.hypot(x, z) < 54) return false;
    if (z > 30 && z < 158 && Math.abs(x) < 72) return false;
    if (insideRing(x, z, pad)) return false;
    if (nearSpawn(x, z, 4)) return false;
    if (Math.abs(Math.abs(x) - 48) < 4 && Math.abs(z - 84) < 4) return false;
    return propSpots.every((p) => Math.hypot(x - p.x, z - p.z) > p.r + 2);
  };
  const addPlanter = (x, z) => {
    planterItems.push({ x, y: 0.27, z, sx: 1.5, sy: 0.55, sz: 1.5, color: 0xe6dfd2 });
    foliageItems.push({ x, y: 1.0, z, sx: 0.55, sy: 0.55, sz: 0.55 });
    physics.addBox(x, 0.27, z, 1.5, 0.55, 1.5, 'solid', 'planter');
    propSpots.push({ x, z, r: 1.1 });
  };
  const addCrate = (x, z, s, color, baseY = 0) => {
    const y = baseY + s / 2;
    crateItems.push({ x, y, z, sx: s, sy: s, sz: s, color });
    physics.addBox(x, y, z, s, s, s, 'solid', 'cover');
    propSpots.push({ x, z, r: s * 0.7 });
    return baseY + s;
  };
  const addPlatform = (x, z, w, d, h, color = 0xb9c2cc) => {
    platformItems.push({ x, y: h / 2, z, sx: w, sy: h, sz: d, color });
    physics.addBox(x, h / 2, z, w, h, d, 'solid', 'cover');
    propSpots.push({ x, z, r: Math.max(w, d) * 0.5 });
  };
  const addWall = (x, z, w, d, h, color = 0xe8e2d7) => {
    wallItems.push({ x, y: h / 2, z, sx: w, sy: h, sz: d, color });
    physics.addBox(x, h / 2, z, w, h, d, 'solid', 'cover');
    propSpots.push({ x, z, r: Math.max(w, d) * 0.5 });
  };
  const addBench = (x, z) => {
    benchItems.push({ x, y: 0.23, z, sx: 1.8, sy: 0.46, sz: 0.62 });
    physics.addBox(x, 0.23, z, 1.8, 0.46, 0.62, 'solid', 'cover');
    propSpots.push({ x, z, r: 1.0 });
  };

  const cratePalette = [0xd8b98a, 0x8a9aa8, 0xc9a27a, 0x7f8a96, 0xe0c9a8];
  const propRng = rng(90210);
  // 空地块：口袋公园 / 箱子堆场 / 低高台，避免整块空地
  for (const cell of emptyCells) {
    const pr = rng(((cell.cx * 131 + cell.cz * 17 + 7001) >>> 0));
    // 每个空地块中心先放一栋 4~5.4m 的低层小楼/亭子，避免 40×40 整块空着
    const pw = 7 + pr() * 3;
    const pd = 7 + pr() * 3;
    const ph = 3.8 + pr() * 1.6;
    const pavColor = [0xe8e2d7, 0xdfe5ec, 0xf0dfc8, 0xd8cbb8][Math.floor(pr() * 4)];
    pavilionItems.push({ x: cell.cx, y: ph / 2, z: cell.cz, sx: pw, sy: ph, sz: pd, color: pavColor });
    physics.addBox(cell.cx, ph / 2, cell.cz, pw, ph, pd, 'solid', 'panel');
    propSpots.push({ x: cell.cx, z: cell.cz, r: Math.max(pw, pd) * 0.5 + 1 });
    pavilionGlassItems.push({
      x: cell.cx, y: ph * 0.53, z: cell.cz + pd / 2 + 0.02,
      sx: pw * 0.82, sy: ph * 0.48, sz: 0.16,
    });
    pavilionRoofItems.push({ x: cell.cx, y: ph + 0.1, z: cell.cz, sx: pw * 1.12, sy: 0.2, sz: pd * 1.12, color: 0x6d7885 });
    pavilionRoofItems.push({
      x: cell.cx, y: ph * 0.52, z: cell.cz + pd / 2 + 0.3,
      sx: pw * 0.9, sy: 0.12, sz: 1.4, color: 0x35d8ff,
    });

    const kind = pr();
    if (kind < 0.45) {
      platformItems.push({ x: cell.cx, y: 0.035, z: cell.cz, sx: 12, sy: 0.07, sz: 12, color: 0xb9c2cc });
      for (const [ox, oz] of [[-7, -7], [7, -7], [-7, 7], [7, 7], [-10, 0], [10, 0]]) {
        if (!nearSpawn(cell.cx + ox, cell.cz + oz, 3)) addPlanter(cell.cx + ox, cell.cz + oz);
      }
      addBench(cell.cx - 7, cell.cz - 2.5);
      addBench(cell.cx + 7, cell.cz + 2.5);
      addWall(cell.cx + 8, cell.cz - 8, 0.45, 0.45, 2.8, 0x6d7885);
      foliageItems.push({ x: cell.cx + 8, y: 2.9, z: cell.cz - 8, sx: 1.15, sy: 1.15, sz: 1.15 });
    } else if (kind < 0.75) {
      for (let i = 0; i < 6; i++) {
        const ox = (pr() * 2 - 1) * 9;
        const oz = (pr() * 2 - 1) * 9;
        if (Math.abs(ox) < pw / 2 + 1.2 && Math.abs(oz) < pd / 2 + 1.2) continue;
        if (nearSpawn(cell.cx + ox, cell.cz + oz, 3)) continue;
        const s = 1.2 + pr() * 0.9;
        const top = addCrate(cell.cx + ox, cell.cz + oz, s, cratePalette[Math.floor(pr() * cratePalette.length)]);
        if (pr() > 0.55) addCrate(cell.cx + ox, cell.cz + oz, s * 0.78, cratePalette[Math.floor(pr() * cratePalette.length)], top);
      }
    } else {
      addPlatform(cell.cx - 8, cell.cz, 5, 4, 0.55 + pr() * 0.5);
      addPlatform(cell.cx + 8, cell.cz + 1, 4, 5, 0.4 + pr() * 0.4);
      addWall(cell.cx, cell.cz - 8, 4.5, 0.7, 1.0);
      if (!nearSpawn(cell.cx + 8, cell.cz - 8, 3)) addPlanter(cell.cx + 8, cell.cz - 8);
    }
  }

  // 沿每栋楼的路边随机放 0~1 组，补足“路边杂物”
  for (const b of ringBlocks) {
    if (propRng() > 0.6) continue;
    const face = Math.floor(propRng() * 4);
    const along = (propRng() * 2 - 1) * 0.3;
    let x, z;
    if (face === 0) { x = b.cx + along * b.sx; z = b.cz + b.sz / 2 + 1.4; }
    else if (face === 1) { x = b.cx + along * b.sx; z = b.cz - b.sz / 2 - 1.4; }
    else if (face === 2) { x = b.cx + b.sx / 2 + 1.4; z = b.cz + along * b.sz; }
    else { x = b.cx - b.sx / 2 - 1.4; z = b.cz + along * b.sz; }
    if (!canPlaceProp(x, z)) continue;
    const kind = propRng();
    if (kind < 0.34) addPlanter(x, z);
    else if (kind < 0.62) addCrate(x, z, 1.2 + propRng() * 0.8, cratePalette[Math.floor(propRng() * cratePalette.length)]);
    else if (kind < 0.82) addWall(x, z, 2.6, 0.7, 0.9 + propRng() * 0.4);
    else addBench(x, z);
  }

  // 每个街区路口放一小堆路边设施：直接填掉 (62.5,0,0.8) 这种大块空地
  for (let gx = -160; gx <= 160; gx += 40) {
    for (let gz = -160; gz <= 160; gz += 40) {
      if (!canPlaceProp(gx, gz, 2.4)) continue;
      const kind = propRng();
      if (kind < 0.45) {
        addPlanter(gx, gz);
        if (canPlaceProp(gx + 3.2, gz, 2)) {
          addCrate(gx + 3.2, gz, 1.2 + propRng() * 0.7, cratePalette[Math.floor(propRng() * cratePalette.length)]);
        }
      } else if (kind < 0.75) {
        addPlatform(gx, gz, 3.2, 2.4, 0.45 + propRng() * 0.4);
        if (canPlaceProp(gx, gz - 3.2, 2)) addPlanter(gx, gz - 3.2);
      } else {
        addWall(gx, gz, 2.8, 0.8, 0.9 + propRng() * 0.3);
        if (canPlaceProp(gx + 3.0, gz + 1.0, 2)) addBench(gx + 3.0, gz + 1.0);
      }
    }
  }

  // 每条街的“路段中点”也放一组：例如 (60,0)、(0,60) 这种位置
  const addStreetProp = (x, z) => {
    const k = propRng();
    if (k < 0.4) addPlanter(x, z);
    else if (k < 0.65) addCrate(x, z, 1.1 + propRng() * 0.8, cratePalette[Math.floor(propRng() * cratePalette.length)]);
    else if (k < 0.82) addPlatform(x, z, 2.6, 2.0, 0.35 + propRng() * 0.4);
    else addBench(x, z);
  };
  // 用户点名的 (62.5,0,0.8) 附近：固定放一组，避免整段街心空着
  if (canPlaceProp(60, 0, 2.2)) {
    addPlanter(60, 0);
    if (canPlaceProp(63.2, 0, 2)) {
      addCrate(63.2, 0, 1.3, cratePalette[Math.floor(propRng() * cratePalette.length)]);
    }
  }
  for (let streetZ = -160; streetZ <= 160; streetZ += 40) {
    for (let x = -180; x <= 180; x += 40) {
      if (propRng() > 0.5) continue;
      if (!canPlaceProp(x, streetZ, 2.2)) continue;
      addStreetProp(x, streetZ);
    }
  }
  for (let streetX = -160; streetX <= 160; streetX += 40) {
    for (let z = -180; z <= 180; z += 40) {
      if (propRng() > 0.5) continue;
      if (!canPlaceProp(streetX, z, 2.2)) continue;
      addStreetProp(streetX, z);
    }
  }

  // 再随机撒少量长椅/花坛，避免路口布置过于规律
  for (let i = 0; i < 50; i++) {
    const x = -186 + propRng() * 372;
    const z = -186 + propRng() * 372;
    if (!canPlaceProp(x, z, 2.6)) continue;
    const kind = propRng();
    if (kind < 0.38) addPlanter(x, z);
    else if (kind < 0.64) addCrate(x, z, 1.1 + propRng() * 0.9, cratePalette[Math.floor(propRng() * cratePalette.length)]);
    else if (kind < 0.82) addPlatform(x, z, 2.8 + propRng() * 2, 2.2 + propRng() * 1.8, 0.35 + propRng() * 0.45);
    else addWall(x, z, 2.2 + propRng() * 1.4, 0.7, 0.8 + propRng() * 0.4);
  }

  const foliageGeo = new THREE.SphereGeometry(1, 8, 6);
  makeInstanced(planterItems, matPanel, { color: true });
  makeInstanced(foliageItems, matGreen, { geo: foliageGeo });
  makeInstanced(crateItems, matPanelWarm, { color: true });
  makeInstanced(platformItems, matDeck, { color: true });
  makeInstanced(wallItems, matPanel, { color: true });
  makeInstanced(benchItems, matDark);
  makeInstanced(pavilionItems, matPanelWarm, { cast: true, color: true });
  makeInstanced(pavilionGlassItems, matGlass);
  makeInstanced(pavilionRoofItems, matMetal, { color: true });

  // 原中央广场四周的随机环城高楼已删除；外环只保留低/中层街区，
  // 北区塔楼仍是唯一的高层建筑群，广场保持开阔。

  // ---------- 悬浮穿梭车 ----------
  const pods = [];
  for (let i = 0; i < 10; i++) {
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.5, 1.8, 4, 10), matPanel);
    body.rotation.z = Math.PI / 2;
    body.castShadow = true;
    g.add(body);
    const glow = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.16, 1.6), matCyan);
    g.add(glow);
    g.position.set((r() * 2 - 1) * 60, 18 + r() * 26, (r() * 2 - 1) * 60);
    g.rotation.y = r() * Math.PI * 2;
    root.add(g);
    pods.push({ g, speed: 6 + r() * 8, phase: r() * Math.PI * 2, y: g.position.y });
  }

  // ---------- 导视牌 ----------
  const signs = [
    ['SECTOR 04', 'PLAZA · LEVEL 2', [-6.4, 3.4, 12.6], 0],
    ['TRANSIT', 'SKYLINE LINE', [6.4, 3.4, 12.6], Math.PI],
    ['MED BAY', 'BAY 02', [-6.3, 3.2, 26], 0],
    ['ARMORY', 'RESTRICTED', [6.3, 3.2, 26], Math.PI],
  ];
  for (const [t, sub, pos, ry] of signs) {
    const tex = makeSignTex(t, sub);
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(2.6, 0.65),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true })
    );
    m.position.set(pos[0], pos[1], pos[2]);
    m.rotation.y = ry;
    root.add(m);
    // 背板
    const back = new THREE.Mesh(new THREE.BoxGeometry(2.7, 0.75, 0.08), matPanel);
    back.position.copy(m.position);
    back.rotation.y = ry;
    back.translateZ(-0.06);
    root.add(back);
  }

  // ---------- 路灯 ----------
  for (const [x, z] of [[-11, -2], [11, -2], [-11, 20], [11, 20], [0, 28], [0, -20]]) {
    add(new THREE.CylinderGeometry(0.09, 0.12, 6.4, 8), matMetal, [x, 3.2, z]);
    add(new THREE.BoxGeometry(1.5, 0.16, 0.5), matMetal, [x, 6.4, z]);
    const lamp = add(new THREE.BoxGeometry(1.3, 0.06, 0.36), matOrange, [x, 6.3, z], [0, 0, 0], false, false);
    lamp.material = new THREE.MeshBasicMaterial({ color: 0xffe3b0 });
  }

  // ---------- 数据 ----------
  const playerSpawn = new THREE.Vector3(0, 2.75, 7.2);
  const playerSpawnYaw = 0.0;

  let elapsed = 0;
  const update = (dt, camPos) => {
    elapsed += dt;
    for (const p of pods) {
      p.phase += dt * 0.12;
      p.g.position.x += Math.cos(p.phase * 2) * p.speed * dt;
      p.g.position.z += Math.sin(p.phase * 2) * p.speed * dt;
      if (Math.abs(p.g.position.x) > 70) p.g.position.x = -Math.sign(p.g.position.x) * 70;
      if (Math.abs(p.g.position.z) > 70) p.g.position.z = -Math.sign(p.g.position.z) * 70;
      p.g.position.y = p.y + Math.sin(elapsed * 0.6 + p.phase) * 0.4;
      p.g.rotation.y = Math.atan2(Math.cos(p.phase * 2), Math.sin(p.phase * 2));
    }
    railPod.position.x = Math.sin(elapsed * 0.2) * 52;
    railPod.position.y = 11.45 + Math.sin(elapsed * 1.4) * 0.06;
    if (camPos) {
      sky.position.copy(camPos);
      // 阴影相机跟着玩家走：扩建后的北区/远街区也能正常投影，不用把
      // 一张 2048 阴影图摊到 300m 范围里。
      sun.target.position.set(camPos.x, 0, camPos.z);
      sun.position.copy(sun.target.position).addScaledVector(sunDir, 120);
    }
  };

  // 只把高大的实体墙面加入射线/跑墙碰撞；装饰、玻璃、地面不加入，
  // 否则 500+ 个网格会让每帧 16 条跑墙射线非常慢。
  const addSolidMeshes = () => {
    root.updateMatrixWorld(true);
    root.traverse((o) => {
      if (!o.isMesh || !o.geometry || o.userData.noMeshCollider) return;
      if (o.material && o.material.transparent) return;
      o.geometry.computeBoundingBox();
      const bb = o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld);
      const sx = bb.max.x - bb.min.x;
      const sy = bb.max.y - bb.min.y;
      const sz = bb.max.z - bb.min.z;
      if (sy < 2.5 || Math.max(sx, sz) < 1.5) return;
      physics.addMeshCollider(o);
    });
  };
  addSolidMeshes();

  // ---------- 公开仓库现成资产（Kenney CC0）替换程序化占位 ----------
  loadKit().then((kit) => {
    if (!kit) return;
    // 程序化塔楼/远景楼的登记表。这两个数组以前根本不存在，
    // 下面的 forEach 一进回调就 ReferenceError（towerNodes is not defined），
    // 整个 then 回调被中断 → 后面的"Kenney 建筑替换 + 地面/树木重铺"从未生效，
    // 现在这套观感就是玩家一直在看的那套。这里显式登记为空表并提前返回，
    // 让"没接线"变成可读的意图，而不是靠一次异常把整段代码打死。
    // （真要启用建筑替换，得先把塔楼登记进 towerNodes/cityNodes，再删掉这个 return）
    const towerNodes = [];
    const cityNodes = [];
    if (!towerNodes.length) return;
    const buildingNames = ['building-small-a', 'building-small-b', 'building-small-c', 'building-small-d', 'building-garage'];
    const buildings = buildingNames.map((n) => kit[n]).filter(Boolean);

    // 主塔换成真实建筑模型
    if (buildings.length) {
      towerNodes.forEach(({ mesh, edge, t }, i) => {
        const m = cloneNoneSkeletal(buildings[i % buildings.length]);
        if (!m) return;
        fitTo(m, t.x, 0, t.z, t.sx, t.sy, t.sz, (i % 4) * (Math.PI / 2));
        root.add(m);
        mesh.visible = false;
        if (edge) edge.visible = false;
      });
      // 远景楼群也换成真实建筑模型，提升城市密度
      let replaced = 0;
      cityNodes.forEach(({ mesh, x, z, sx, sy, sz, rot }, i) => {
        if (i % 2) return;                       // 隔一个换，保留轮廓变化
        const m = cloneNoneSkeletal(buildings[(i + 2) % buildings.length]);
        if (!m) return;
        fitTo(m, x, 0, z, sx, sy, sz, rot);
        root.add(m);
        mesh.visible = false;
        replaced++;
      });
      window.__kitStats = { buildings: towerNodes.length + replaced, towers: towerNodes.length };
    }

    // 沿广场边缘的树
    const tree = kit['grass-trees'] || kit['grass-trees-tall'];
    if (tree) {
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2 + 0.12;
        const r = 11.5 + (i % 3) * 0.7;
        const m = cloneNoneSkeletal(tree);
        if (!m) continue;
        fitTo(m, Math.cos(a) * r, 0, Math.sin(a) * r, 3.2, 4.6 + (i % 2) * 1.4, 3.2, a);
        root.add(m);
      }
    }

    // 广场入口的喷泉
    const fountain = kit['pavement-fountain'];
    if (fountain) {
      const m = cloneNoneSkeletal(fountain);
      if (m) {
        fitTo(m, 0, 0, 15.5, 7, 2.2, 7, 0);
        root.add(m);
      }
    }

    // 低墙掩体（替换部分程序化箱子外观）
    const lowWall = kit['wall-low'];
    if (lowWall) {
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + 0.6;
        const r = 13.5;
        const m = cloneNoneSkeletal(lowWall);
        if (!m) continue;
        fitTo(m, Math.cos(a) * r, 0, Math.sin(a) * r, 3.4, 1.2, 1.0, a + Math.PI / 2);
        root.add(m);
      }
    }
    // kit 异步加载的高大网格也接入射线/跑墙碰撞
    addSolidMeshes();
  });

  return {
    root, floor, playerSpawn, playerSpawnYaw, spawnPoints, update,
    materials: { matPanel, matPanelWarm, matGlass, matMetal, matDark, matDeck, matGround },
    textures: { groundTex, panelTex, glassTex },
    lights: { sun, hemi, ambient },
    applyUnpackedTextures(t = {}) {
      const apply = (mat, tex, factor = 1) => {
        if (!tex) return;
        const prev = mat.map;
        tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
        if (prev) tex.repeat.copy(prev.repeat);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.needsUpdate = true;
        mat.map = tex;
        mat.needsUpdate = true;
      };
      if (t.building) apply(matPanel, t.building, 1);
      if (t.ground) apply(matGround, t.ground, 1);
    },
  };
}
