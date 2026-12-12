import * as THREE from 'three';
import { RENDER } from './config.js';
import { buildArena } from './maps/arena.js';
import { buildHarbor } from './maps/harbor.js';

/**
 * 无限城 2.0 // SKYLINE CONCOURSE（替换原版无限城）
 *
 * 视觉语言（完全延续原无限城风格）：
 *   暖白/浅灰建筑面板 + 大面积反光蓝玻璃幕墙 + 拉丝金属鳍片 + 青/暖橙简洁导视 +
 *   绿植花坛与镜面水景 + 黄昏金蓝天空 IBL + 柔和阴影 + 400m×400m 无缝环绕外环街区。
 *
 * 空间结构（4 层立体 + 四大差异化象限）：
 *   y =  0.0m  十字沥青主干道（贯通 ±200m）+ 镜面水景带 + 底层柱廊与滑铲道
 *   y =  2.5m  中央天际露台（四面 0.5m 宽阶梯）+ 南区叠水阶梯剧场（0→2.5→5→8m）
 *   y =  6.5~8 环城空中连廊闭环（x=±36 / z=±36，y=8.0m）+ 北轴双层通透玻璃跑墙厅
 *   y = 11~17m 四象限可上屋顶 + 东南科研双子楼 9m 跑墙峡谷 & 14m 连桥 + 十字双层磁悬浮轨（13.5 / 16.5m）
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
  tex.anisotropy = 4;
  return tex;
}

/** 白色建筑面板：接缝 + 细密分格 + 轻微建筑质感 */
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

/** 玻璃幕墙：晴空渐变 + 铝合金竖框 */
function makeGlassTex(seed = 5) {
  return canvasTex(256, 512, (ctx, w, h) => {
    const r = rng(seed);
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#c6ebff');
    g.addColorStop(0.45, '#8fc9e8');
    g.addColorStop(1, '#6fa9cf');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(255,255,255,0.58)';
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

/** 现代都市导视牌（支持浅底与深底两种样式） */
function makeSignTex(text, sub = '', { dark = false, accent = '#12a8cc' } = {}) {
  return canvasTex(512, 128, (ctx, w, h) => {
    ctx.fillStyle = dark ? '#0d1d2b' : '#f4f8fb';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = accent;
    ctx.fillRect(0, 0, 14, h);
    ctx.fillStyle = dark ? '#35d8ff' : '#12202c';
    ctx.font = 'bold 46px "Bahnschrift", "Consolas", sans-serif';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 38, sub ? h / 2 - 14 : h / 2);
    if (sub) {
      ctx.font = '20px "Consolas", monospace';
      ctx.fillStyle = dark ? '#ffb04a' : 'rgba(30,50,70,0.6)';
      ctx.fillText(sub, 40, h / 2 + 24);
    }
  });
}

function makeGroundTex() {
  return canvasTex(512, 512, (ctx, w, h) => {
    const r = rng(23);
    ctx.fillStyle = '#c5ccd5';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(150,162,176,0.85)';
    ctx.lineWidth = 2;
    for (let i = 0; i <= w; i += 128) {
      ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, h); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(w, i); ctx.stroke();
    }
    for (let i = 0; i < 4500; i++) {
      ctx.fillStyle = `rgba(${120 + r() * 80},${130 + r() * 80},${145 + r() * 70},${0.05 + r() * 0.1})`;
      ctx.fillRect(r() * w, r() * h, 2, 2);
    }
  }, { repeat: [42, 42] });
}

/** 程序化黄昏蓝天 IBL（保持原版明快反射） */
export function buildEnvironment(renderer) {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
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

/**
 * 无损静态合批：把场景中共享相同 (geometry, material, castShadow, receiveShadow, renderOrder)
 * 的静态网格合并为 InstancedMesh，画面像素完全一致，Draw Call 下降 90%+。
 */
function batchStaticMeshes(root, floor) {
  if (!root) return;
  root.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const buckets = new Map();
  const staticGroups = [];

  const walk = (node) => {
    if (node.userData && node.userData.dynamic) return;
    const kids = node.children;
    for (let i = 0; i < kids.length; i++) {
      const c = kids[i];
      if (c.userData && c.userData.dynamic) continue;
      if (c.isMesh && !c.isInstancedMesh && !c.isSkinnedMesh && c !== floor
          && c.geometry && c.geometry.isBufferGeometry
          && c.material && !Array.isArray(c.material)) {
        const key = `${c.geometry.uuid}|${c.material.uuid}|${c.castShadow ? 1 : 0}|${c.receiveShadow ? 1 : 0}|${c.renderOrder}`;
        let list = buckets.get(key);
        if (!list) { list = []; buckets.set(key, list); }
        list.push(c);
      } else if (c.children && c.children.length) {
        staticGroups.push(c);
        walk(c);
      }
    }
  };
  walk(root);

  const localM = new THREE.Matrix4();
  for (const list of buckets.values()) {
    if (list.length < 2) {
      list[0].matrixAutoUpdate = false;
      list[0].updateMatrix();
      continue;
    }
    const first = list[0];
    const inst = new THREE.InstancedMesh(first.geometry, first.material, list.length);
    inst.castShadow = first.castShadow;
    inst.receiveShadow = first.receiveShadow;
    inst.renderOrder = first.renderOrder;
    for (let i = 0; i < list.length; i++) {
      const m = list[i];
      localM.multiplyMatrices(invRoot, m.matrixWorld);
      inst.setMatrixAt(i, localM);
      if (m.parent) m.parent.remove(m);
    }
    inst.instanceMatrix.needsUpdate = true;
    inst.computeBoundingBox();
    inst.computeBoundingSphere();
    inst.matrixAutoUpdate = false;
    inst.updateMatrix();
    root.add(inst);
  }
  // 清理已合批清空的静态 Group 外壳，减少每帧场景遍历节点数
  for (let i = staticGroups.length - 1; i >= 0; i--) {
    const g = staticGroups[i];
    if (g.children.length === 0 && g.parent) g.parent.remove(g);
  }
}

function finalizeWorld(w) {
  if (w && w.root) batchStaticMeshes(w.root, w.floor);
  return w;
}

export function buildWorld(scene, physics, renderer, selectedMap = 'city') {
  // 地图选择优先级：URL 参数（?mp= / ?map=）> 自动化自检默认城市场景 > 设置持久化地图。
  //   ?mp=1 / ?map=city   → 无限城 2.0（天际中枢）
  //   ?mp=2 / ?map=arena  → 晴空八人竞技场（SOLARIS ARENA）
  //   ?mp=3 / ?map=harbor → 雨夜港湾（NEON HARBOR // PIER-09）
  const q = (typeof location !== 'undefined') ? new URLSearchParams(location.search) : null;
  // 模式以 sessionStorage 为准：URL 保持干净（永远只有域名），
  // 这样玩家随时能回到「单人 / 联机」选择界面，不会被一个记在历史里的
  // ?solo 卡死在单人模式里。
  // localStorage 与 sessionStorage 双读：入口层双写，这里任取一个即可
  const readStore = (k) => {
    try { const v = localStorage.getItem(k); if (v != null) return v; } catch { /* ignore */ }
    try { return sessionStorage.getItem(k); } catch { /* ignore */ }
    return null;
  };
  const ssMode = readStore('mp.mode');
  const ssMap = readStore('mp.map');
  const hasMp = !!(q && q.has('mp')) || ssMode === 'mp';
  const mpVal = q ? q.get('mp') : null;
  const mapParam = q ? q.get('map') : null;
  const isSelfTest = q ? q.has('selftest') : false;
  // 联机模式绝不读单机 settings.map，且优先服从大厅房间写入的 mp.map（防止残留 ?map= 锁死切图）
  let mapId = hasMp ? 'city' : (selectedMap || 'city');
  if (mpVal === '3') mapId = 'harbor';
  else if (mpVal === '2') mapId = 'arena';
  else if (mpVal === '1') mapId = 'city';
  else if (hasMp && ssMap) mapId = ssMap;
  else if (!hasMp && mapParam === 'harbor') mapId = 'harbor';
  else if (!hasMp && mapParam === 'arena') mapId = 'arena';
  else if (!hasMp && mapParam === 'city') mapId = 'city';
  else if (isSelfTest) mapId = 'city';

  if (mapId === 'harbor') return finalizeWorld(buildHarbor(scene, physics, renderer));
  if (mapId === 'arena') return finalizeWorld(buildArena(scene, physics, renderer));

  // ---------------- 无限城 2.0 // SKYLINE CONCOURSE ----------------
  const root = new THREE.Group();
  root.name = 'world';
  scene.add(root);

  physics.legacy = true;    // 轴对齐 AABB 碰撞 + 自由跑墙，与 NEON//DIVE 动量手感完全一致
  physics.stepUp = 0.55;    // 0.5m 级大台阶顺滑抬脚
  // 400×400m 无缝周期环绕
  physics.wrap = { minX: -200, maxX: 200, minZ: -200, maxZ: 200, sizeX: 400, sizeZ: 400 };

  scene.background = new THREE.Color(0xd9e9f6);
  scene.fog = new THREE.FogExp2(0xcfdeea, RENDER.fogDensity * 0.8);

  // ---------- 黄昏明快天空 ----------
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
    scene.environmentIntensity = 0.58;
  }

  // ---------- 光照（与原版一致的暖阳+天光+冷补光） ----------
  const sunDir = new THREE.Vector3(0.45, 0.62, -0.7).normalize();
  const sun = new THREE.DirectionalLight(0xfff2de, 2.15);
  sun.position.copy(sunDir).multiplyScalar(130);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -75;
  sun.shadow.camera.right = 75;
  sun.shadow.camera.top = 75;
  sun.shadow.camera.bottom = -75;
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 280;
  sun.shadow.bias = -0.0008;
  sun.shadow.normalBias = 0.03;
  scene.add(sun);
  scene.add(sun.target);

  const hemi = new THREE.HemisphereLight(0xcfe6ff, 0x8f98a2, 0.84);
  scene.add(hemi);
  const ambient = new THREE.AmbientLight(0xdfeaf5, 0.28);
  scene.add(ambient);

  const fill1 = new THREE.DirectionalLight(0xbfd9ff, 0.92);
  fill1.position.set(-45, 32, 45);
  scene.add(fill1);

  // ---------- 材质（延续无限城视觉语言） ----------
  const panelTex = makePanelTex(11);
  const glassTex = makeGlassTex(5);
  const groundTex = makeGroundTex();

  const matPanel = new THREE.MeshStandardMaterial({
    color: 0xd4c8b8, map: panelTex, roughness: 0.64, metalness: 0.1,
  });
  const matPanelWarm = new THREE.MeshStandardMaterial({
    color: 0xf4ede0, map: panelTex, roughness: 0.68, metalness: 0.08,
  });
  const matGlass = new THREE.MeshStandardMaterial({
    color: 0xbfe4f7, map: glassTex, roughness: 0.12, metalness: 0.85,
    transparent: true, opacity: 0.90, envMapIntensity: 1.15,
  });
  const matMetal = new THREE.MeshStandardMaterial({
    color: 0xb3bcc8, roughness: 0.34, metalness: 0.88, envMapIntensity: 0.9,
  });
  const matDark = new THREE.MeshStandardMaterial({
    color: 0x4e5764, roughness: 0.55, metalness: 0.6,
  });
  const matDeck = new THREE.MeshStandardMaterial({
    color: 0xc2cbd5, roughness: 0.72, metalness: 0.14,
  });
  const matAsphalt = new THREE.MeshStandardMaterial({
    color: 0x555e6a, roughness: 0.92, metalness: 0.06,
  });
  const matCyan = new THREE.MeshStandardMaterial({
    color: 0x0b3946, emissive: new THREE.Color(C.cyan), emissiveIntensity: 1.5, roughness: 0.3,
  });
  const matOrange = new THREE.MeshStandardMaterial({
    color: 0x3a2408, emissive: new THREE.Color(C.orange), emissiveIntensity: 1.25, roughness: 0.35,
  });
  const matGreen = new THREE.MeshStandardMaterial({ color: C.green, roughness: 0.88, metalness: 0 });
  const matWater = new THREE.MeshStandardMaterial({
    color: 0x7fd4ee, roughness: 0.08, metalness: 0.92, envMapIntensity: 1.4,
  });
  const matPaint = new THREE.MeshBasicMaterial({
    color: 0xdaf4ff, transparent: true, opacity: 0.52, depthWrite: false,
  });
  const matGround = new THREE.MeshStandardMaterial({
    color: 0xc4ae90, map: groundTex, roughness: 0.85, metalness: 0.06,
  });

  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  const foliageGeo = new THREE.SphereGeometry(1, 10, 8);
  const colCylGeo = new THREE.CylinderGeometry(1, 1, 1, 12);

  /** 实体块：视觉与 AABB 1:1 严格对齐 */
  const solid = (x, y, z, sx, sy, sz, mat, opts = {}) => {
    const m = new THREE.Mesh(unitBox, mat);
    m.position.set(x, y, z);
    m.scale.set(sx, sy, sz);
    m.castShadow = opts.cast !== false;
    m.receiveShadow = opts.receive !== false;
    root.add(m);
    if (opts.collide !== false) {
      physics.addBox(x, y, z, sx, sy, sz, opts.tag || 'solid', opts.material || 'panel');
    }
    return m;
  };

  /** 纯视觉装饰条/面板（无碰撞） */
  const decor = (x, y, z, sx, sy, sz, mat, cast = false, recv = false) => {
    const m = new THREE.Mesh(unitBox, mat);
    m.position.set(x, y, z);
    m.scale.set(sx, sy, sz);
    m.castShadow = cast;
    m.receiveShadow = recv;
    root.add(m);
    return m;
  };

  /** 现代建筑大台阶：每级 ≤ 0.48m（完美匹配 stepUp = 0.55） */
  const stairs = (startX, startZ, baseY, topY, width, runTotal, dirX, dirZ, mat = matDeck) => {
    const rise = topY - baseY;
    const steps = Math.max(2, Math.ceil(rise / 0.48));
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
      solid(cx, baseY + h / 2, cz, sx, h, sz, mat, { tag: 'stair', material: 'panel' });
    }
    const ex = startX + dirX * (runTotal - 0.1);
    const ez = startZ + dirZ * (runTotal - 0.1);
    decor(ex, topY + 0.03, ez, alongX ? 0.14 : width, 0.05, alongX ? width : 0.14, matCyan);
  };

  /** 都市绿植树池（可当低掩体） */
  const planter = (x, baseY, z, sx = 2.6, sz = 1.6, treeR = 0.72, collide = true) => {
    solid(x, baseY + 0.28, z, sx, 0.56, sz, matPanelWarm, { collide, material: 'panel' });
    const leaf1 = new THREE.Mesh(foliageGeo, matGreen);
    leaf1.position.set(x, baseY + 0.56 + treeR * 0.75, z);
    leaf1.scale.setScalar(treeR);
    leaf1.castShadow = true;
    root.add(leaf1);
    if (sx > 2.2 || sz > 2.2) {
      const leaf2 = new THREE.Mesh(foliageGeo, matGreen);
      leaf2.position.set(x + (sx > sz ? 0.65 : 0.2), baseY + 0.56 + treeR * 0.62, z + (sz >= sx ? 0.65 : 0.2));
      leaf2.scale.setScalar(treeR * 0.76);
      leaf2.castShadow = true;
      root.add(leaf2);
    }
  };

  /** 现代导视灯牌（带金属背板与底灯带） */
  const addSign = (text, sub, x, y, z, rotY, w = 5.2, h = 1.3, opts = {}) => {
    const tex = makeSignTex(text, sub, opts);
    const sign = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ map: tex }),
    );
    sign.position.set(x, y, z);
    sign.rotation.y = rotY;
    root.add(sign);
    const back = new THREE.Mesh(unitBox, opts.dark ? matDark : matPanel);
    back.scale.set(w + 0.16, h + 0.16, 0.12);
    back.position.set(x, y, z);
    back.rotation.y = rotY;
    back.translateZ(-0.08);
    root.add(back);
  };

  /** 现代科技塔楼（暖白面板 + 四面反光玻璃 + 竖向金属鳍片 + 顶冠灯带） */
  const buildTower = (x, z, sx, sz, sy, opts = {}) => {
    const { warm = false, glass = true, fins = true, collider = true, roof = true, y = 0 } = opts;
    const g = new THREE.Group();
    g.position.set(x, y, z);
    root.add(g);

    const body = new THREE.Mesh(unitBox, warm ? matPanelWarm : matPanel);
    body.scale.set(sx, sy, sz);
    body.position.y = sy / 2;
    body.castShadow = true;
    body.receiveShadow = true;
    g.add(body);

    if (glass) {
      const gh = sy * 0.74;
      for (const zz of [sz / 2 + 0.06, -sz / 2 - 0.06]) {
        const gm = new THREE.Mesh(unitBox, matGlass);
        gm.scale.set(sx * 0.92, gh, 0.24);
        gm.position.set(0, sy * 0.54, zz);
        g.add(gm);
      }
      for (const xx of [sx / 2 + 0.06, -sx / 2 - 0.06]) {
        const gm = new THREE.Mesh(unitBox, matGlass);
        gm.scale.set(0.24, gh, sz * 0.92);
        gm.position.set(xx, sy * 0.54, 0);
        g.add(gm);
      }
    }
    if (fins) {
      const n = Math.max(3, Math.floor(sx / 3.8));
      for (let i = 0; i < n; i++) {
        const fx = -sx / 2 + (i + 0.5) * (sx / n);
        const fin = new THREE.Mesh(unitBox, matMetal);
        fin.scale.set(0.28, sy * 0.9, 0.48);
        fin.position.set(fx, sy * 0.5, sz / 2 + 0.24);
        g.add(fin);
      }
    }
    if (roof) {
      const crown = new THREE.Mesh(unitBox, matMetal);
      crown.scale.set(sx * 0.56, 2.6, sz * 0.56);
      crown.position.y = sy + 1.3;
      crown.castShadow = true;
      g.add(crown);
    }
    const trim = new THREE.Mesh(unitBox, sy > 52 ? matOrange : matCyan);
    trim.scale.set(sx * 1.015, 0.24, sz * 1.015);
    trim.position.y = sy - 0.7;
    g.add(trim);
    for (let yy = 12; yy < sy - 8; yy += 16) {
      const ledge = new THREE.Mesh(unitBox, matMetal);
      ledge.scale.set(sx * 1.03, 0.22, sz * 1.03);
      ledge.position.y = yy;
      g.add(ledge);
    }
    if (collider) physics.addBox(x, y + sy / 2, z, sx, sy, sz, 'solid', 'panel');
    return g;
  };

  // ========================================================================
  // 1. 地面 + 贯通 ±200m 十字景观大道 + 镜面水景带
  // ========================================================================
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(1200, 1200), matGround);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  root.add(floor);
  physics.addBox(0, -1, 0, 420, 2, 420, 'floor', 'concrete');

  // 中央广场浅色铺装基盘（66×66m）
  decor(0, 0.014, 0, 68, 0.028, 68, matDeck, false, true);

  // 贯通全图的十字现代沥青主干道（南北 x∈[-9,9] 拆成南北段，东西 z∈[-9,9] 拆成东西段，避开共面 z-fighting）
  decor(0, 0.018, 108, 18, 0.03, 184, matAsphalt, false, true);
  decor(0, 0.018, -108, 18, 0.03, 184, matAsphalt, false, true);
  decor(-117, 0.020, 0, 166, 0.03, 18, matAsphalt, false, true);
  decor(117, 0.020, 0, 166, 0.03, 18, matAsphalt, false, true);

  // 车道中心虚线与青色路缘导视线
  for (let z = 40; z <= 192; z += 9) decor(0, 0.038, z, 0.26, 0.01, 3.6, matPaint);
  for (let z = -52; z >= -192; z -= 9) decor(0, 0.038, z, 0.26, 0.01, 3.6, matPaint);
  for (let x = 40; x <= 192; x += 9) decor(x, 0.04, 0, 3.6, 0.01, 0.26, matPaint);
  for (let x = -40; x >= -192; x -= 9) decor(x, 0.04, 0, 3.6, 0.01, 0.26, matPaint);
  for (const s of [-1, 1]) {
    decor(s * 9.2, 0.04, 118, 0.14, 0.02, 164, matCyan);
    decor(s * 9.2, 0.04, -118, 0.14, 0.02, 164, matOrange);
    decor(118, 0.04, s * 9.2, 164, 0.02, 0.14, matCyan);
    decor(-118, 0.04, s * 9.2, 164, 0.02, 0.14, matCyan);
  }

  // 中央广场镜面水景浅池（纯视觉高反光水带，增添现代科技园区通透感）
  for (const sx of [-1, 1]) {
    decor(sx * 16.5, 0.04, 0, 4.2, 0.04, 15.0, matWater);
    decor(sx * 16.5, 0.06, -7.6, 4.5, 0.08, 0.22, matPanelWarm);
    decor(sx * 16.5, 0.06, 7.6, 4.5, 0.08, 0.22, matPanelWarm);
  }

  // ========================================================================
  // 2. 中央天际露台（y = 2.5m，兼容 selftest 射击/起跳点）
  // ========================================================================
  // 主平台：x ∈ [-11, 11], z ∈ [-10, 8]，顶面 y = 2.5m
  solid(0, 1.25, -1, 22, 2.5, 18, matPanelWarm, { material: 'panel' });
  // 平台顶部青/橙双色同心起降标环
  const ring1 = new THREE.Mesh(
    new THREE.RingGeometry(5.6, 5.82, 64),
    new THREE.MeshBasicMaterial({ color: C.cyan, transparent: true, opacity: 0.85, side: THREE.DoubleSide }),
  );
  ring1.rotation.x = -Math.PI / 2;
  ring1.position.set(0, 2.52, -1);
  root.add(ring1);
  const ring2 = new THREE.Mesh(
    new THREE.RingGeometry(2.1, 2.24, 48),
    new THREE.MeshBasicMaterial({ color: C.orange, transparent: true, opacity: 0.8, side: THREE.DoubleSide }),
  );
  ring2.rotation.x = -Math.PI / 2;
  ring2.position.set(0, 2.52, -1);
  root.add(ring2);
  // 露台边缘导视线
  decor(0, 2.53, 7.95, 21.8, 0.05, 0.16, matCyan);
  decor(0, 2.53, -9.95, 21.8, 0.05, 0.16, matOrange);

  // 四面顺滑大台阶（每级 0.42m，冲刺直接上台）
  stairs(0, 12.6, 0, 2.5, 7.4, 4.6, 0, -1, matDeck);       // 北阶梯（12.6 → 8.0）
  stairs(0, -14.6, 0, 2.5, 7.4, 4.6, 0, 1, matDeck);       // 南阶梯（-14.6 → -10.0）
  stairs(-15.6, -1, 0, 2.5, 6.2, 4.6, 1, 0, matDeck);      // 西阶梯（-15.6 → -11.0）
  stairs(15.6, -1, 0, 2.5, 6.2, 4.6, -1, 0, matDeck);      // 东阶梯（15.6 → 11.0）

  // 露台左右两侧低矮玻璃+白板掩体（留空中心 x∈[-6,6] 保持视线通透与测试点无遮挡）
  for (const sx of [-1, 1]) {
    solid(sx * 7.8, 3.1, -1, 0.7, 1.2, 5.2, matPanel, { material: 'panel' });
    decor(sx * 7.8, 3.74, -1, 0.72, 0.08, 5.2, matCyan);
  }

  // ========================================================================
  // 3. 北轴双层通透玻璃跑墙厅（x = ±6.6, z ∈ [8..36]，兼容 selftest 跑墙点）
  // ========================================================================
  // 保留内壁 x = ±6.2 连续 12m 高玻璃幕墙面，方便连段跑墙；中段下方留侧拱门，避免死胡同
  for (const sx of [-1, 1]) {
    const wx = sx * 6.6;
    // 连续上部幕墙（y = 4.2..12.0，z ∈ [8..36]，总长 28m）
    solid(wx, 8.1, 22, 0.8, 7.8, 28, matPanel, { material: 'panel' });
    // 南段落地实墙（z ∈ [8..19]，确保 selftest x=5.7, y=6, z=10 贴墙必中）
    solid(wx, 2.1, 13.5, 0.8, 4.2, 11, matPanel, { material: 'panel' });
    // 北段落地实墙（z ∈ [27..36]，中段 z ∈ [19..27] 留 8m 宽侧向通透拱门连东西象限！）
    solid(wx, 2.1, 31.5, 0.8, 4.2, 9, matPanel, { material: 'panel' });

    // 玻璃条带与顶部青光导视线
    for (let i = 0; i < 4; i++) {
      decor(sx * 6.16, 4.8 + i * 2.0, 22, 0.1, 1.45, 26.8, matGlass);
    }
    decor(sx * 6.12, 11.6, 22, 0.12, 0.12, 27.6, matCyan);

    // 跑墙厅外侧 6.5m 观景外廊（可站立/架枪/衔接到环城空中连廊）
    solid(sx * 9.2, 6.25, 22, 4.4, 0.5, 26, matDeck, { material: 'panel' });
    decor(sx * 11.35, 6.54, 22, 0.12, 0.08, 25.8, matCyan);
    solid(sx * 11.3, 7.1, 22, 0.16, 1.1, 25.6, matGlass, { material: 'panel', cast: false });
  }
  // 跑墙厅北端高挑门楣过梁（y = 10..12.4，底部完全敞开）
  solid(0, 11.2, 35.6, 14.0, 2.4, 1.0, matPanelWarm, { material: 'panel' });
  addSign('SKYLINE CONCOURSE', 'NORTH ATRIUM · LEVEL 02', 0, 11.2, 35.0, Math.PI, 7.2, 1.6, { dark: true });

  // ========================================================================
  // 4. 南区叠水阶梯剧场（z ∈ [-16, -46]，阶梯式高速下坡滑铲与跑墙护墙）
  // ========================================================================
  // 三级递增露台：z=-22 (y=2.4)、z=-30 (y=4.8)、z=-39 (y=7.6 → 接入环城空中连廊！)
  solid(0, 1.2, -23, 18, 2.4, 6, matPanelWarm, { material: 'panel' });
  stairs(0, -15.4, 0, 2.4, 12, 4.6, 0, -1, matDeck);
  solid(0, 2.4, -31.5, 20, 4.8, 6, matPanelWarm, { material: 'panel' });
  stairs(0, -26.0, 2.4, 4.8, 12, 2.5, 0, -1, matDeck);
  solid(0, 3.9, -40.5, 24, 7.8, 7, matPanel, { material: 'panel' });
  stairs(0, -34.5, 4.8, 7.8, 12, 2.5, 0, -1, matDeck);
  // 南剧场左右两侧镜面跌水护墙（顺滑跑墙面）
  for (const sx of [-1, 1]) {
    solid(sx * 11.5, 4.2, -31, 1.0, 8.4, 24, matPanel, { material: 'panel' });
    decor(sx * 10.95, 5.2, -31, 0.12, 4.2, 22, matGlass);
    decor(sx * 10.92, 8.2, -31, 0.14, 0.12, 23.6, matOrange);
  }
  // 南剧场后方（z=-44→-56）落回地面主大道的宽大下坡台阶
  stairs(0, -56.0, 0, 7.8, 12, 12.0, 0, 1, matDeck);

  // ========================================================================
  // 5. 环城空中连廊闭环（y = 8.0m，x = ±36 & z = ±36，贯穿四象限）
  // ========================================================================
  const SKY_R = 36;
  const SKY_Y = 8.0;
  const SKY_W = 4.6;
  const buildSkywalkSegment = (x, z, sx, sz, alongX, gap = null) => {
    solid(x, SKY_Y - 0.35, z, sx, 0.7, sz, matPanelWarm, { material: 'panel' });
    // 两侧低矮玻璃护栏（高 1.05m，架枪有掩体且视野全通透；楼梯接入口自动留通口）
    const addRail = (rx, rz, rsx, rsz) => {
      solid(rx, SKY_Y + 0.52, rz, rsx, 1.05, rsz, matGlass, { cast: false });
      decor(rx, SKY_Y + 1.08, rz, alongX ? rsx : 0.18, 0.09, alongX ? 0.18 : rsz, matCyan);
    };
    if (alongX) {
      for (const s of [-1, 1]) {
        const rz = z + s * (sz / 2 - 0.08);
        if (gap && gap.side === s) {
          const minX = x - sx / 2, maxX = x + sx / 2;
          const g1 = gap.at - gap.w / 2, g2 = gap.at + gap.w / 2;
          if (g1 > minX + 0.5) addRail((minX + g1) / 2, rz, g1 - minX, 0.14);
          if (maxX > g2 + 0.5) addRail((g2 + maxX) / 2, rz, maxX - g2, 0.14);
        } else {
          addRail(x, rz, sx, 0.14);
        }
      }
    } else {
      for (const s of [-1, 1]) {
        const rx = x + s * (sx / 2 - 0.08);
        if (gap && gap.side === s) {
          const minZ = z - sz / 2, maxZ = z + sz / 2;
          const g1 = gap.at - gap.w / 2, g2 = gap.at + gap.w / 2;
          if (g1 > minZ + 0.5) addRail(rx, (minZ + g1) / 2, 0.14, g1 - minZ);
          if (maxZ > g2 + 0.5) addRail(rx, (g2 + maxZ) / 2, 0.14, maxZ - g2);
        } else {
          addRail(rx, z, 0.14, sz);
        }
      }
    }
  };
  // 北段连廊（跨越北主干道，东西长 76m）
  buildSkywalkSegment(0, SKY_R, SKY_R * 2 + SKY_W, SKY_W, true);
  // 南段连廊（与南区叠水剧场顶层齐平，左右各伸向西南/东南象限）
  buildSkywalkSegment(-25, -SKY_R, 26, SKY_W, true);
  buildSkywalkSegment(25, -SKY_R, 26, SKY_W, true);
  // 西段与东段连廊（跨越东西主干道，南北长 76m；内侧楼梯口自动留 4.6m 通口）
  buildSkywalkSegment(-SKY_R, 0, SKY_W, SKY_R * 2 + SKY_W, false, { side: 1, at: -13, w: 4.6 });
  buildSkywalkSegment(SKY_R, 0, SKY_W, SKY_R * 2 + SKY_W, false, { side: -1, at: 13, w: 4.6 });

  // 连廊支撑金属立柱（清晰结构支撑，不挡主干道）
  for (const [px, pz] of [
    [-36, -36], [36, -36], [-36, 36], [36, 36],
    [-16, 36], [16, 36], [-36, -14], [-36, 14], [36, -14], [36, 14],
  ]) {
    const col = new THREE.Mesh(colCylGeo, matMetal);
    col.scale.set(0.45, SKY_Y - 0.7, 0.45);
    col.position.set(px, (SKY_Y - 0.7) / 2, pz);
    col.castShadow = true;
    root.add(col);
    physics.addBox(px, (SKY_Y - 0.7) / 2, pz, 0.9, SKY_Y - 0.7, 0.9, 'solid', 'metal');
  }
  // 东/西连廊外挂平行登廊宽阶梯（避开连廊正下方，保证净空，并在接入处留通口）
  solid(-31.5, SKY_Y - 0.35, -13.0, 4.4, 0.7, 4.4, matDeck, { material: 'panel' });
  stairs(-31.5, -24.5, 0, SKY_Y, 3.8, 9.3, 0, 1, matDeck);
  solid(31.5, SKY_Y - 0.35, 13.0, 4.4, 0.7, 4.4, matDeck, { material: 'panel' });
  stairs(31.5, 24.5, 0, SKY_Y, 3.8, 9.3, 0, -1, matDeck);

  // ========================================================================
  // 6. 四大差异化象限建筑群（可进、可登顶、支持 Alter 穿越门穿墙/穿层）
  // ========================================================================

  // ---- (A) 西北象限：光棱商业中庭 PRISM ATRIUM (x ∈ [-58, -20], z ∈ [16, 54]) ----
  {
    // 一层开放柱廊（y = 0..5.6）+ 二层露台顶板（y = 6.0m）
    solid(-46, 5.7, 46, 24, 0.6, 18, matPanelWarm, { material: 'panel' });
    // 4 根厚混凝土承重墙墩（厚 2.4m，适合 Alter 穿越门与近战绕柱）
    for (const dx of [-9.5, 0, 9.5]) {
      solid(-46 + dx, 2.7, 39.5, 2.4, 5.4, 3.2, matPanel, { material: 'panel' });
      solid(-46 + dx, 2.7, 52.5, 2.4, 5.4, 3.2, matPanel, { material: 'panel' });
    }
    // 顶层玻璃天窗塔体（y = 6.0..11.6m，可上顶）
    solid(-48, 8.8, 48, 14, 5.6, 11, matPanel, { material: 'panel' });
    decor(-48, 8.8, 42.4, 13.2, 4.4, 0.2, matGlass);
    decor(-48, 8.8, 53.6, 13.2, 4.4, 0.2, matGlass);
    decor(-48, 11.64, 48, 14.2, 0.14, 11.2, matCyan);
    // 阶梯连到二层露台与屋顶（从外侧起跑，无顶板压头）
    stairs(-25.5, 46, 0, 6.0, 4.2, 8.5, -1, 0, matDeck);
    stairs(-41, 41.2, 6.0, 11.6, 3.2, 7.5, -1, 0, matDeck);
    solid(-50.2, 11.35, 41.2, 3.4, 0.5, 3.2, matDeck, { material: 'panel' });
    // 联接环城连廊（x=-36, z=36）的短桥
    solid(-36, 7.65, 41.5, 4.4, 0.7, 9.0, matDeck, { material: 'panel' });
    addSign('PRISM ATRIUM', 'NW COMMERCIAL GALLERY', -46, 7.2, 36.9, Math.PI, 6.0, 1.4, { dark: false });
  }

  // ---- (B) 东北象限：中枢换乘枢纽 TRANSIT HUB (x ∈ [20, 58], z ∈ [16, 56]) ----
  {
    // 宽大候车夹层（y = 7.6m，与环城连廊无缝衔接）
    solid(46, 7.3, 46, 22, 0.6, 20, matPanel, { material: 'panel' });
    // 底层开阔换乘大厅承重柱
    for (const [cx, cz] of [[38, 39], [54, 39], [38, 53], [54, 53]]) {
      solid(cx, 3.5, cz, 2.6, 7.0, 2.6, matPanelWarm, { material: 'panel' });
      decor(cx, 6.4, cz - 1.35, 2.5, 0.14, 0.1, matCyan);
    }
    // 顶部磁悬浮站台层（y = 13.5m，直通东西高架磁悬浮轨 z = 62！）
    solid(48, 13.2, 54, 18, 0.6, 12, matMetal, { material: 'metal' });
    decor(48, 13.56, 48.1, 17.8, 0.1, 0.16, matOrange);
    // 支撑与登站台大阶梯（7.6 → 13.5m，精准贴齐 z=48 站台前沿）
    solid(55.5, 10.2, 54, 2.2, 5.4, 10, matPanel, { material: 'panel' });
    stairs(42, 39, 7.6, 13.5, 4.0, 9.0, 0, 1, matDeck);
    // 接驳桥连向东西磁悬浮轨（z=62）
    solid(48, 13.2, 60.5, 8.0, 0.6, 3.6, matMetal, { material: 'metal' });
    // 底层上夹层宽梯（从开放中庭 x=24.5 升至 x=35）
    stairs(24.5, 46, 0, 7.6, 4.2, 10.5, 1, 0, matDeck);
    addSign('TRANSIT HUB', 'MAGLEV EXPRESS · L3', 46, 9.2, 35.9, Math.PI, 6.2, 1.45, { dark: true, accent: '#ffb04a' });
  }

  // ---- (C) 西南象限：生态阶梯花园 ECO TERRACE (x ∈ [-58, -20], z ∈ [-56, -18]) ----
  {
    // 三层叠落白色生态花园平台（3.0m / 6.0m / 9.2m）
    solid(-44, 1.5, -28, 22, 3.0, 14, matPanelWarm, { material: 'panel' });
    solid(-48, 3.0, -42, 20, 6.0, 14, matPanelWarm, { material: 'panel' });
    solid(-52, 4.6, -53, 14, 9.2, 10, matPanel, { material: 'panel' });
    decor(-44, 3.04, -21.1, 21.6, 0.08, 0.16, matCyan);
    decor(-48, 6.04, -35.1, 19.6, 0.08, 0.16, matCyan);
    decor(-52, 9.24, -48.1, 13.6, 0.08, 0.16, matOrange);
    // 层间宽台阶
    stairs(-44, -16.5, 0, 3.0, 6.0, 4.5, 0, -1, matDeck);
    stairs(-44, -30.0, 3.0, 6.0, 5.2, 5.0, 0, -1, matDeck);
    stairs(-48, -43.5, 6.0, 9.2, 4.6, 4.5, 0, -1, matDeck);
    // 花园水景与绿植掩体
    decor(-48, 6.04, -42, 8.0, 0.05, 4.0, matWater);
    planter(-38, 3.0, -27, 2.8, 1.6, 0.85);
    planter(-50, 3.0, -27, 2.8, 1.6, 0.85);
    planter(-42, 6.0, -42, 2.4, 2.4, 0.9);
    planter(-54, 6.0, -42, 2.4, 2.4, 0.9);
    // 接驳环城连廊（x=-36, z=-36）
    solid(-37.5, 7.65, -36, 5.0, 0.7, 4.6, matDeck, { material: 'panel' });
    stairs(-43.2, -36, 6.0, 8.0, 3.6, 3.2, 1, 0, matDeck);
    addSign('ECO TERRACE', 'SW BOTANICAL DECK', -44, 4.6, -20.9, 0, 5.8, 1.35, { dark: false, accent: '#6fbf73' });
  }

  // ---- (D) 东南象限：科研双子塔基座 APEX LABS (x ∈ [22, 58], z ∈ [-56, -18]) ----
  {
    // 两栋平行玻璃科研楼（x = 34 与 x = 51，中间留出 9m 宽垂直跑墙大峡谷！）
    buildTower(33, -44, 10, 22, 17, { warm: true, glass: true, fins: true, roof: false });
    buildTower(52, -44, 10, 22, 19, { warm: false, glass: true, fins: true, roof: false });
    // 14m 高空全玻璃天桥连接双子塔（绝佳中远狙击点 + 钩锁荡线目标）
    solid(42.5, 13.7, -44, 11.0, 0.6, 5.2, matMetal, { material: 'metal' });
    for (const sz of [-1, 1]) {
      solid(42.5, 14.55, -44 + sz * 2.5, 11.0, 1.1, 0.14, matGlass, { cast: false });
      decor(42.5, 15.14, -44 + sz * 2.5, 11.0, 0.1, 0.18, matOrange);
    }
    // 峡谷登桥梯（从东连廊 y=8 → 接驳台 → 沿 x=42.5 峡谷升至 14m 连桥 → 侧梯登 17m 塔顶，零穿模）
    solid(40.5, 7.65, -33.5, 8.8, 0.7, 5.0, matDeck, { material: 'panel' });
    stairs(42.5, -33.0, 8.0, 14.0, 3.6, 8.4, 0, -1, matDeck);
    stairs(42.6, -48.6, 14.0, 17.0, 3.2, 4.6, -1, 0, matDeck);
    solid(42.6, 13.7, -48.6, 3.6, 0.6, 4.0, matDeck, { material: 'panel' });
    addSign('APEX LABS', 'SE R&D TWIN TOWERS', 33, 10.6, -32.9, 0, 5.8, 1.35, { dark: true, accent: '#35d8ff' });
  }

  // ========================================================================
  // 7. 十字双层高架磁悬浮轨（可站立狙击道 + 两条动态穿梭舱）
  // ========================================================================
  // 轨道 1：东西快线（z = 62, y = 13.5m, 长 220m）
  solid(0, 13.2, 62, 220, 0.6, 2.8, matMetal, { material: 'metal' });
  decor(0, 12.86, 62, 220, 0.08, 0.45, matCyan);
  for (const sz of [-1, 1]) decor(0, 13.54, 62 + sz * 1.35, 220, 0.07, 0.08, matCyan);
  for (const px of [-78, -24, 24, 78]) {
    solid(px, 6.45, 64.2, 1.2, 12.9, 1.2, matMetal, { material: 'metal' });
    // 南侧 3m 宽检修跑墙面，方便直接垂直上轨
    solid(px, 6.45, 63.45, 3.0, 12.9, 0.3, matPanel, { material: 'panel' });
  }

  // 轨道 2：南北天际线（x = 62, y = 16.5m, 长 220m，与东西轨立体交叉！）
  solid(62, 16.2, 0, 2.8, 0.6, 220, matMetal, { material: 'metal' });
  decor(62, 15.86, 0, 0.45, 0.08, 220, matOrange);
  for (const sx of [-1, 1]) decor(62 + sx * 1.35, 16.54, 0, 0.08, 0.07, 220, matOrange);
  for (const pz of [-78, -24, 24, 78]) {
    solid(64.2, 7.95, pz, 1.2, 15.9, 1.2, matMetal, { material: 'metal' });
    solid(63.45, 7.95, pz, 0.3, 15.9, 3.0, matPanel, { material: 'panel' });
  }

  // 两条高架穿梭舱（挂在轨底，不撞轨道顶面玩家）
  const makeRailPod = (accentMat, alongX) => {
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.58, 2.8, 4, 10), matPanelWarm);
    if (alongX) body.rotation.z = Math.PI / 2;
    else body.rotation.x = Math.PI / 2;
    g.add(body);
    const glow = new THREE.Mesh(unitBox, accentMat);
    glow.scale.set(alongX ? 2.4 : 0.16, 0.16, alongX ? 0.16 : 2.4);
    glow.position.set(alongX ? 0 : 0.64, 0, alongX ? 0.64 : 0);
    g.add(glow);
    root.add(g);
    return g;
  };
  const railPodEW = makeRailPod(matCyan, true);
  railPodEW.userData.dynamic = true;
  railPodEW.position.set(0, 12.05, 62);
  const railPodNS = makeRailPod(matOrange, false);
  railPodNS.userData.dynamic = true;
  railPodNS.position.set(62, 15.05, 0);

  // ========================================================================
  // 8. 四方位天际线地标塔群（清晰方向辨识，保留 NEON//DIVE 视觉终点）
  // ========================================================================
  // 北端主地标塔：观景裙台 + 98m 主塔 + 巨幅 LED 招牌
  buildTower(0, 102, 34, 14, 10, { warm: true, glass: false, fins: false, roof: false });
  buildTower(0, 118, 28, 20, 98, { warm: false, glass: true, fins: true, roof: true });
  decor(0, 114, 118, 0.4, 30, 0.4, matMetal);
  decor(0, 129.4, 118, 0.9, 0.7, 0.9, matOrange);
  {
    const tex = canvasTex(1024, 256, (ctx, w, h) => {
      ctx.fillStyle = '#0d1c28';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#35d8ff';
      ctx.font = 'bold 124px "Bahnschrift", "Consolas", sans-serif';
      ctx.textBaseline = 'middle';
      ctx.fillText('NEON//DIVE', 44, 96);
      ctx.fillStyle = '#ffb04a';
      ctx.font = '34px "Consolas", monospace';
      ctx.fillText('INFINITE CITY  ·  SKYLINE CONCOURSE', 48, 188);
      ctx.fillStyle = '#35d8ff';
      ctx.fillRect(44, 220, 820, 6);
    });
    const sign = new THREE.Mesh(
      new THREE.PlaneGeometry(20, 5.0),
      new THREE.MeshBasicMaterial({ map: tex }),
    );
    sign.position.set(0, 32, 107.7);
    sign.rotation.y = Math.PI;
    root.add(sign);
  }
  // 北大道两侧沿街商铺塔楼（营造繁华都市峡谷，留出 x∈[-14,14] 主干道）
  buildTower(-26, 78, 16, 14, 46, { warm: false });
  buildTower(26, 78, 16, 14, 54, { warm: true });
  buildTower(-28, 100, 18, 16, 62, { warm: true });
  buildTower(28, 100, 18, 16, 58, { warm: false });

  // 南、西、东三大远端地标门塔（跨大道双塔框景，让四个方向都有天际线焦点）
  buildTower(-24, -84, 16, 16, 56, { warm: true });
  buildTower(24, -84, 16, 16, 64, { warm: false });
  buildTower(-84, -24, 16, 16, 52, { warm: false });
  buildTower(-84, 24, 16, 16, 60, { warm: true });
  buildTower(86, -24, 16, 16, 58, { warm: true });
  buildTower(86, 24, 16, 16, 48, { warm: false });

  // 主干道绿化树池、矮掩体与暖白路灯
  for (const [px, pz] of [
    [-12, 46], [12, 46], [-12, 72], [12, 72], [-12, 88], [12, 88],
    [-12, -62], [12, -62], [-12, -76], [12, -76],
    [-26, -12], [-26, 12], [26, -12], [26, 12],
    [-54, -12], [-54, 12], [54, -12], [54, 12],
  ]) {
    planter(px, 0, pz, 2.2, 1.5, 0.65);
  }
  // 主干道错落低墙掩体（高度 1.1m，滑铲/对枪用，不堵中轴视距）
  for (const [wx, wz, sx, sz] of [
    [-5.2, 48, 1.2, 4.2], [5.2, 56, 1.2, 4.2],
    [-5.2, -66, 1.2, 4.2], [5.2, -74, 1.2, 4.2],
    [-48, -4.8, 4.2, 1.2], [-64, 4.8, 4.2, 1.2],
    [48, 4.8, 4.2, 1.2], [68, -4.8, 4.2, 1.2],
  ]) {
    solid(wx, 0.55, wz, sx, 1.1, sz, matPanelWarm, { material: 'panel' });
    decor(wx, 1.13, wz, sx * 0.92, 0.05, sz * 0.92, matCyan);
  }
  // 现代路灯杆
  for (const [lx, lz] of [
    [-11, 20], [11, 20], [-11, 52], [11, 52], [-11, -54], [11, -54],
    [-46, -11], [-46, 11], [46, -11], [46, 11],
  ]) {
    decor(lx, 3.2, lz, 0.22, 6.4, 0.22, matMetal);
    decor(lx, 6.4, lz, 1.5, 0.16, 0.45, matMetal);
    decor(lx, 6.28, lz, 1.25, 0.07, 0.32, matOrange);
  }

  // ========================================================================
  // 9. 刷新点（46 个全立体点位：大道 / 露台 / 空中连廊 / 四象限 / 400m 外环）
  // ========================================================================
  const spawnPoints = [
    // 中央露台与广场周边
    new THREE.Vector3(0, 2.7, -1),
    new THREE.Vector3(-4, 2.7, -6),
    new THREE.Vector3(4, 2.7, -6),
    new THREE.Vector3(0, 0.2, 22),
    new THREE.Vector3(-4, 0.2, 30),
    new THREE.Vector3(4, 0.2, 30),
    new THREE.Vector3(-22, 0.2, 0),
    new THREE.Vector3(22, 0.2, 0),
    new THREE.Vector3(-22, 0.2, 24),
    new THREE.Vector3(22, 0.2, 24),
    new THREE.Vector3(-22, 0.2, -24),
    new THREE.Vector3(22, 0.2, -24),
    // 环城空中连廊与四象限高台
    new THREE.Vector3(-18, 8.2, 36),
    new THREE.Vector3(18, 8.2, 36),
    new THREE.Vector3(-36, 8.2, 0),
    new THREE.Vector3(36, 8.2, 0),
    new THREE.Vector3(-26, 8.2, -36),
    new THREE.Vector3(26, 8.2, -36),
    new THREE.Vector3(-38, 6.2, 50),
    new THREE.Vector3(46, 7.8, 44),
    new THREE.Vector3(-44, 3.2, -28),
    new THREE.Vector3(42, 0.2, -44),
    new THREE.Vector3(0, 8.0, -40),
    // 十字主干道延伸段
    new THREE.Vector3(0, 0.2, 52),
    new THREE.Vector3(0, 0.2, 74),
    new THREE.Vector3(0, 0.2, 90),
    new THREE.Vector3(0, 0.2, -62),
    new THREE.Vector3(0, 0.2, -88),
    new THREE.Vector3(-56, 0.2, 0),
    new THREE.Vector3(56, 0.2, 0),
    new THREE.Vector3(-88, 0.2, 0),
    new THREE.Vector3(88, 0.2, 0),
    // 外环 400m 周期街区（精准落在楼间街道网格 ±120 / ±160，避开 ±100 / ±140 楼体中心）
    new THREE.Vector3(0, 0.2, -130),
    new THREE.Vector3(0, 0.2, -170),
    new THREE.Vector3(0, 0.2, 160),
    new THREE.Vector3(-130, 0.2, 0),
    new THREE.Vector3(130, 0.2, 0),
    new THREE.Vector3(-170, 0.2, 0),
    new THREE.Vector3(170, 0.2, 0),
    new THREE.Vector3(-120, 0.2, -120),
    new THREE.Vector3(120, 0.2, -120),
    new THREE.Vector3(-120, 0.2, 120),
    new THREE.Vector3(120, 0.2, 120),
    new THREE.Vector3(-160, 0.2, -120),
    new THREE.Vector3(160, 0.2, -120),
    new THREE.Vector3(-120, 0.2, 160),
    new THREE.Vector3(120, 0.2, 160),
  ];

  // ========================================================================
  // 10. 无限城 400m×400m 无缝外环街区（3×3 InstancedMesh 平铺）
  // ========================================================================
  const TILE = 400;
  const GRID = 40;
  const ringBlocks = [];
  const emptyCells = [];
  const palettes = [
    [0xeaf2f8, 0xdce8f2, 0xcfe0ee, 0xbfd4e6],   // 玻璃办公塔
    [0xf4f0e8, 0xe8e2d7, 0xdcd6ca, 0xd0d8df],   // 暖白建筑
    [0xf0dfc8, 0xe6cdb0, 0xd8bfa4, 0xc9b49c],   // 暖石裙楼
    [0x8d99a6, 0x7b8794, 0x6d7885, 0x9aa5b1],   // 科技灰楼
  ];

  const isCoreZone = (cx, cz) => {
    // 核心 4 象限 + 4 方位门塔区留空
    if (Math.abs(cx) < 72 && Math.abs(cz) < 72) return true;
    // 贯通 ±200m 的十字主干道留空（宽度 ±18m）
    if (Math.abs(cx) < 22 || Math.abs(cz) < 22) return true;
    // 北端主地标塔群留空
    if (cz > 60 && cz < 142 && Math.abs(cx) < 46) return true;
    // 门塔位置留空
    if (Math.abs(cx) < 42 && Math.abs(cz + 84) < 24) return true;
    if (Math.abs(cz) < 42 && (Math.abs(cx + 84) < 24 || Math.abs(cx - 86) < 24)) return true;
    return false;
  };

  for (let gi = 0; gi < 10; gi++) {
    for (let gj = 0; gj < 10; gj++) {
      const cx = -180 + gi * GRID;
      const cz = -180 + gj * GRID;
      if (isCoreZone(cx, cz)) continue;
      const seed = (((gi * 73856093) ^ (gj * 19349663)) >>> 0) + 31;
      const rr = rng(seed);
      if (rr() < 0.24) { emptyCells.push({ cx, cz }); continue; }

      const sx = 20 + rr() * 10;
      const sz = 20 + rr() * 10;
      const hRoll = rr();
      const sy = hRoll < 0.25 ? 10 + rr() * 8
        : hRoll < 0.72 ? 18 + rr() * 14
          : 32 + rr() * 22;
      const sRoll = rr();
      const style = sRoll < 0.34 ? 0 : sRoll < 0.62 ? 1 : sRoll < 0.84 ? 2 : 3;
      const pal = palettes[style];
      const color = pal[Math.floor(rr() * pal.length)];
      const setback = sy > 28 && style !== 3 && rr() > 0.45;
      const podium = style === 2 && rr() > 0.45;
      const podiumH = podium ? 3.2 + rr() * 2.8 : 0;
      const roofBox = style >= 2 || rr() > 0.58;
      const fins = style === 0 ? 3 : style === 1 ? 2 : 0;
      const trimColor = style === 3 || sy > 34 ? 0xffb04a : 0x35d8ff;

      const b = { cx, cz, sx, sy, sz, style, color, trimColor, setback, podium, podiumH, roofBox, fins };
      ringBlocks.push(b);
      physics.addBox(cx, sy / 2, cz, sx, sy, sz, 'solid', 'panel');
      if (podium) physics.addBox(cx, podiumH / 2, cz, sx * 1.12, podiumH, sz * 1.12, 'solid', 'panel');
      if (setback) {
        const sh = sy * 0.22;
        physics.addBox(cx, sy + sh / 2, cz, sx * 0.6, sh, sz * 0.6, 'solid', 'panel');
      }
    }
  }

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
    trimItems.push({ x: b.cx, y: b.sy - 0.5, z: b.cz, sx: b.sx * 1.02, sy: 0.24, sz: b.sz * 1.02, color: b.trimColor });
    const bandH = Math.min(3.4, Math.max(1.6, b.sy * 0.18));
    const bandCount = b.style === 0 ? 3 : b.style === 3 ? 1 : 2;
    const bandColor = b.style === 2 ? 0xffd6a0 : b.style === 3 ? 0x7fe6ff : 0xbfe4f7;
    for (let bi = 0; bi < bandCount; bi++) {
      const fr = bandCount === 1 ? 0.5 : 0.22 + (0.56 * bi) / (bandCount - 1);
      bandItems.push({ x: b.cx, y: b.sy * fr, z: b.cz, sx: b.sx * 1.025, sy: bandH, sz: b.sz * 1.025, color: bandColor });
    }
    for (const face of [1, -1]) {
      canopyItems.push({ x: b.cx, y: 3.1, z: b.cz + face * (b.sz / 2 + 0.75), sx: b.sx * 0.62, sy: 0.18, sz: 1.5 });
    }
    if (b.fins > 0) {
      for (const face of [1, -1]) {
        for (let fi = 0; fi < b.fins; fi++) {
          const fx = b.cx + (b.fins === 1 ? 0 : -b.sx * 0.32 + (fi / (b.fins - 1)) * b.sx * 0.64);
          finItems.push({ x: fx, y: b.sy / 2, z: b.cz + face * (b.sz / 2 + 0.16), sx: 0.24, sy: b.sy * 0.84, sz: 0.5, color: 0x9aa6b4 });
        }
      }
    }
    if (b.roofBox) roofItems.push({ x: b.cx, y: b.sy + 0.9, z: b.cz, sx: b.sx * 0.36, sy: 1.8, sz: b.sz * 0.36, color: 0x6d7885 });
    if (b.setback) {
      const sh = b.sy * 0.22;
      setbackItems.push({ x: b.cx, y: b.sy + sh / 2, z: b.cz, sx: b.sx * 0.6, sy: sh, sz: b.sz * 0.6, color: b.color });
    }
    if (b.podium) podiumItems.push({ x: b.cx, y: b.podiumH / 2, z: b.cz, sx: b.sx * 1.12, sy: b.podiumH, sz: b.sz * 1.12, color: b.color });
  }

  // 外环空地块布置口袋公园与低层玻璃亭
  const pavItems = [];
  const pavGlassItems = [];
  const pavRoofItems = [];
  const planterItems = [];
  const foliageItems = [];
  for (const cell of emptyCells) {
    const pr = rng(((cell.cx * 131 + cell.cz * 17 + 7001) >>> 0));
    const pw = 8 + pr() * 3;
    const pd = 8 + pr() * 3;
    const ph = 4.2 + pr() * 1.8;
    const col = [0xe8e2d7, 0xdfe5ec, 0xf0dfc8][Math.floor(pr() * 3)];
    pavItems.push({ x: cell.cx, y: ph / 2, z: cell.cz, sx: pw, sy: ph, sz: pd, color: col });
    physics.addBox(cell.cx, ph / 2, cell.cz, pw, ph, pd, 'solid', 'panel');
    pavGlassItems.push({ x: cell.cx, y: ph * 0.54, z: cell.cz + pd / 2 + 0.03, sx: pw * 0.82, sy: ph * 0.5, sz: 0.16 });
    pavRoofItems.push({ x: cell.cx, y: ph + 0.12, z: cell.cz, sx: pw * 1.12, sy: 0.24, sz: pd * 1.12, color: 0x6d7885 });
    for (const [ox, oz] of [[-7.5, -7.5], [7.5, -7.5], [-7.5, 7.5], [7.5, 7.5]]) {
      planterItems.push({ x: cell.cx + ox, y: 0.28, z: cell.cz + oz, sx: 1.6, sy: 0.56, sz: 1.6, color: 0xe8e1d5 });
      foliageItems.push({ x: cell.cx + ox, y: 1.05, z: cell.cz + oz, sx: 0.62, sy: 0.62, sz: 0.62 });
      physics.addBox(cell.cx + ox, 0.28, cell.cz + oz, 1.6, 0.56, 1.6, 'solid', 'panel');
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
    // 按 400m 地块独立实例化：
    // 1) 每个地块自带紧密包围球，相机背后 60%~75% 外环建筑由视锥自动剔除；
    // 2) 仅中心地块 [0,0] 参与阴影投射（外围 8 块在 200~600m 外，远超 ±75m 阴影视锥），画质 0 损失。
    for (const [dx, dz] of tiles) {
      const isCenter = dx === 0 && dz === 0;
      const mesh = new THREE.InstancedMesh(geo, mat, items.length);
      mesh.castShadow = cast && isCenter;
      mesh.receiveShadow = cast && isCenter;
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        posV.set(it.x + dx, it.y, it.z + dz);
        scaleV.set(it.sx, it.sy, it.sz);
        m4.compose(posV, quat, scaleV);
        mesh.setMatrixAt(i, m4);
        if (color && it.color != null) {
          instColor.setHex(it.color);
          mesh.setColorAt(i, instColor);
        }
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingBox();
      mesh.computeBoundingSphere();
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      root.add(mesh);
    }
    return null;
  };

  makeInstanced(bodyItems, matPanel, { cast: true, color: true });
  makeInstanced(trimItems, matMetal, { color: true });
  makeInstanced(bandItems, matGlass, { color: true });
  makeInstanced(canopyItems, matDark);
  makeInstanced(finItems, matMetal, { color: true });
  makeInstanced(roofItems, matMetal, { color: true });
  makeInstanced(setbackItems, matPanel, { color: true });
  makeInstanced(podiumItems, matPanelWarm, { color: true });
  makeInstanced(pavItems, matPanelWarm, { cast: true, color: true });
  makeInstanced(pavGlassItems, matGlass);
  makeInstanced(pavRoofItems, matMetal, { color: true });
  makeInstanced(planterItems, matPanelWarm, { color: true });
  makeInstanced(foliageItems, matGreen, { geo: foliageGeo });

  // ========================================================================
  // 11. 空中悬浮穿梭艇（动态天际交通）
  // ========================================================================
  const r = rng(2027);
  const pods = [];
  for (let i = 0; i < 12; i++) {
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.48, 1.9, 4, 10), matPanelWarm);
    body.rotation.z = Math.PI / 2;
    g.add(body);
    const glow = new THREE.Mesh(unitBox, i % 3 === 0 ? matOrange : matCyan);
    glow.scale.set(0.1, 0.16, 1.6);
    g.add(glow);
    g.userData.dynamic = true;
    g.position.set((r() * 2 - 1) * 75, 22 + r() * 28, (r() * 2 - 1) * 75);
    g.rotation.y = r() * Math.PI * 2;
    root.add(g);
    pods.push({ g, speed: 6 + r() * 8, phase: r() * Math.PI * 2, y: g.position.y });
  }

  // ========================================================================
  // 12. 出生点与每帧更新
  // ========================================================================
  // 出生在中央天际露台，朝向 +Z（北）：正面直瞰玻璃跑墙厅、空中连廊、双层磁悬浮轨与 98m 天际地标塔
  const playerSpawn = new THREE.Vector3(0, 2.75, 5.8);
  const playerSpawnYaw = Math.PI;

  let elapsed = 0;
  const update = (dt, camPos) => {
    elapsed += dt;
    for (const p of pods) {
      p.phase += dt * 0.12;
      p.g.position.x += Math.cos(p.phase * 2) * p.speed * dt;
      p.g.position.z += Math.sin(p.phase * 2) * p.speed * dt;
      if (Math.abs(p.g.position.x) > 85) p.g.position.x = -Math.sign(p.g.position.x) * 85;
      if (Math.abs(p.g.position.z) > 85) p.g.position.z = -Math.sign(p.g.position.z) * 85;
      p.g.position.y = p.y + Math.sin(elapsed * 0.6 + p.phase) * 0.4;
      p.g.rotation.y = Math.atan2(Math.cos(p.phase * 2), Math.sin(p.phase * 2));
    }
    railPodEW.position.x = Math.sin(elapsed * 0.22) * 84;
    railPodEW.position.y = 12.05 + Math.sin(elapsed * 1.4) * 0.05;
    railPodNS.position.z = Math.cos(elapsed * 0.19) * 84;
    railPodNS.position.y = 15.05 + Math.cos(elapsed * 1.3) * 0.05;

    if (camPos) {
      sky.position.copy(camPos);
      // 阴影目标按 2m 步进对齐，消除移动时阴影边缘像素闪烁
      const sx = Math.round(camPos.x * 0.5) * 2;
      const sz = Math.round(camPos.z * 0.5) * 2;
      if (sx !== sun.target.position.x || sz !== sun.target.position.z) {
        sun.target.position.set(sx, 0, sz);
        sun.position.copy(sun.target.position).addScaledVector(sunDir, 130);
        sun.target.updateMatrixWorld();
      }
    }
  };

  return finalizeWorld({
    name: 'city',
    root,
    floor,
    playerSpawn,
    playerSpawnYaw,
    spawnPoints,
    update,
    materials: { matPanel, matPanelWarm, matGlass, matMetal, matDark, matDeck, matGround },
    textures: { groundTex, panelTex, glassTex },
    lights: { sun, hemi, ambient },
    applyUnpackedTextures(t = {}) {
      const apply = (mat, tex) => {
        if (!tex) return;
        const prev = mat.map;
        tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
        if (prev) tex.repeat.copy(prev.repeat);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.needsUpdate = true;
        mat.map = tex;
        mat.needsUpdate = true;
      };
      if (t.building) apply(matPanel, t.building);
      if (t.ground) apply(matGround, t.ground);
    },
    stats: { colliders: physics.boxes.length },
  });
}
