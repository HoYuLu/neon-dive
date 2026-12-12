import * as THREE from 'three';
import { WEAPONS, MOVE, MELEE } from './config.js';
import {
  BAT_COLORS, PROWLER_SKINS, R99_SKINS, PEACEKEEPER_SKINS, DEFAULT_WEAPON_OPTIC, OPTIC_SPECS, CURSE_MAG_DELTA,
  defaultWeaponMods, normalizeWeaponMods,
} from './settings.js';
import {
  RECOIL_PATTERNS, recoilDeltaAt, DEG_PER_UNIT, springAt,
} from './data/recoil-patterns.js';
import { disposeObject3D } from './assets.js';

const ALL_WEAPONS = { ...WEAPONS, ...MELEE };
// 命中分区（相对敌人脚底的高度）：用户用红线圈定的两条分界
const HEADSHOT_MIN_Y = 1.30;
const LEG_MAX_Y = 0.60;

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const damp = (a, b, lambda, dt) => lerp(a, b, 1 - Math.exp(-lambda * dt));
const DEG = Math.PI / 180;
/** 停火多久之后，逐发后坐力图案回到第 1 发（秒） */
const RECOIL_RESET_IDLE = 2.0;
const DEFAULT_MUZZLE_OFFSET = new THREE.Vector3(0.17, -0.16, -1.02);

// ---- 联机出膛钩子 ----
// 联机版靠它把「从哪、朝哪开了一发」交给服务端做完整弹丸模拟。
// 单机不注册时是 null，行为与原来完全一致。
let SHOT_HOOK = null;
export function setShotHook(fn) { SHOT_HOOK = fn || null; }
function emitShot(origin, dir, wpnId, curse = 'none') {
  if (!SHOT_HOOK) return;
  try {
    SHOT_HOOK(
      [origin.x, origin.y, origin.z],
      [dir.x, dir.y, dir.z],
      String(wpnId || 'ar'),
      String(curse || 'none'),
    );
  } catch { /* 钩子异常不能影响射击 */ }
}

/** 枪身贴图：暗金属 + 面板缝 + 划痕 + 编号 + 警示条 */
function makeGunTexture(seed = 7) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 256;
  const ctx = c.getContext('2d');
  let s = seed >>> 0;
  const rnd = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, '#39404e');
  g.addColorStop(0.5, '#262b36');
  g.addColorStop(1, '#171b23');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 512, 256);

  // 面板缝
  ctx.strokeStyle = 'rgba(10,12,18,0.9)';
  ctx.lineWidth = 3;
  for (const x of [96, 200, 318, 430]) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, 256); ctx.stroke();
  }
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(150,180,220,0.12)';
  for (const x of [99, 203, 321, 433]) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, 256); ctx.stroke();
  }

  // 划痕 / 磨损
  for (let i = 0; i < 260; i++) {
    const x = rnd() * 512, y = rnd() * 256;
    const len = 4 + rnd() * 26;
    ctx.strokeStyle = `rgba(190,215,255,${0.03 + rnd() * 0.07})`;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + len, y + (rnd() - 0.5) * 3);
    ctx.stroke();
  }
  // 铆钉
  for (let i = 0; i < 26; i++) {
    const x = rnd() * 512, y = rnd() * 256;
    ctx.fillStyle = 'rgba(175,200,235,0.35)';
    ctx.beginPath(); ctx.arc(x, y, 2.2, 0, 6.3); ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.beginPath(); ctx.arc(x + 1, y + 1, 1.6, 0, 6.3); ctx.fill();
  }

  // 警示斜纹（左下）
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 196, 150, 60);
  ctx.clip();
  for (let x = -80; x < 200; x += 16) {
    ctx.fillStyle = x % 32 === 0 ? 'rgba(255,174,43,0.55)' : 'rgba(20,22,30,0.75)';
    ctx.beginPath();
    ctx.moveTo(x, 196); ctx.lineTo(x + 12, 196); ctx.lineTo(x + 12 - 40, 256); ctx.lineTo(x - 40, 256);
    ctx.closePath(); ctx.fill();
  }
  ctx.restore();

  // 编号 + 小标识
  ctx.fillStyle = 'rgba(225,245,255,0.8)';
  ctx.font = 'bold 26px "Consolas", monospace';
  ctx.fillText('VK-77', 16, 40);
  ctx.font = '13px "Consolas", monospace';
  ctx.fillStyle = 'rgba(180,220,255,0.55)';
  ctx.fillText('5.56×45 AP // KOWLOON', 16, 60);
  ctx.fillStyle = 'rgba(33,230,255,0.85)';
  ctx.fillRect(16, 72, 54, 4);
  ctx.fillStyle = 'rgba(255,42,157,0.75)';
  ctx.fillRect(76, 72, 22, 4);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

/**
 * 瞄具专用贴图：深灰金属 + 细拉丝。
 * 解包枪模的瞄具和枪身共用同一张皮肤图集，直接用会把皮肤花纹糊到瞄具上；
 * 瞄具单独走这套中性材质，不跟随武器皮肤。
 */
function makeOpticTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d');
  let s = 0x9e3779b9;
  const rnd = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  ctx.fillStyle = '#1b1f25';
  ctx.fillRect(0, 0, 256, 256);
  // 细拉丝 / 轻微磨损
  for (let i = 0; i < 900; i++) {
    const x = rnd() * 256, y = rnd() * 256;
    const len = 4 + rnd() * 34;
    const a = 0.02 + rnd() * 0.055;
    ctx.strokeStyle = rnd() < 0.5
      ? `rgba(196,212,232,${a})`
      : `rgba(0,0,0,${a * 1.4})`;
    ctx.lineWidth = 0.6 + rnd() * 0.8;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + len, y + (rnd() - 0.5) * 1.2);
    ctx.stroke();
  }
  // 少量哑光斑点，避免大面积纯色
  for (let i = 0; i < 220; i++) {
    ctx.fillStyle = `rgba(0,0,0,${0.03 + rnd() * 0.05})`;
    ctx.beginPath();
    ctx.arc(rnd() * 256, rnd() * 256, 0.8 + rnd() * 1.8, 0, 6.3);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

/**
 * 程序化第一人称枪模（R-301 比例的写实化步枪 / 紧凑冲锋枪）
 * 解包模型可通过 applyUnpackedModel() 整体替换。
 */
function buildViewModel(kind) {
  const isSmg = kind === 'smg';
  const g = new THREE.Group();

  const gunTex = makeGunTexture(isSmg ? 21 : 7);
  const bodyMat = new THREE.MeshStandardMaterial({
    map: gunTex, color: 0x93a0b4, roughness: 0.56, metalness: 0.42, envMapIntensity: 0.2,
  });
  const metalMat = new THREE.MeshStandardMaterial({ color: 0x8d96a8, roughness: 0.4, metalness: 0.7, envMapIntensity: 0.2 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x1b202a, roughness: 0.58, metalness: 0.55 });
  const polyMat = new THREE.MeshStandardMaterial({ color: 0x33383f, roughness: 0.85, metalness: 0.1 });
  const glowMat = new THREE.MeshStandardMaterial({
    color: 0x04222c, emissive: new THREE.Color(0x21e6ff), emissiveIntensity: 1.5, roughness: 0.3,
  });
  const accentMat = new THREE.MeshStandardMaterial({
    color: 0x2b0318, emissive: new THREE.Color(0xff2a9d), emissiveIntensity: 1.2, roughness: 0.35,
  });

  const add = (geo, mat, pos, rot = [0, 0, 0]) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(pos[0], pos[1], pos[2]);
    m.rotation.set(rot[0], rot[1], rot[2]);
    g.add(m);
    return m;
  };

  const L = isSmg ? 0.40 : 0.50;          // 机匣长度
  const z0 = 0.02;                         // 机匣中心
  const yC = 0.0;

  // ---- 整体机匣外壳（先立主体轮廓，再叠细节）----
  add(new THREE.BoxGeometry(0.112, 0.108, L + 0.02), bodyMat, [0, yC - 0.006, z0]);
  // ---- 上机匣 ----
  add(new THREE.BoxGeometry(0.1, 0.076, L), bodyMat, [0, yC + 0.012, z0]);
  // 上机匣斜切（前部收窄）
  add(new THREE.BoxGeometry(0.082, 0.054, 0.07), bodyMat, [0, yC + 0.02, z0 - L / 2 - 0.03], [0.12, 0, 0]);

  // ---- 下机匣 ----
  add(new THREE.BoxGeometry(0.092, 0.054, L * 0.72), darkMat, [0, yC - 0.038, z0 + 0.02]);
  // 弹匣井
  add(new THREE.BoxGeometry(0.096, 0.06, 0.11), darkMat, [0, yC - 0.062, z0 - 0.04]);

  // ---- 顶部导轨（齿）----
  add(new THREE.BoxGeometry(0.062, 0.014, L * 0.94), darkMat, [0, yC + 0.052, z0]);
  for (let i = 0; i < 11; i++) {
    add(new THREE.BoxGeometry(0.062, 0.009, 0.012), metalMat, [0, yC + 0.062, z0 - L * 0.42 + i * (L * 0.084)]);
  }

  // ---- 护木 ----
  const handZ = z0 - L / 2 - 0.11;
  add(new THREE.BoxGeometry(0.092, 0.062, 0.16), bodyMat, [0, yC + 0.008, handZ]);
  // 散热孔
  for (let i = 0; i < 4; i++) {
    add(new THREE.BoxGeometry(0.062, 0.012, 0.012), darkMat, [0, yC + 0.012, handZ - 0.055 + i * 0.033]);
  }
  // 侧导轨
  add(new THREE.BoxGeometry(0.008, 0.02, 0.1), metalMat, [0.033, yC + 0.006, handZ]);
  add(new THREE.BoxGeometry(0.008, 0.02, 0.1), metalMat, [-0.033, yC + 0.006, handZ]);

  // ---- 枪管 + 消焰器 ----
  const barrelLen = isSmg ? 0.10 : 0.20;
  add(new THREE.CylinderGeometry(0.0125, 0.0125, barrelLen, 12), metalMat, [0, yC + 0.008, handZ - 0.08 - barrelLen / 2], [Math.PI / 2, 0, 0]);
  const muzzleZ = handZ - 0.08 - barrelLen - 0.035;
  add(new THREE.CylinderGeometry(0.021, 0.019, 0.07, 10), darkMat, [0, yC + 0.008, muzzleZ], [Math.PI / 2, 0, 0]);
  // 消焰器开槽
  for (let i = 0; i < 3; i++) {
    add(new THREE.BoxGeometry(0.046, 0.006, 0.008), metalMat, [0, yC + 0.008, muzzleZ - 0.018 + i * 0.018]);
  }

  // ---- 弹匣（三段弧形）----
  const magZ = z0 - 0.04;
  add(new THREE.BoxGeometry(0.072, 0.078, 0.085), darkMat, [0, yC - 0.105, magZ], [0.05, 0, 0]);
  add(new THREE.BoxGeometry(0.068, 0.072, 0.08), darkMat, [0, yC - 0.168, magZ - 0.022], [0.16, 0, 0]);
  add(new THREE.BoxGeometry(0.062, 0.05, 0.075), darkMat, [0, yC - 0.222, magZ - 0.048], [0.28, 0, 0]);
  // 弹匣底盖
  add(new THREE.BoxGeometry(0.074, 0.014, 0.08), metalMat, [0, yC - 0.252, magZ - 0.062], [0.28, 0, 0]);

  // ---- 握把 ----
  add(new THREE.BoxGeometry(0.062, 0.13, 0.07), polyMat, [0, yC - 0.095, z0 + 0.135], [-0.30, 0, 0]);
  // 握把纹路
  for (let i = 0; i < 4; i++) {
    add(new THREE.BoxGeometry(0.05, 0.008, 0.05), darkMat, [0, yC - 0.075 - i * 0.024, z0 + 0.128 + i * 0.006], [-0.30, 0, 0]);
  }
  // 扳机护圈
  add(new THREE.BoxGeometry(0.014, 0.008, 0.075), darkMat, [0, yC - 0.062, z0 + 0.075]);
  add(new THREE.BoxGeometry(0.014, 0.03, 0.008), darkMat, [0, yC - 0.05, z0 + 0.108]);
  // 扳机
  add(new THREE.BoxGeometry(0.01, 0.026, 0.008), metalMat, [0, yC - 0.056, z0 + 0.078], [0.25, 0, 0]);
  // 快慢机
  add(new THREE.BoxGeometry(0.014, 0.014, 0.014), accentMat, [0.032, yC - 0.03, z0 + 0.06]);

  // ---- 枪托 ----
  add(new THREE.BoxGeometry(0.07, 0.052, 0.1), bodyMat, [0, yC + 0.002, z0 + L / 2 + 0.02]);
  add(new THREE.BoxGeometry(0.078, 0.064, 0.10), bodyMat, [0, yC + 0.004, z0 + L / 2 + 0.06]);
  add(new THREE.BoxGeometry(0.016, 0.075, 0.055), polyMat, [0, yC + 0.006, z0 + L / 2 + 0.12]);
  // 调节孔
  for (let i = 0; i < 3; i++) {
    add(new THREE.CylinderGeometry(0.005, 0.005, 0.056, 6), darkMat, [0, yC + 0.03, z0 + L / 2 + 0.05 + i * 0.02], [0, 0, Math.PI / 2]);
  }

  // ---- 瞄具（红点）----
  const opticZ = z0 + 0.02;
  add(new THREE.BoxGeometry(0.115, 0.016, 0.1), darkMat, [0, yC + 0.072, opticZ]);
  // 镜框（左右立柱 + 顶梁）
  add(new THREE.BoxGeometry(0.011, 0.062, 0.095), metalMat, [0.052, yC + 0.104, opticZ]);
  add(new THREE.BoxGeometry(0.011, 0.062, 0.095), metalMat, [-0.052, yC + 0.104, opticZ]);
  add(new THREE.BoxGeometry(0.115, 0.011, 0.095), metalMat, [0, yC + 0.133, opticZ]);
  add(new THREE.BoxGeometry(0.115, 0.009, 0.09), darkMat, [0, yC + 0.076, opticZ]);
  // 全息镜片（青蓝发光）
  const lens = new THREE.Mesh(
    new THREE.PlaneGeometry(0.088, 0.052),
    new THREE.MeshBasicMaterial({ color: 0x2ea8ff, transparent: true, opacity: 0.5, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false })
  );
  lens.position.set(0, yC + 0.104, opticZ - 0.046);
  g.add(lens);
  add(new THREE.SphereGeometry(0.005, 8, 6), glowMat, [0, yC + 0.104, opticZ - 0.03]);
  // 备用机械瞄具
  add(new THREE.BoxGeometry(0.03, 0.014, 0.006), darkMat, [0, yC + 0.072, opticZ + 0.05]);
  add(new THREE.BoxGeometry(0.012, 0.018, 0.006), darkMat, [0, yC + 0.074, handZ + 0.02]);

  // ---- 拉机柄 / 抛壳窗 ----
  add(new THREE.BoxGeometry(0.02, 0.014, 0.028), metalMat, [0.036, yC + 0.03, z0 + 0.1]);
  add(new THREE.BoxGeometry(0.004, 0.03, 0.07), darkMat, [0.032, yC + 0.006, z0 + 0.02]);

  // ---- 霓虹 / 装饰 ----
  add(new THREE.BoxGeometry(0.004, 0.008, L * 0.8), glowMat, [0.033, yC - 0.012, z0]);
  add(new THREE.BoxGeometry(0.004, 0.008, L * 0.8), glowMat, [-0.033, yC - 0.012, z0]);
  add(new THREE.BoxGeometry(0.03, 0.008, 0.02), accentMat, [0, yC - 0.07, z0 + 0.16]);
  // 弹匣上的流光条
  add(new THREE.BoxGeometry(0.006, 0.09, 0.006), glowMat, [0.024, yC - 0.13, magZ - 0.01], [0.1, 0, 0]);

  // ---- 手（前握 + 扳机手）----
  const gloveMat = new THREE.MeshStandardMaterial({ color: 0x191522, roughness: 0.78, metalness: 0.2 });
  const glovePlateMat = new THREE.MeshStandardMaterial({ color: 0x2a2436, roughness: 0.5, metalness: 0.6 });
  const wristMat = new THREE.MeshStandardMaterial({ color: 0x120f1a, roughness: 0.85, metalness: 0.15 });

  // 前手
  const fh = new THREE.Group();
  fh.position.set(-0.004, yC - 0.062, handZ + 0.01);
  g.add(fh);
  const fhHand = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.088, 0.115), gloveMat);
  fh.add(fhHand);
  const fhPlate = new THREE.Mesh(new THREE.BoxGeometry(0.078, 0.022, 0.09), glovePlateMat);
  fhPlate.position.set(0, 0.045, 0);
  fh.add(fhPlate);
  const fhThumb = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.026, 0.06), gloveMat);
  fhThumb.position.set(0.038, 0.03, -0.02);
  fh.add(fhThumb);
  const fhWrist = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.075, 0.2), wristMat);
  fhWrist.position.set(0.01, -0.075, 0.14);
  fhWrist.rotation.x = -0.25;
  fh.add(fhWrist);

  // 扳机手
  const th = new THREE.Group();
  th.position.set(0.006, yC - 0.085, z0 + 0.13);
  g.add(th);
  const thHand = new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.09, 0.1), gloveMat);
  thHand.rotation.x = -0.3;
  th.add(thHand);
  const thWrist = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.08, 0.22), wristMat);
  thWrist.position.set(0.008, -0.07, 0.15);
  thWrist.rotation.x = -0.42;
  th.add(thWrist);

  g.rotation.y = 0.055;
  g.rotation.x = -0.015;
  g.userData.isWeapon = true;
  g.userData.muzzleLocal = new THREE.Vector3(0, yC + 0.008, muzzleZ - 0.04);
  g.userData.gunLength = Math.abs(muzzleZ - (z0 + L / 2 + 0.12));

  // 霓虹描边（低强度，只勾主要轮廓）
  const edgeMat = new THREE.LineBasicMaterial({
    color: 0x21e6ff, transparent: true, opacity: 0.16,
    blending: THREE.AdditiveBlending, depthWrite: false,
  });
  const outlineTargets = [g.children[0], g.children[1], g.children[3]];
  for (const t of outlineTargets) {
    if (!t || !t.geometry) continue;
    const eg = new THREE.EdgesGeometry(t.geometry, 40);
    const line = new THREE.LineSegments(eg, edgeMat);
    line.position.copy(t.position);
    line.rotation.copy(t.rotation);
    g.add(line);
  }

  return g;
}

export class WeaponSystem {
  /** 每把枪的构图：hip = [scale, [x,y,z], [rx,ry,rz]°]；ads 同理 */
  /**
   * 近战招式表。每条关键帧 = [t, dx,dy,dz, rx,ry,rz]
   * 位移是视图模型空间里的偏移（直接搬运握把），旋转是叠加到 POSE 上的弧度偏移，
   * 支点由 _updateVisual 钉在握把骨骼上，不再绕 viewModelRoot 原点甩。
   * 为什么不用 knife_anim/*.glb：那是整角色 rseq（146 轨），
   * 刀又绑在离腕关节 1.7 单位的 weapon_bone 上，播起来只能靠枢轴钉住位置，
   * 实测腕部旋转量太小（欠采样 6/146 轨），刀几乎不动 —— 索性全部程序化，可控可调。
   *
   * 幅度参考：握把在画面右下时，dx/dy ±0.16 ≈ 半屏；rz 2.5rad ≈ 刀尖扫 140°。
   * 位移单轴别超 ±0.2，否则握把会顶到画面边缘。
   */

  static MELEE_MOVES = {
    // 旋转作用在 viewModelRoot（屏幕空间），但支点被钉在「握把」上（见 _updateVisual 的枢轴补偿）。
    // 所以 rz 是刀尖绕握把在屏幕里扫过的角度，位移则直接搬运握把。
    // 每条关键帧 = [t, dx,dy,dz, rx,ry,rz]：
    //   dx/dy 把握把搬过屏幕（±0.18 ≈ 半屏），dz 负值把刀往前送，
    //   rz 正 = 刀尖逆时针上扫，负 = 下扫；幅度 ≥2rad 才看得见「砍出去」。
    // 动作对标参考视频：戳、戳、砍、扫 + 空中下砸 + 滑铲下砸。
    slashL: {   // 扫：从右侧横着扫过准心到左上（视频里的「扫」）
      dur: 0.30,
      keys: [
        [0.00,  0.04, -0.03,  0.02, 0, 0, -0.25],
        [0.28, -0.08,  0.05, -0.10, 0, 0,  1.55],
        [0.55, -0.16,  0.07, -0.08, 0, 0,  2.40],
        [0.78, -0.18,  0.05, -0.03, 0, 0,  2.65],
        [1.00, -0.02,  0.00,  0.02, 0, 0,  0.60],
      ],
    },
    slashR: {   // 反手扫：先抬到左上，再横劈回右下
      dur: 0.28,
      keys: [
        [0.00,  0.02,  0.00,  0.02, 0, 0,  0.15],
        [0.16, -0.16,  0.10,  0.02, 0, 0,  2.50],
        [0.42, -0.04,  0.04, -0.10, 0, 0,  1.20],
        [0.68,  0.14, -0.06, -0.10, 0, 0,  0.00],
        [0.86,  0.18, -0.10, -0.04, 0, 0, -0.35],
        [1.00,  0.02, -0.02,  0.02, 0, 0,  0.20],
      ],
    },
    ripUp: {    // 下位起手，沿屏幕左上方挑（保留的变体）
      dur: 0.32,
      keys: [
        [0.00,  0.02,  0.00,  0.02, 0, 0,  0.10],
        [0.16,  0.06, -0.08,  0.04, 0, 0, -0.55],
        [0.42,  0.00, -0.02, -0.12, 0, 0,  1.00],
        [0.68, -0.10,  0.12, -0.06, 0, 0,  2.30],
        [0.86, -0.12,  0.14, -0.02, 0, 0,  2.55],
        [1.00, -0.02,  0.02,  0.02, 0, 0,  0.60],
      ],
    },
    chop: {     // 砍：高举 → 斜劈穿准心 → 右下
      dur: 0.32,
      keys: [
        [0.00,  0.02,  0.00,  0.02, 0, 0,  0.20],
        [0.16, -0.06,  0.14,  0.02, 0, 0,  2.55],
        [0.40, -0.08,  0.06, -0.14, 0, 0,  1.60],
        [0.64, -0.12, -0.06, -0.08, 0, 0,  0.35],
        [0.84, -0.14, -0.10, -0.02, 0, 0, -0.10],
        [1.00, -0.02, -0.02,  0.02, 0, 0,  0.20],
      ],
    },
    stabF: {    // 戳 1：刀身转向镜头，握把送到准心下，短促前刺
      dur: 0.28,
      keys: [
        [0.00,  0.02,  0.00,  0.04,  0.10,  0.00, 0.10],
        [0.20, -0.04,  0.04, -0.12, -0.02, -0.20, 0.30],
        [0.42, -0.06,  0.06, -0.20, -0.03, -0.30, 0.40],
        [0.62, -0.06,  0.06, -0.20, -0.03, -0.30, 0.40],
        [0.82, -0.02,  0.02, -0.08, -0.01, -0.12, 0.20],
        [1.00,  0.01,  0.00,  0.02,  0.00,  0.00, 0.10],
      ],
    },
    stabF2: {   // 戳 2：从低位斜着递向准心，和戳 1 形成两连戳
      dur: 0.30,
      keys: [
        [0.00,  0.02,  0.00,  0.04,  0.10,  0.00, 0.20],
        [0.18, -0.06, -0.04, -0.10, -0.03, -0.20, 0.40],
        [0.40, -0.08, -0.02, -0.18, -0.05, -0.30, 0.60],
        [0.60, -0.08, -0.02, -0.18, -0.05, -0.30, 0.60],
        [0.82, -0.02,  0.00, -0.06, -0.01, -0.12, 0.30],
        [1.00,  0.01,  0.00,  0.02,  0.00,  0.00, 0.10],
      ],
    },
    airSlam: {  // 空中下砸：举过头顶 → 朝准星下方砸，握把同步下压
      dur: 0.52,
      keys: [
        [0.00,  0.00,  0.10,  0.02, -0.20, 0,  1.20],
        [0.16, -0.02,  0.20,  0.02,  0.10, 0,  2.70],
        [0.38, -0.06,  0.02, -0.22, -0.10, 0,  1.20],
        [0.55, -0.06, -0.16, -0.18,  0.00, 0, -0.10],
        [0.72, -0.04, -0.10, -0.08,  0.00, 0, -0.20],
        [1.00,  0.00,  0.00,  0.02,  0.00, 0,  0.00],
      ],
    },
    slideSlam: { // 滑铲下砸：贴地横拉，刀尖从右下扫到左上
      dur: 0.42,
      keys: [
        [0.00,  0.06, -0.10,  0.04, 0, 0, -0.50],
        [0.22,  0.02, -0.18, -0.10, 0, 0,  0.80],
        [0.45, -0.10, -0.22, -0.16, 0, 0,  2.10],
        [0.65, -0.16, -0.20, -0.12, 0, 0,  2.60],
        [0.82, -0.10, -0.12, -0.04, 0, 0,  1.20],
        [1.00, -0.02,  0.00,  0.02, 0, 0,  0.20],
      ],
    },
  };

  /**
   * 切刀（拿出武器）动作表：站 / 蹲 / 冲刺三组，每组 3 种 → 共 9 种（对标视频的 9 种切刀）。
   * 格式与 MELEE_MOVES 相同，[t, dx,dy,dz, rx,ry,rz]，但这是**绝对播放**（不经过阻尼），
   * 首帧在画面外、末帧归零，所以最后会无缝接回常态持刀。
   * 切刀期间 switchT = dur，攻击/换弹被挡住，不会和招式抢姿态。
   */
  static MELEE_DRAWS = {
    // 站立：幅度最大，先从下方/上方入画，再转进反手位
    stand: [
      { name: 'standSweep', dur: 0.78, keys: [
        [0.00,  0.04, -0.08,  0.02, -0.15, 0, -1.60],
        [0.30, -0.12,  0.14, -0.06,  0.05, 0,  0.80],
        [0.58, -0.10,  0.08, -0.03,  0.00, 0,  1.60],
        [0.80, -0.02, -0.02,  0.01,  0.00, 0,  0.30],
        [1.00,  0.00,  0.00,  0.00,  0.00, 0,  0.00],
      ] },
      { name: 'standFan', dur: 0.72, keys: [
        [0.00,  0.10, -0.06,  0.03,  0.00, 0, -2.80],
        [0.28, -0.02,  0.12, -0.05,  0.00, 0,  0.20],
        [0.60, -0.06,  0.06, -0.03,  0.00, 0,  1.40],
        [0.82, -0.01, -0.01,  0.00,  0.00, 0,  0.20],
        [1.00,  0.00,  0.00,  0.00,  0.00, 0,  0.00],
      ] },
      { name: 'standDrop', dur: 0.76, keys: [
        [0.00,  0.10,  0.12,  0.03,  0.35, 0,  2.60],
        [0.32,  0.02,  0.14, -0.06,  0.05, 0,  1.20],
        [0.62, -0.04,  0.04, -0.03,  0.00, 0, -0.30],
        [0.84,  0.00,  0.00,  0.00,  0.00, 0,  0.10],
        [1.00,  0.00,  0.00,  0.00,  0.00, 0,  0.00],
      ] },
    ],
    // 蹲下：贴地、快收
    crouch: [
      { name: 'crouchQuick', dur: 0.56, keys: [
        [0.00,  0.05, -0.08,  0.02,  0.00, 0, -1.20],
        [0.34,  0.00,  0.08, -0.04,  0.00, 0,  0.90],
        [0.68,  0.00,  0.00, -0.02,  0.00, 0,  0.20],
        [1.00,  0.00,  0.00,  0.00,  0.00, 0,  0.00],
      ] },
      { name: 'crouchFlip', dur: 0.60, keys: [
        [0.00, -0.08, -0.06,  0.03, -0.90, 0, -1.00],
        [0.30, -0.02,  0.08, -0.05,  0.35, 0,  0.70],
        [0.62,  0.02,  0.02, -0.02,  0.00, 0,  0.25],
        [1.00,  0.00,  0.00,  0.00,  0.00, 0,  0.00],
      ] },
      { name: 'crouchSide', dur: 0.62, keys: [
        [0.00, -0.16, -0.04,  0.02,  0.00, 0,  2.20],
        [0.34, -0.06,  0.06, -0.06,  0.00, 0,  0.90],
        [0.68,  0.02,  0.00, -0.02,  0.00, 0,  0.10],
        [1.00,  0.00,  0.00,  0.00,  0.00, 0,  0.00],
      ] },
    ],
    // 冲刺：入画方向更横、转数更多
    sprint: [
      { name: 'sprintWide', dur: 0.62, keys: [
        [0.00,  0.16, -0.02,  0.03,  0.00, 0,  3.20],
        [0.30,  0.02,  0.10, -0.08,  0.00, 0,  1.40],
        [0.64, -0.06,  0.02, -0.03,  0.00, 0, -0.20],
        [1.00,  0.00,  0.00,  0.00,  0.00, 0,  0.00],
      ] },
      { name: 'sprintDouble', dur: 0.72, keys: [
        [0.00,  0.12, -0.08,  0.03,  0.00, 0, -5.00],
        [0.32,  0.02,  0.10, -0.06,  0.00, 0,  0.40],
        [0.66, -0.02,  0.01, -0.03,  0.00, 0,  1.40],
        [1.00,  0.00,  0.00,  0.00,  0.00, 0,  0.00],
      ] },
      { name: 'sprintOver', dur: 0.66, keys: [
        [0.00,  0.00,  0.12,  0.03, -0.30, 0,  3.40],
        [0.30, -0.04,  0.10, -0.08,  0.00, 0,  1.30],
        [0.62, -0.06, -0.06, -0.03,  0.00, 0, -0.40],
        [1.00,  0.00,  0.00,  0.00,  0.00, 0,  0.00],
      ] },
    ],
  };

  /**
   * 检视动作表：V 键循环 3 种（对标视频的 3 种检视）。
   * 同样是屏幕空间关键帧；rx 朝镜头翻、ry 绕竖轴翻面、rz 画面内转。
   */
  static MELEE_INSPECTS = [
    { name: 'inspectSlow', dur: 2.4, keys: [
      [0.00,  0.00,  0.00,  0.00, 0.00, 0.00, 0.00],
      [0.22, -0.06,  0.12, -0.05, 0.05, 0.60, 0.20],
      [0.45, -0.08,  0.14, -0.06, 0.05, 0.90, 0.30],
      [0.68, -0.04,  0.10, -0.04, 0.02, 0.50, 0.20],
      [0.85, -0.01,  0.02, -0.01, 0.00, 0.10, 0.00],
      [1.00,  0.00,  0.00,  0.00, 0.00, 0.00, 0.00],
    ] },
    { name: 'inspectFlip', dur: 2.0, keys: [
      [0.00,  0.00,  0.00,  0.00, 0.00, 0, 0.00],
      [0.20, -0.03,  0.12, -0.04, 0.00, 0.00, 0.20],
      [0.45, -0.03,  0.14, -0.06, 0.00, 3.14, 0.00],
      [0.62, -0.03,  0.14, -0.06, 0.00, 3.14, 0.00],
      [0.82, -0.01,  0.06, -0.02, 0.00, 1.20, 0.10],
      [1.00,  0.00,  0.00,  0.00, 0.00, 0.00, 0.00],
    ] },
    { name: 'inspectFlourish', dur: 2.6, keys: [
      [0.00,  0.00,  0.00,  0.00, 0.00, 0, 0.00],
      [0.18, -0.04,  0.08, -0.06, 0.00, 0, 0.60],
      [0.35, -0.06,  0.10, -0.10, 0.00, 0, 2.40],
      [0.52, -0.06,  0.10, -0.10, 0.00, 0, 4.20],
      [0.70, -0.04,  0.06, -0.06, 0.00, 0, 5.90],
      [0.85, -0.01,  0.02, -0.02, 0.00, 0, 6.28],
      [1.00,  0.00,  0.00,  0.00, 0.00, 0, 6.28],
    ] },
  ];

  /** 关键帧采样：[dx,dy,dz,rx,ry,rz]，smoothstep 缓动 */
  static sampleMove(def, t) {    const k = def.keys;
    let i = 0;
    while (i < k.length - 2 && t > k[i + 1][0]) i++;
    const a = k[i], b = k[i + 1] || k[i];
    const span = Math.max(1e-6, b[0] - a[0]);
    let u = Math.min(1, Math.max(0, (t - a[0]) / span));
    u = u * u * (3 - 2 * u);                 // smoothstep
    const out = [];
    for (let j = 1; j <= 6; j++) out.push(a[j] + ((b[j] ?? a[j]) - a[j]) * u);
    return out;
  }

  /**
   * 绝对姿态采样：关键帧 = [t, x,y,z, rx,ry,rz, scale?]（位置绝对，旋转绝对欧拉，scale 可选）
   * def.linRy = true 时 ry 走线性（匀速转动），其余通道仍用 smoothstep 缓动。
   */
  static samplePose(def, t) {
    const k = def.keys;
    let i = 0;
    while (i < k.length - 2 && t > k[i + 1][0]) i++;
    const a = k[i], b = k[i + 1] || k[i];
    const span = Math.max(1e-6, b[0] - a[0]);
    const lin = Math.min(1, Math.max(0, (t - a[0]) / span));
    const u = lin * lin * (3 - 2 * lin);
    const out = [];
    for (let j = 1; j <= 6; j++) {
      const uu = def.linRy && j === 5 ? lin : u;
      out.push(a[j] + ((b[j] ?? a[j]) - a[j]) * uu);
    }
    if (k[0].length > 7) {
      const sa = a[7] ?? 1, sb = b[7] ?? sa;
      out.push(sa + (sb - sa) * u);
    }
    return out;
  }

  /**
   * V 原地转刀：
   * 握持 → 翻面位 [-0.13, -0.175, -0.365] / ry -180° → 回到握持（ry -370° ≡ -10°）。
   * 关键帧时间按 170° : 190° 分配（0.472），两段 ry 都是线性，
   * 于是整段是同一个角速度，中间既不停顿也不突然减速。
   */
  static MELEE_TWIRL = {
    dur: 0.34,
    linRy: true,
    keys: [
      [0.000,  0.005, -0.165, -0.365, -155,  -10.0, -83],
      [0.472, -0.130, -0.175, -0.365, -155, -180.0, -83],
      [1.000,  0.005, -0.165, -0.365, -155, -370.0, -83],
    ],
  };

  /**
   * 匕首两段攻击（绝对关键帧）：
   * 握持 → 第一段 A（较慢出刀）→ 停顿 → 第二段 B（原速）→ 停顿 → 回握持。
   * 两端都落在 hip，所以出手/收招与常态持刀无缝衔接。
   * 时间轴（dur 0.73s）：0 → 0.21 A → 停 0.09 → 0.42 B → 停 0.09 → 0.73 回握持。
   */
  static MELEE_ATTACK1 = {
    dur: 0.73,
    // 第二段起手：出伤 + 震屏 + 刀声都从这一刻起
    damageAt: 0.42,
    shakeAt: 0.42,
    shakeAmt: 1.0,
    kickX: 0.024,   // 抬头方向的小冲击（弧度）
    kickZ: 0.008,   // 带一点左右歪
    soundAt: 0.42,
    keys: [
      [0.00,  0.005, -0.165, -0.365, -155, -10, -83, 0.58],
      [0.29, -0.150, -0.105, -0.355, -136, -48, -47, 0.58],
      [0.42, -0.150, -0.105, -0.355, -136, -48, -47, 0.58],
      [0.58, -0.055, -0.105, -0.465, -136, -48, -47, 0.58],
      [0.72, -0.055, -0.105, -0.465, -136, -48, -47, 0.58],
      [1.00,  0.005, -0.165, -0.365, -155, -10, -83, 0.58],
    ],
  };


  /**
   * 快速近战（持枪时按 F）：枪身近战捅击的**相对**关键帧（meleeMove 用）。
   * 动作：枪身绕垂直轴转 90°（ry），枪口摆向右侧、枪身横在眼前，然后沿视线向前捅。
   * [t, dx,dy,dz, rx,ry,rz]，首末帧归零，不影响正常持枪姿态。
   */
  static QUICK_MELEE = {
    dur: 0.46,
    impactAt: 0.18,
    keys: [
      [0.00,  0.000,  0.000,  0.000, 0, 0.0000, 0],
      [0.20, -0.020,  0.025, -0.030, 0, 2.3562, 0],   // 横转 135°，略后拉蓄力
      [0.40, -0.010,  0.000,  0.380, 0, 2.3562, 0],   // 朝相机方向顶出（几乎贴脸）
      [0.50, -0.010,  0.000,  0.370, 0, 2.3562, 0],   // 到位短暂停留
      [1.00,  0.000,  0.000,  0.000, 0, 0.0000, 0],
    ],
  };

  /** Rivnation 三段攻击：握持 → 上段 → 中段 → 下段 → 快速回握持（用户调参值） */
  static MELEE_ATTACK2 = {
    dur: 0.92,
    // 第二段（高举后开始往下挥）起手出伤，震屏留在第三段落点
    damageAt: 0.36,
    soundAt: 0.36,
    shakeAt: 0.60,
    shakeAmt: 1.0,
    kickX: 0.026,
    kickZ: 0.010,
    keys: [
      [0.00,  0.010, -0.210, -0.380, -155,   4,  -83, 0.58],
      [0.18, -0.110, -0.070, -0.305,  -80, -81,  -97, 0.58],
      [0.36, -0.115, -0.105, -0.400, -175, -91,  -97, 0.58],
      [0.54, -0.100, -0.235, -0.400, -210, -87,  -97, 0.58],
      [0.64, -0.100, -0.235, -0.400, -210, -87,  -97, 0.58],
      [1.00,  0.010, -0.210, -0.380, -155,   4,  -83, 0.58],
    ],
  };

  /** Rivnation 转刀：握持 → 中间翻面位 → 转回握持（ry 连续负向） */
  static MELEE_TWIRL2 = {
    dur: 0.40,
    linRy: true,
    keys: [
      [0.00,  0.010, -0.210, -0.380, -155,    4, -83],
      [0.50, -0.165, -0.185, -0.380, -180, -180, -99],
      [1.00,  0.010, -0.210, -0.380, -155, -364, -83],
    ],
  };

  /** 新传家宝 Rivnation：切刀入画（出场先停顿）→ 到握持位后继续旋转回 hip */
  static MELEE_DRAW2 = {
    dur: 0.8,
    keys: [
      [0.00, -0.15,  0.005, -1.200, -155,   4, -83],
      [0.10, -0.15,  0.005, -1.200, -155,   4, -83],
      [0.424, -0.15, -0.170, -0.935, -155, -60, -83],
      [0.694,  0.01, -0.210, -0.380, -155, -180, -83],
      [1.00,  0.01, -0.210, -0.380, -155, -364, -83],
    ],
  };

  /** 按当前传家宝的 POSE 生成通用转刀轨迹；匕首和球棒各有精确关键帧 */
  static twirlFor(id = 'knife') {
    if (id === 'knife') return WeaponSystem.MELEE_TWIRL;
    if (id === 'knife2') return WeaponSystem.MELEE_TWIRL2;
    const p = WeaponSystem.POSE[id] || WeaponSystem.POSE.knife;
    const hip = p.hip, ads = p.ads;
    const hr = hip[2], ar = ads[2];
    return {
      dur: 0.4,
      keys: [
        [0.00, hip[1][0], hip[1][1], hip[1][2], hr[0], hr[1], hr[2]],
        [0.32, ads[1][0], ads[1][1], ads[1][2], ar[0], ar[1], ar[2]],
        [0.66, hip[1][0], hip[1][1], ads[1][2], hr[0], hr[1] - 180, hr[2]],
        [1.00, hip[1][0], hip[1][1], hip[1][2], hr[0], hr[1] - 360, hr[2]],
      ],
    };
  }

  static POSE = {
    ar: {
      // R-99 构图（2026-12-12 用户 tune.html 分瞄具标定）
      hip: [ 0.90, [ -0.038, -0.25, -0.439 ], [ -90, 180, 0 ] ],
      ads: [ 1.45, [ -0.291, -0.376, -0.578 ], [ -88.8, -180, 0 ] ],
      adsByOptic: {
        iron: [ 1.45, [ -0.29, -0.356, -0.543 ], [ -87.6, -180, 0 ] ],
        '1x': [ 1.45, [ -0.291, -0.376, -0.578 ], [ -88.8, -180, 0 ] ],
        '2x': [ 1.45, [ -0.29, -0.379, -0.5 ], [ -91.3, -180, 0 ] ],
      },
    },
    smg: {
      // Nemesis 构图（2026-12-12 用户 tune.html 分瞄具终版标定）
      hip: [ 0.90, [ -0.038, -0.25, -0.526 ], [ -90, 180, 0 ] ],
      ads: [ 1.32, [ -0.264, -0.308, -0.513 ], [ -94.7, -180, 0 ] ],
      adsByOptic: {
        '1x': [ 1.32, [ -0.265, -0.308, -0.559 ], [ -95.3, -180, 0 ] ],
        '2x': [ 1.32, [ -0.264, -0.308, -0.513 ], [ -94.7, -180, 0 ] ],
        '3x': [ 1.32, [ -0.264, -0.301, -0.559 ], [ -91.5, -180, 0 ] ],
      },
    },
    shotgun: {
      // Peacekeeper 构图（2026-12-08 用户 tune.html 标定）
      hip: [ 0.85, [ -0.077, -0.239, -0.33 ], [ -89.2, 180, 9.2 ] ],
      ads: [ 1.45, [ -0.29, -0.385, -0.483 ], [ -90.9, -180, 0 ] ],
    },
    sniper: {
      // KRABER 构图（2026-12-08 用户 tune.html 标定）
      hip: [ 0.78, [ -0.077, -0.165, -0.41 ], [ 0, 172.3, 0 ] ],
      ads: [ 1.0, [ -0.24, -0.3, -0.58 ], [ 0, -180, 0 ] ],
    },
    laser: {
      // CHARGERIFLE 腰射构图（2026-12-08 用户 tune.html 标定）
      hip: [ 0.45, [ 0, -0.105, -0.207 ], [ 0, 160, 0 ] ],
      // 开镜构图：专门为「激光在镜心竖直向下」调的。
      // 光束起点是枪口 `_muzzleWorld()`，终点是准心命中点（恒在镜心），
      // 所以只有把枪口挪到镜心**正下方同一条竖线**上，画面才是「从镜心竖直向下」的一道光。
      //   x = -0.14 → 枪口屏幕 x 与镜心对齐（dx=0，实测 5 档全为 0）
      //   y = -0.18 → 枪口在镜心下方约 81px，光束从中心往下拉
      //   z / scale / 朝向沿用旧值：z 一动 x 的对齐就破（透视）
      ads: [ 0.7, [ -0.14, -0.18, -0.62 ], [ 0, -180, 0 ] ],
    },
    prowler: {
      // 猎兽构图（2026-12-12 用户 tune.html 分瞄具标定）
      hip: [ 0.90, [ -0.038, -0.25, -0.439 ], [ -90, 180, 0 ] ],
      ads: [ 1.63, [ -0.329, -0.414, -0.635 ], [ -92, -180, 0 ] ],
      adsByOptic: {
        iron: [ 1.63, [ -0.328, -0.408, -0.612 ], [ -86.9, -180, 0 ] ],
        '1x': [ 1.63, [ -0.329, -0.414, -0.635 ], [ -92, -180, 0 ] ],
        '2x': [ 1.63, [ -0.329, -0.415, -0.537 ], [ -93, -180, 0 ] ],
      },
    },
    havoc: {
      // 哈沃克构图（2026-12-12 用户 tune.html 分瞄具终版标定；换弹先抬枪到 HAVOC_REL_*）
      hip: [ 0.90, [ -0.038, -0.25, -0.526 ], [ -90, 180, 0 ] ],
      ads: [ 1.32, [ -0.264, -0.315, -0.466 ], [ -94, -180, 0 ] ],
      adsByOptic: {
        '1x': [ 1.32, [ -0.265, -0.315, -0.494 ], [ -94, -180, 0 ] ],
        '2x': [ 1.32, [ -0.264, -0.315, -0.466 ], [ -94, -180, 0 ] ],
        '3x': [ 1.39, [ -0.278, -0.331, -0.55 ], [ -94, -180, 0 ] ],
      },
    },
    knife: {
      // 常态握持（用户 2026-11-28 调参值）
      hip: [ 0.58, [ 0.005, -0.165, -0.365 ], [ -155, -10, -83 ] ],
      // 攻击目标：保留旧值，现役攻击已改为 MELEE_ATTACK1 绝对关键帧
      ads: [ 0.58, [ -0.09, -0.132, -0.454 ], [ -153.8, -58.5, -76.9 ] ],
    },
    knife2: {
      // RIVNATION 握持位（用户 2026-11-28 调参值）
      hip: [ 0.58, [ 0.01, -0.21, -0.38 ], [ -155, 4, -83 ] ],
      ads: [ 0.58, [ -0.09, -0.132, -0.454 ], [ -153.8, -58.5, -76.9 ] ],
    },
  };

  constructor(camera, scene, physics, player, audio, hud) {
    this.camera = camera;
    this.scene = scene;
    this.physics = physics;
    this.player = player;
    this.audio = audio;
    this.hud = hud;

    this.enemies = [];
    this.weaponMods = defaultWeaponMods();
    this.effectiveWeapons = {};
    this._rebuildEffectiveWeapons();
    this.current = 'ar';
    this.def = this.getWeaponDef(this.current);
    this.meleeChoice = 'knife';
    this.batColor = 'original';
    this.prowlerSkin = 'original';
    this._prowlerSkinTex = {};
    this.r99Skin = 'original';
    this._r99SkinTex = {};
    this.peacekeeperSkin = 'original';
    this._pkSkinTex = {};
    this._r99Hue = Math.random();
    this._r99HueTarget = Math.random();
    this._r99HueTimer = 0;

    this.mag = this.def.mag;
    this.reserve = this.def.reserve;
    // 停火后的总伤害：记录本次连续射击的伤害，停火 0.3s 后显示 1s
    this.magDamage = 0;
    this._shotsInString = 0;
    this._stringIdle = 0;
    // 后坐力图案计数：与伤害统计的 _shotsInString 分开维护
    this._recoilIndex = this._recoilIndex || 0;
    this._recoilIdle = 0;
    this._lastDamageScreen = null;

    this.fireTimer = 0;
    this.reloading = 0;
    this.reloadTotal = 0;
    this.reloadMode = 'full';
    this.magOut = false;
    this._recoilIndex = 0;
    this._recoilIdle = 0;
    this.segmentedReload = false;
    this.adsT = 0;
    this.adsInput = false;
    this.adsConverge = 0;
    this.scopeZoom = 0;
    this.shotgunSpin = null;
    this.spread = this.def.hipSpread;
    this.bloom = 0;
    this._scopeHidden = false;
    this.burst = 0;
    this.burstActive = false;
    this.burstLeft = 0;
    this.burstTimer = 0;
    this.lastShot = 1;
    this.switchT = 0;
    this.meleePose = null;
    this.meleeTwirlAnim = null;
    this._absBlend = null;
    this._quickMelee = null;
    this.meleeDrawAbs = null;
    this.meleeAttackAnim = null;
    this._autoInspect = false;       // 切到刀后等入画结束自动检视一次

    this.recoilPitch = 0;
    this.recoilYaw = 0;
    // Apex 抖枪（Recoil Smoothing）准心手动角速度追踪（rad/s，仅统计玩家输入，不被枪口上跳自激）
    this._aimYawRate = 0;
    this._aimPitchRate = 0;
    this.kick = 0;
    this.kickVel = 0;
    this.swayX = 0;
    this.swayY = 0;
    this.swayTargetX = 0;
    this.swayTargetY = 0;
    this.bobT = 0;

    this.shots = 0;
    this.hits = 0;
    this.headshots = 0;
    this.player.stats = { shots: 0, hits: 0, heads: 0 };

    // ---- 枪模 ----
    this.muzzleLight = new THREE.PointLight(0x8fe8ff, 0, 5.5, 2);
    this.scene.add(this.muzzleLight);

    this.flash = new THREE.Mesh(
      new THREE.PlaneGeometry(0.32, 0.32),
      new THREE.MeshBasicMaterial({
        map: this._flashTexture(), transparent: true, blending: THREE.AdditiveBlending,
        depthWrite: false, side: THREE.DoubleSide, opacity: 0,
      })
    );
    this.scene.add(this.flash);

    this.tracers = [];
    this.tracerGeo = new THREE.CylinderGeometry(0.0085, 0.003, 1, 5, 1, true);
    this.tracersPool = [];
    for (let i = 0; i < 24; i++) {
      const m = new THREE.Mesh(
        this.tracerGeo,
        new THREE.MeshBasicMaterial({ color: 0x8ff0ff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false })
      );
      m.visible = false;
      this.scene.add(m);
      this.tracersPool.push({ mesh: m, life: 0 });
    }

    // 弹丸模式：visual = 即时伤害 + 飞行曳光；full = 飞行/下坠后结算伤害
    this.ballisticsMode = 'visual';
    this.projectiles = [];
    this.volleys = [];
    this.projectileGeo = new THREE.CylinderGeometry(0.036, 0.014, 1, 5, 1, true);

    this.shells = [];
    this.shellGeo = new THREE.BoxGeometry(0.018, 0.018, 0.045);
    this.shellMat = new THREE.MeshStandardMaterial({ color: 0xc9a227, metalness: 0.9, roughness: 0.35 });

    this.impacts = [];
    this.impactMat = new THREE.MeshBasicMaterial({ color: 0x9ff5ff, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false });

    this.viewModelRoot = new THREE.Group();
    this.viewModelRoot.position.set(0.19, -0.185, -0.66);
    // 枪模独立场景：与关卡光照/雾/后处理解耦，彻底避免近景被霓虹灯过曝
    this.vmScene = new THREE.Scene();
    this.vmCamera = new THREE.PerspectiveCamera(
      70, window.innerWidth / Math.max(1, window.innerHeight), 0.01, 10
    );
    this.vmCamera.layers.enable(1);   // 枪模在 layer 1
    this.vmScene.add(this.viewModelRoot);
    this.viewModelRoot.visible = false;   // 解包模型就位前不显示（避免开始界面露方块枪）
    // 枪模不吃关卡 IB​L：夜城环境是品红/青，金属面会被整片染色
    this.vmScene.environment = null;
    this.adsSightRoot = null;
    this.sightRoots = {};                      // 每把枪各自的开镜锚点
    this.ammoState = Object.fromEntries(
      Object.entries(WEAPONS).map(([id, w]) => [id, { mag: w.mag, magOut: false }])
    );
    this.holsterTimer = Object.fromEntries(Object.keys(WEAPONS).map((id) => [id, 0])); // 未使用时自动装填计时
    this._spinup = 0; // 哈沃克蓄力预热进度（0..1）
    this._spinupHold = 0; // 哈沃克松手蓄力保持计时（s）
    this._havocTriggerHeld = false; // 哈沃克当前帧是否处于蓄力/开火按住状态
    this._havocSpinVel = 0; // 哈沃克弹匣旋转角速度（rad/s）
    this._havocHeat = 0; // 哈沃克枪身熔岩发亮热度（0..1.15）
    this._nemesisCharge = 0; // 复仇女神开火充能紫光亮度（0..1）
    this._nemesisHold = 0; // 复仇女神停火紫光保持计时（s）
    this._nemesisArcFlash = 0; // 复仇女神开火闪电瞬时脉冲（0..1）
    this._havocArcFlash = 0; // 哈沃克开火闪电瞬时脉冲（0..1）
    this._chokeHold = 0; // 和平守护者关镜收束保持计时（s）
    this._prowlerSpinVel = 0; // 猎兽液冷管开火旋转角速度（rad/s）
    this.loadout = ['ar', 'smg'];
    this.reactiveTier = 0;
    this.weaponKills = {}; // 击杀进化计数按枪械独立统计（不随玩家共享，仅死亡清零）
    this.weaponDamage = {}; // 600 伤害武器升级累计（havoc 免蓄力 / smg 充能+1/2 / prowler 全自动）
    this.weaponUpgraded = {}; // 已达成 600 伤害解锁升级的武器
    this.weaponAltMode = {}; // B 键模式切换状态（true=升级模式：哈沃克免蓄力 / 猎兽全自动）
    this._reactiveVis = 0;
    this._reactiveFlash = 0;
    this._reactiveTime = 0;
    this.emissiveMats = [];
    // 击杀反应贴图（Apex R-99 Cutting Edge：ilm_0/1 为 2K 缝隙遮罩必须 flipY=false，ilm_2 为 512 无缝流动能量噪波）
    const texLoader = new THREE.TextureLoader();
    this.tierTextures = [0, 1, 2].map((i) => {
      const t = texLoader.load(`./assets/tex/r99_ilm_${i}.png`);
      t.colorSpace = THREE.NoColorSpace;
      t.flipY = false;
      if (i === 2) {
        t.wrapS = THREE.RepeatWrapping;
        t.wrapT = THREE.RepeatWrapping;
      }
      return t;
    });
    this._r99Uniforms = {
      uReactiveMask0: { value: this.tierTextures[0] },
      uReactiveNoise: { value: this.tierTextures[2] },
      uReactiveLevel: { value: 0 },
      uReactiveFlash: { value: 0 },
      uReactiveTime: { value: 0 },
      uEdgeCol: { value: new THREE.Color(0.16, 0.36, 0.96) },
      uMidCol: { value: new THREE.Color(0.32, 0.66, 1.00) },
      uCoreCol: { value: new THREE.Color(0.56, 0.84, 1.00) },
      uRainbow: { value: 0 },
      uVeinMask: { value: this.tierTextures[0] },
    };
    this.models = {
      ar: buildViewModel('rifle'),
      smg: buildViewModel('smg'),
      shotgun: buildViewModel('shotgun'),
      sniper: buildViewModel('rifle'),   // 解包模型未就位时的占位（CS 式开镜会隐藏视图模型）
      laser: buildViewModel('rifle'),    // 激光枪占位
      prowler: new THREE.Group(),        // 按需懒加载占位
      havoc: new THREE.Group(),          // 按需懒加载占位
    };
    this.models.prowler.visible = false;
    this.models.havoc.visible = false;
    this.viewModelRoot.scale.setScalar(0.62);
    this.viewModelRoot.add(
      this.models.ar, this.models.smg, this.models.shotgun,
      this.models.sniper, this.models.laser, this.models.prowler, this.models.havoc
    );
    // 枪模独占 layer 1：场景霓虹灯（layer 0）不会照亮它，避免近景过曝
    this.viewModelRoot.traverse((o) => o.layers.set(1));
    this.camera.layers.enable(1);
    this.models.smg.visible = false;
    this.models.shotgun.visible = false;
    this.models.sniper.visible = false;
    this.models.laser.visible = false;
    this.currentModel = this.models.ar;

    // 枪模专属平衡三点光 + 半球天光：
    // 此前主光(54)放在右手枪背面的右侧 +X，且 cast2glb --rotx -90 漏转法线导致持枪可见的左侧与顶面背光发暗，
    // 只有快速近战横转 135° 时才转进主光变亮；现改为主光左上方照亮可见面 + 右前补光 + 天地漫反射，持枪与近战亮度一致。
    const keyLight = new THREE.DirectionalLight(0xf6f9ff, 10.5);
    keyLight.position.set(-0.55, 1.0, 0.95);
    const fillLight = new THREE.DirectionalLight(0xd8e6ff, 7.0);
    fillLight.position.set(0.85, 0.45, 0.65);
    const rimLight = new THREE.DirectionalLight(0xa6c8ff, 4.2);
    rimLight.position.set(-0.6, 0.25, -0.9);
    const vmHemi = new THREE.HemisphereLight(0xeef4ff, 0x5c7292, 4.6);
    this.vmScene.add(keyLight, fillLight, rimLight, vmHemi);

    this.equip('ar');
  }

  _flashTexture() {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.25, 'rgba(160,240,255,0.9)');
    g.addColorStop(0.6, 'rgba(60,180,255,0.25)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    // 星芒
    ctx.strokeStyle = 'rgba(200,250,255,0.85)';
    ctx.lineWidth = 3;
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.2;
      ctx.beginPath();
      ctx.moveTo(64, 64);
      ctx.lineTo(64 + Math.cos(a) * 60, 64 + Math.sin(a) * 60);
      ctx.stroke();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  setEnemies(list) {
    this.enemies = list;
  }

  setBallisticsMode(mode) {
    this.ballisticsMode = ['hitscan', 'visual', 'full'].includes(mode) ? mode : 'visual';
  }

  /** 设置携带枪械：最多两把，自动去重；支持未懒加载完的新枪占位，当前枪不在新配置里时切到第一把 */
  setLoadout(list) {
    const ids = Array.isArray(list)
      ? list.filter((id) => ALL_WEAPONS[id] && ALL_WEAPONS[id].kind !== 'melee')
      : [];
    const uniq = [];
    for (const id of ids) {
      if (!uniq.includes(id)) uniq.push(id);
      if (uniq.length >= 2) break;
    }
    this.loadout = uniq.length ? uniq : ['ar'];
    for (const id of this.loadout) {
      if (!this.models[id]) {
        const ph = new THREE.Group();
        ph.visible = false;
        this.models[id] = ph;
        this.viewModelRoot.add(ph);
      }
    }
    if (this.def && this.def.kind !== 'melee' && !this.loadout.includes(this.current)) {
      this.equip(this.loadout[0]);
    }
  }

  getWeaponMod(id = this.current) {
    const wid = id || this.current;
    return (this.weaponMods && this.weaponMods[wid]) || { optic: DEFAULT_WEAPON_OPTIC[wid] || null, curse: 'none' };
  }

  getWeaponDef(id = this.current) {
    const wid = id || this.current;
    return (this.effectiveWeapons && this.effectiveWeapons[wid]) || ALL_WEAPONS[wid];
  }

  getActiveOptic(id = this.current) {
    const mod = this.getWeaponMod(id);
    return mod ? (mod.optic || null) : null;
  }

  /** 根据每把枪的定制瞄具与诅咒配件生成运行时有效参数 */
  _rebuildEffectiveWeapons() {
    const map = {};
    for (const id of Object.keys(ALL_WEAPONS)) {
      const base = ALL_WEAPONS[id];
      if (!base) continue;
      const eff = { ...base };
      if (base.kind !== 'melee') {
        const mod = this.getWeaponMod(id);
        const spec = mod && mod.optic ? OPTIC_SPECS[mod.optic] : null;
        if (spec) {
          eff.adsFov = spec.adsFov;
          eff.adsZoom = spec.adsZoom || null;
          eff.adsSensScale = spec.adsSensScale;
        }
        const delta = CURSE_MAG_DELTA[id] || 0;
        const curse = (mod && mod.curse) || 'none';
        if (curse === 'laser' && (id === 'ar' || id === 'prowler')) {
          eff.reloadTime = base.reloadTime * 0.7;
          eff.reloadEmptyTime = base.reloadEmptyTime * 0.7;
          eff.adsRecoilCurse = 1.5;
          eff.adsShakeCurse = 1.0;
        } else if (curse === 'barrel' && (id === 'smg' || id === 'havoc')) {
          eff.damageHead = (base.damageHead ?? base.damage) + 2;
          eff.hipSpread = base.hipSpread * 1.3;
        } else if (curse === 'mag') {
          eff.mag = base.mag + delta;
          eff.reloadTime = base.reloadTime * 1.2;
          eff.reloadEmptyTime = base.reloadEmptyTime * 1.2;
        } else if (curse === 'stock') {
          eff.mag = Math.max(1, base.mag - delta);
          eff.moveSpeedScale = 1.16;
          eff.adsMove = 1 / 1.16; // 1.16 × (1/1.16) = 1.0：开镜移速与原持枪腰射移速一致
          if (id === 'sniper') {
            eff.rpm = base.rpm * 1.3;
            eff.reloadTime = base.reloadTime / 1.3;
            eff.reloadEmptyTime = base.reloadEmptyTime / 1.3;
          } else if (id === 'laser') {
            eff.chargeTime = base.chargeTime / 1.3;
            eff.hitInterval = base.hitInterval / 1.3;
            eff.reloadTime = base.reloadTime / 1.3;
            eff.reloadEmptyTime = base.reloadEmptyTime / 1.3;
          }
        }
      }
      map[id] = eff;
    }
    this.effectiveWeapons = map;
  }

  setWeaponMods(mods) {
    const prevMax = {};
    for (const id of Object.keys(WEAPONS)) {
      prevMax[id] = (this.getWeaponDef(id) && this.getWeaponDef(id).mag) || WEAPONS[id].mag;
    }
    this.weaponMods = normalizeWeaponMods(mods);
    this._rebuildEffectiveWeapons();
    for (const id of Object.keys(WEAPONS)) {
      const nextMax = this.getWeaponDef(id).mag;
      const st = this.ammoState && this.ammoState[id];
      if (st) {
        if (st.mag === prevMax[id]) st.mag = nextMax;
        else st.mag = Math.min(st.mag, nextMax);
      }
    }
    if (this.current && this.effectiveWeapons[this.current]) {
      const oldMax = prevMax[this.current];
      this.def = this.getWeaponDef(this.current);
      if (this.def.kind !== 'melee') {
        if (this.mag === oldMax) this.mag = this.def.mag;
        else this.mag = Math.min(this.mag, this.def.mag);
        if (this.ammoState) this.ammoState[this.current] = { mag: this.mag, magOut: this.magOut };
      }
      if (this.player) {
        this.player.speedScale = (this.def.kind === 'melee') ? 1.16 : (this.def.moveSpeedScale ?? 1.0);
      }
      if (this.hud) this.hud.setWeapon(this.def, this.mag, this.reserve);
    }
    this._syncAllOpticMeshes();
  }

  _syncOpticMesh(id, targetRoot = null) {
    const m = targetRoot || (this.models && this.models[id]);
    if (!m || !m.userData) return;
    const groups = m.userData.sightGroups;
    if (groups) {
      const defOpt = DEFAULT_WEAPON_OPTIC[id] || null;
      const active = this.getActiveOptic(id) || defOpt;
      if (active) {
        for (const k of ['iron', '1x', '2x', '3x']) {
          for (const o of (groups[k] || [])) o.visible = (k === active);
        }
        const tri = id === 'ar' && m.userData.r99AmmoTriangle;
        if (tri && tri.mesh) {
          tri.mesh.visible = (active === 'iron');
        }
        return;
      }
    }
    const meshes = m.userData.opticMeshes;
    if (!meshes || !meshes.length) return;
    const hide = this.getActiveOptic(id) === 'iron';
    for (const o of meshes) o.visible = !hide;
  }

  _syncAllOpticMeshes() {
    if (!this.models) return;
    for (const id of Object.keys(this.models)) this._syncOpticMesh(id);
  }

  /**
   * 该槽位是否「已经手持」：current 就是它，且它的模型已就位并已挂到视图根上。
   * 数字键重复按同一槽位时用它做去重——否则会再走一次 equip()，代价是
   * 重播一遍掏枪动画、打断正在进行的换弹、并多出一声切枪音效。
   * 模型未就位（解包资产没加载完 / 还在 _pendingSlot 排队）时返回 false，
   * 这样构造函数的首次 equip('ar') 初始化与补切路径都不受影响。
   */
  _slotIsHeld(id) {
    if (!id || !this.models || !this.models[id]) return false;
    if (this._unpackedMode && !this.models[id].userData?.isUnpacked) return false;
    return this.current === id && this.currentModel === this.models[id];
  }

  equip(id) {
    if (!ALL_WEAPONS[id]) return;
    if (!this.models[id]) { console.warn('[equip] 无模型，忽略', id); return; }
    // 解包资产模式下，真实模型还没就位时先别切：否则会闪一下程序化占位枪
    if (this._unpackedMode && !this.models[id].userData.isUnpacked) {
      this._pendingSlot = id;
      return;
    }
    const prev = this.current;
    // 切枪前把当前枪的弹药存下来；分段换弹期间被切走要保留“弹匣已拔出”状态
    if (this.def && this.current) {
      this._interruptReload();
      this.ammoState[this.current] = { mag: this.mag, magOut: this.magOut };
    }
    this.current = id;
    this.def = this.getWeaponDef(id);
    const saved = this.ammoState[id] || { mag: this.def.mag, magOut: false };
    this.mag = this.def.kind === 'melee' ? 0 : Math.min(saved.mag, this.def.mag);
    this.magOut = this.def.kind !== 'melee' && this.segmentedReload ? !!saved.magOut : false;
    this.reloadMode = 'full';
    this.reserve = Infinity;
    // 切走时立刻收掉激光束和蓄力音
    this._laserCycle = false;
    this._laserOn = false;
    this._laserCharge = 0;
    this._laserFlash = 0;
    this._spinup = 0;
    this._spinupHold = 0;
    this._havocTriggerHeld = false;
    this._havocSpinVel = 0;
    this._chokeHold = 0;
    this._prowlerSpinVel = 0;
    if (this.laserBeam) this.laserBeam.visible = false;
    this.audio.stopLaser?.();
    this.audio.setSpinup?.(0);
    this._stopMeleeRseq();
    this.meleeAnim = null;
    this.meleeMove = null;
    this.meleeDraw = null;
    this.meleePose = null;
    this.meleeTwirlAnim = null;
    this._absBlend = null;
    this._quickMelee = null;
    this.meleeDrawAbs = null;
    this.meleeAttackAnim = null;
    this._autoInspect = false;
    this._combo = {};
    this._comboTimer = 0;
    this._inspectCycle = this._inspectCycle || 0;
    this._lastMove = null;
    this.holsterTimer[id] = 0;
    this._tune = null;        // 切枪清空调参覆盖，回落到该枪的 POSE
    this._tuneHip = null;
    // 两档镜记忆按枪各自独立：Kraber 开在二段时切到 Charge Rifle，
    // 后者不该直接继承二段（反过来也一样）。同枪切回来仍保留上次倍率。
    this.scopeZoom = 0;
    this.reloading = 0;
    this.spread = this.def.hipSpread;
    this.magDamage = 0;
    this._shotsInString = 0;
    this._stringIdle = 0;
    // 换枪 / 换弹：后坐力图案从第一发重新开始
    this._recoilIndex = 0;
    this._recoilIdle = 0;
    this._lastDamageScreen = null;
    this.adsConverge = 0;
    this.shotgunSpin = null;
    this.bloom = 0;
    this.burst = 0;
    this.burstActive = false;
    this.burstLeft = 0;
    this.burstTimer = 0;
    this.fireTimer = 0;
    this.switchT = 0.32;
    if (ALL_WEAPONS[id].kind === 'melee') {
      this.adsSightRoot = null;
      this.emissiveMats = this.sightRoots[id + '_mats'] || [];
    } else if (this.models[id] && this.models[id].userData.isUnpacked) {
      this.viewModelRoot.updateMatrixWorld(true);
      this._refreshUnpackedAnchors(this.models[id], id);
    } else {
      this.adsSightRoot = null;
      this.emissiveMats = [];
    }
    this.burstActive = false;
    this.burstLeft = 0;
    this.burstTimer = 0;
    this.burstLock = false;
    // 切枪切换为当前这把枪自己的击杀进化档位（每把枪独立计数，仅死亡 resetReactive 时清零）
    this._applyReactive(this.getWeaponTier(id), false, id);
    this._syncWeaponUpgradeHud();
    for (const k in this.models) this.models[k].visible = k === id;
    this.currentModel = this.models[id];
    // 只显示当前武器（模型加载时按当时的 current 设过 visible，切枪后要重设）
    for (const k of Object.keys(this.models)) {
      if (this.models[k]) this.models[k].visible = (k === this.current);
    }
    this._syncOpticMesh(id);
    if (this.player) this.player.speedScale = (this.def.kind === 'melee') ? 1.16 : (this.def.moveSpeedScale ?? 1.0);
    // 切到刀：按移动状态选一套切刀动作（站/蹲/冲各 3 种）
    if (this.def.kind === 'melee' && this.models[id] && this.models[id].userData.isUnpacked) {
      this._startMeleeDraw();
      // 从别的武器切过来：入画结束后自动转一次刀（新球棒自带入画旋转，不叠加）
      if (prev && prev !== id && id !== 'knife2') this._autoInspect = true;
    }
    this.muzzleLight.color.setHex(this.def.muzzleFlash);
    this.flash.material.color.setHex(this.def.muzzleFlash);
    for (const t of this.tracersPool) t.mesh.material.color.setHex(this.def.tracerColor);
    if (this.hud) this.hud.setWeapon(this.def, this.mag, this.reserve);
    // 切到空枪：立即自动换弹，不必等开火/手动 R
    if (this.def.kind !== 'melee' && this.mag <= 0 && !this.player?.dead) {
      this.reload();
    }
  }

  /** 切刀：匕首保持通用入画；Rivnation 用自带的绝对姿态入画 + 旋转回握持 */
  _startMeleeDraw() {
    this.meleeDraw = null;
    this.meleeAnim = null;
    this.meleeTwirl = 0;
    this.meleeTwirlAnim = null;
    this.meleeAttackAnim = null;
    if (this.current === 'knife2') {
      this.meleeDrawAbs = { t: 0, dur: WeaponSystem.MELEE_DRAW2.dur, def: WeaponSystem.MELEE_DRAW2 };
      this.switchT = Math.max(this.switchT, WeaponSystem.MELEE_DRAW2.dur);
    } else {
      this.meleeDrawAbs = null;
      this.switchT = Math.max(this.switchT, 0.32);
    }
  }

  /** V：原地转刀——常态→ADS→HIP→原坐标，Y 同方向转到 −370° */
  inspectWeapon() {
    if (this.switchT > 0) return;
    this._autoInspect = false;
    if (this.def && this.def.kind === 'melee') {
      this._stopMeleeRseq();
      this.meleeAnim = null;
      this.meleeMove = null;
      this.meleePose = null;
      this.meleeAttackAnim = null;
      this.meleeDrawAbs = null;
      this.meleeTwirl = 0;
      const tw = WeaponSystem.twirlFor(this.current);
      this.meleeTwirlAnim = { t: 0, dur: tw.dur, def: tw };
    } else {
      this.meleeAnim = { type: 'inspect', t: 0, dur: 1.4 };
    }
  }

  /** R（刀）：已删除转刀动作 */
  spinKnife() { /* removed */ }

  getWeaponTier(weaponId = this.current) {
    const wid = weaponId || this.current;
    return Math.max(0, Math.min(3, (this.weaponKills && this.weaponKills[wid]) || 0));
  }

  isWeaponUpgraded(weaponId = this.current) {
    return !!(this.weaponUpgraded && this.weaponUpgraded[weaponId || this.current]);
  }

  isHavocTurbo() {
    return this.isWeaponUpgraded('havoc') && !!(this.weaponAltMode && this.weaponAltMode.havoc);
  }

  isProwlerAuto() {
    return this.isWeaponUpgraded('prowler') && !!(this.weaponAltMode && this.weaponAltMode.prowler);
  }

  /** 累计单把武器伤害：哈沃克/复仇女神/猎兽各自达到 600 伤害解锁专属升级 */
  addWeaponDamage(weaponId, dmg) {
    const wid = weaponId || this.current;
    const add = Number(dmg) || 0;
    if (add <= 0 || (wid !== 'havoc' && wid !== 'smg' && wid !== 'prowler')) return;
    if (!this.weaponDamage) this.weaponDamage = {};
    if (!this.weaponUpgraded) this.weaponUpgraded = {};
    if (!this.weaponAltMode) this.weaponAltMode = {};
    this.weaponDamage[wid] = (this.weaponDamage[wid] || 0) + add;
    if (!this.weaponUpgraded[wid] && this.weaponDamage[wid] >= 600) {
      this.weaponUpgraded[wid] = true;
      if (wid === 'havoc' || wid === 'prowler') this.weaponAltMode[wid] = true;
      if (wid === 'havoc') this.hud?.weaponNotice?.('涡轮增压：启用');
      else if (wid === 'smg') this.hud?.weaponNotice?.('涡轮增压：启用');
      else if (wid === 'prowler') this.hud?.weaponNotice?.('全自动模式');
    }
    this._syncWeaponUpgradeHud();
  }

  /** B 键切换开火模式：哈沃克（涡轮增压：启用/禁用）、猎兽（全自动模式/五连发模式） */
  toggleFireMode() {
    const wid = this.current;
    if (wid === 'havoc') {
      if (!this.isWeaponUpgraded('havoc')) return false;
      this.weaponAltMode.havoc = !this.weaponAltMode.havoc;
      this._spinup = 0;
      this._spinupHold = 0;
      this.audio?.setSpinup?.(0);
      this.hud?.weaponNotice?.(this.weaponAltMode.havoc ? '涡轮增压：启用' : '涡轮增压：禁用');
      this._syncWeaponUpgradeHud();
      return true;
    }
    if (wid === 'prowler') {
      if (!this.isWeaponUpgraded('prowler')) return false;
      this.weaponAltMode.prowler = !this.weaponAltMode.prowler;
      this.burstActive = false;
      this.burstLeft = 0;
      this.burstTimer = 0;
      this.hud?.weaponNotice?.(this.weaponAltMode.prowler ? '全自动模式' : '五连发模式');
      this._syncWeaponUpgradeHud();
      return true;
    }
    return false;
  }

  _syncWeaponUpgradeHud() {
    if (!this.hud) return;
    const wid = this.current;
    if (this.hud.setNemesisCharge) {
      this.hud.setNemesisCharge(wid === 'smg' ? (this._nemesisCharge || 0) : -1, this.isWeaponUpgraded('smg'));
    }
    if (this.hud.setWeaponUpgrade) {
      if (wid === 'havoc' || wid === 'smg' || wid === 'prowler') {
        this.hud.setWeaponUpgrade({
          id: wid,
          damage: Math.min(600, Math.floor((this.weaponDamage && this.weaponDamage[wid]) || 0)),
          threshold: 600,
          upgraded: this.isWeaponUpgraded(wid),
          altActive: !!(this.weaponAltMode && this.weaponAltMode[wid]),
        });
      } else {
        this.hud.setWeaponUpgrade(null);
      }
    }
  }

  resetReactive() {
    this.weaponKills = {};
    this._reactiveVis = 0;
    this._reactiveFlash = 0;
    this._havocHeat = 0;
    this._havocSpinVel = 0;
    this._nemesisCharge = 0;
    this._nemesisHold = 0;
    this.burstActive = false;
    this.burstLeft = 0;
    this.burstTimer = 0;
    this.burstLock = false;
    this._applyReactive(0, false, this.current);
  }

  /** 联机/单机通用击杀进化入口：按击杀所使用的武器独立累计（0→1→2→3 MAX） */
  onKillReactive(weaponId = this.current) {
    const wid = weaponId || this.current;
    if (!wid) return;
    if (!this.weaponKills) this.weaponKills = {};
    const next = Math.min(3, (this.weaponKills[wid] || 0) + 1);
    this.weaponKills[wid] = next;
    if (wid === this.current) this._applyReactive(next, true, wid);
  }

  switchWeapon() {
    const order = (this.loadout && this.loadout.length) ? this.loadout : ['ar'];
    if (this.def && this.def.kind !== 'melee') {
      const idx = order.indexOf(this.current);
      const next = order[(idx + 1) % order.length];
      if (next === this.current) return;
      this.equip(next);
    } else {
      this.equip(order[0]);
    }
    this.audio.playMechanical('switch');
    this.player.sensScale = 1;
  }

  /** 分段换弹：拔匣完成点（归一化时间） */
  _reloadOutThreshold() {
    return this.current === 'smg' ? 0.5 : 0.32;
  }

  _markMagOut() {
    if (this.magOut) return;
    this.magOut = true;
    this.mag = 0;
    this.ammoState[this.current] = { mag: 0, magOut: true };
    if (this.hud) this.hud.setAmmo(0, this.reserve);
  }

  /** 切走/打断换弹：如果已经拔匣，保留 magOut，当前弹匣清零 */
  _interruptReload() {
    if (this.reloading <= 0) return;
    const total = this.reloadTotal || 1;
    const t = 1 - this.reloading / total;
    if (this.segmentedReload && this.reloadMode === 'full' && !this.magOut && t >= this._reloadOutThreshold()) {
      this._markMagOut();
    }
    this.reloading = 0;
    this.reloadTotal = 0;
    this.reloadMode = 'full';
    if (this.def && this.def.kind !== 'melee') {
      this.ammoState[this.current] = { mag: this.mag, magOut: this.magOut };
      if (this.hud) this.hud.setAmmo(this.mag, this.reserve);
    }
  }

  /** 统一击杀结算：枪械和近战共用（记分、连杀、回血、快速换弹） */
  _registerKill(head = false) {
    this.onKillReactive(this.current);
    // 连杀窗口：3.5s 内连续击杀累计
    const now = performance.now();
    this.multiKill = (now - (this._lastKillAt || 0) < 3500) ? (this.multiKill || 0) + 1 : 1;
    this._lastKillAt = now;
    const base = 100 + (head ? 50 : 0);
    const bonus = this.multiKill >= 3 ? 200 : this.multiKill === 2 ? 100 : 0;
    const total = base + bonus;
    const label = this.multiKill >= 3 ? 'TRIPLE KILL' : this.multiKill === 2 ? 'DOUBLE KILL'
      : head ? 'HEADSHOT' : 'ENEMY KILLED';
    if (this.hud) {
      this.hud.addScore?.(total, `${label} +${total}`);
      this.hud.addSkull?.();
    }
    this.audio.playKill();
    this.hud?.onKill?.(head);
    // 击杀奖励：3.5 秒缓回 50 点；同时刷新快速换弹窗口
    this.player.healOnKill?.(50, 3.5);
    this.hud?.showHealPreview?.(50);
    this._grantFastReload(3000);
  }

  /** 快速换弹窗口：碎甲 / 近战命中 / 击杀 / 近战切回枪都会刷新 */
  _grantFastReload(ms = 3000) {
    const now = performance.now();
    const until = now + Math.max(0, ms);
    if (until <= (this.fastReloadUntil || 0)) return;
    this.fastReloadUntil = until;
    this.hud?.startFastReloadRing?.(Math.max(0, until - now));
  }

  /** Rivnation 球棒涂装：贴图白色区域乘算成目标颜色，黑色底不变 */
  setBatColor(id) {
    this.batColor = BAT_COLORS.some((c) => c.id === id) ? id : 'original';
    this._applyBatColor(this._knife2Mat);
  }

  /** Prowler 猎兽换色皮肤：按需懒加载 rt01/rt02 WebP 贴图替换枪身漫反射贴图，原版即时恢复内嵌贴图 */
  setProwlerSkin(id) {
    this.prowlerSkin = PROWLER_SKINS.some((s) => s.id === id) ? id : 'original';
    this._applyProwlerSkin();
  }

  _applyProwlerSkin(targetRoot = null) {
    const root = targetRoot || (this.models && this.models.prowler);
    if (!root) return;
    const skin = this.prowlerSkin || 'original';
    let tex = null;
    if (skin !== 'original') {
      if (!this._prowlerSkinTex[skin]) {
        const t = new THREE.TextureLoader().load(`./assets/tex/prowler/prowler_${skin}_col.webp`);
        t.colorSpace = THREE.SRGBColorSpace;
        t.flipY = false;
        t.anisotropy = 8;
        this._prowlerSkinTex[skin] = t;
      }
      tex = this._prowlerSkinTex[skin];
    }
    root.traverse((o) => {
      if (!o.isMesh || !o.material || !o.material.userData || !o.material.userData.prowlerSkinOrigMap) return;
      o.material.map = tex || o.material.userData.prowlerSkinOrigMap;
      o.material.needsUpdate = true;
    });
  }

  /** R-99 换色皮肤：刀刃(原版冰蓝) / 革命者(rt01 淡黄) / 神秘线圈(rt02 七彩随机变换) */
  setR99Skin(id) {
    this.r99Skin = R99_SKINS.some((s) => s.id === id) ? id : 'original';
    this._applyR99Skin();
  }

  _applyR99Skin(targetRoot = null) {
    const root = targetRoot || (this.models && this.models.ar);
    if (!root) return;
    const skin = this.r99Skin || 'original';
    let tex = null;
    if (skin !== 'original') {
      if (!this._r99SkinTex[skin]) {
        const t = new THREE.TextureLoader().load(`./assets/tex/r99/r99_${skin}_col.webp`);
        t.colorSpace = THREE.SRGBColorSpace;
        t.flipY = false;
        t.wrapS = THREE.RepeatWrapping;
        t.wrapT = THREE.RepeatWrapping;
        t.anisotropy = 8;
        this._r99SkinTex[skin] = t;
      }
      tex = this._r99SkinTex[skin];
      if (skin === 'rt02' && this._r99Uniforms) {
        if (!this._r99SkinTex.rt02_veins) {
          const vt = new THREE.TextureLoader().load('./assets/tex/r99/r99_rt02_veins.webp');
          vt.colorSpace = THREE.NoColorSpace;
          vt.flipY = false;
          vt.anisotropy = 4;
          this._r99SkinTex.rt02_veins = vt;
        }
        this._r99Uniforms.uVeinMask.value = this._r99SkinTex.rt02_veins;
      }
    }
    // 新贴图已把 spc 金属反照率烘入 col，只需轻微增益即可与刀刃原版保持同等亮度
    const gain = skin === 'rt01' ? 1.15 : 1.0;
    root.traverse((o) => {
      if (!o.isMesh || !o.material || !o.material.userData || !o.material.userData.r99SkinOrigMap) return;
      o.material.map = tex || o.material.userData.r99SkinOrigMap;
      o.material.color.setScalar(gain);
      o.material.needsUpdate = true;
    });
  }

  /** 和平捍卫者神话换色皮肤：原版 / rt01(冷灰银白) / rt02(暗紫金属) / rt03(暗红青铜) */
  setPeacekeeperSkin(id) {
    this.peacekeeperSkin = PEACEKEEPER_SKINS.some((s) => s.id === id) ? id : 'original';
    this._applyPeacekeeperSkin();
  }

  _applyPeacekeeperSkin(targetRoot = null) {
    const root = targetRoot || (this.models && this.models.shotgun);
    if (!root) return;
    const skin = this.peacekeeperSkin || 'original';
    let tex = null;
    if (skin !== 'original') {
      if (!this._pkSkinTex[skin]) {
        const t = new THREE.TextureLoader().load(`./assets/tex/peacekeeper/pk_${skin}_col.webp`);
        t.colorSpace = THREE.SRGBColorSpace;
        t.flipY = false;
        t.anisotropy = 8;
        this._pkSkinTex[skin] = t;
      }
      tex = this._pkSkinTex[skin];
    }
    root.traverse((o) => {
      if (!o.isMesh || !o.material || !o.material.userData || !o.material.userData.pkSkinOrigMap) return;
      o.material.map = tex || o.material.userData.pkSkinOrigMap;
      o.material.needsUpdate = true;
    });
  }

  _applyBatColor(mat) {
    if (!mat) return;
    const entry = BAT_COLORS.find((c) => c.id === this.batColor) || BAT_COLORS[0];
    mat.color.set(entry.hex);
    // 不再写 emissive：材质已把 emissiveIntensity 设为 0（见 _knifeMaterial 的说明）。
    // 之前这里让涂装色同时当自发光色，一旦强度被调回去就会整把武器过曝。
    mat.needsUpdate = true;
  }

  /** 设置开关；关闭时清掉所有“拔匣”状态 */
  setSegmentedReload(on) {
    this.segmentedReload = !!on;
    if (!this.segmentedReload) {
      this.magOut = false;
      this.reloadMode = 'full';
      for (const id of Object.keys(this.ammoState || {})) {
        if (this.ammoState[id]) this.ammoState[id].magOut = false;
      }
    }
  }

  /** 重生复位：清掉分段换弹状态 */
  resetReloadState() {
    this.reloading = 0;
    this.reloadTotal = 0;
    this.reloadMode = 'full';
    this.magOut = false;
    this._recoilIndex = 0;
    this._recoilIdle = 0;
    for (const id of Object.keys(this.ammoState || {})) {
      if (this.ammoState[id]) this.ammoState[id].magOut = false;
    }
  }

  reload() {
    if (this.def && this.def.kind === 'melee') return;   // 近战没有换弹
    if (this.reloading > 0) return;
    const insertOnly = !!(this.segmentedReload && this.magOut);
    if (this.mag >= this.def.mag && !insertOnly) return;
    const empty = this.mag === 0;
    const fast = performance.now() < (this.fastReloadUntil || 0);
    const base = empty ? this.def.reloadEmptyTime : this.def.reloadTime;
    const factor = insertOnly ? 0.55 : 1;    // 只插匣：时间明显更短
    this.reloadTotal = base * (fast ? 0.5 : 1) * factor;
    this.reloading = this.reloadTotal;
    this.reloadMode = insertOnly ? 'insert' : 'full';
    const usedReloadSfx = this.audio.playReload?.(this.current, { fast, insertOnly, target: this.reloadTotal, empty });
    if (!usedReloadSfx) {
      if (empty && !insertOnly) this.audio.playMechanical('empty', { fast });
      this.audio.playMechanical('reload', { fast });
    }
  }

  _finishReload() {
    this.mag = this.def.mag;                 // 备弹无限：直接补满
    this.reserve = Infinity;
    this.magOut = false;
    this.reloadMode = 'full';
    this.magDamage = 0;
    this._shotsInString = 0;
    this._stringIdle = 0;
    this._recoilIndex = 0;
    this._recoilIdle = 0;
    this._lastDamageScreen = null;
    this.ammoState[this.current] = { mag: this.mag, magOut: false };
    if (this.hud) this.hud.setAmmo(this.mag, this.reserve);
  }

  _updateSpread(dt) {
    const d = this.def;
    const p = this.player;
    const moving = clamp(p.horizontalSpeed / MOVE.runSpeed, 0, 1.4);
    const air = p.onGround ? 0 : 1;
    const converge = d.kind === 'shotgun' ? (this.adsConverge || 0) : 0;
    const adsSpreadNow = lerp(d.adsSpread, d.adsMinSpread ?? d.adsSpread, converge);
    const base = d.kind === 'shotgun' ? adsSpreadNow : lerp(d.hipSpread, adsSpreadNow, this.adsT);
    this.bloom = Math.max(0, this.bloom - d.spreadRecover * dt);
    // PEACEKEEPER 开镜或收束保持期：扩散只随收束值变化，移动/跳跃/滑铲不把圈撑大
    if (d.kind === 'shotgun' && (this.adsT > 0.01 || converge > 0.01)) {
      this.spread = clamp(base, 0, d.spreadMax);
      if (this.fireTimer <= 0 && this.lastShot > 0.22) this.burst = Math.max(0, this.burst - dt * 6);
      return;
    }
    const moveAdd = d.moveSpreadAdd * moving * lerp(1, 0.25, this.adsT);
    const airAdd = d.airSpreadAdd * air * lerp(1, 0.45, this.adsT);
    // 滑铲扩散改成可配置：霰弹枪设为 0（移动类加成都不扩大腰射散布）
    const slideAdd = p.state === 'slide'
      ? (d.slideSpreadAdd ?? 2.6) * lerp(1, 0.4, this.adsT)
      : 0;
    this.spread = clamp(base + moveAdd + airAdd + slideAdd + this.bloom, 0, d.spreadMax);
    // 开镜且 adsSpread 为 0 时钉死绝对零：移动/空中/滑铲/连射 bloom 都不再撑圈。
    // （和平守护者 adsSpread = 4.2，不满足条件，仍走它自己的收束曲线。）
    if (this.adsT >= 0.99 && d.adsSpread === 0) this.spread = 0;
    // 关闭连发时快速回正
    if (this.fireTimer <= 0 && this.lastShot > 0.22) this.burst = Math.max(0, this.burst - dt * 6);
  }

  /**
   * Apex 风格移动影响 + 交叉轴抖枪（Recoil Smoothing / Jitter Aim）：
   *   1) 准心水平移动速度（_aimYawRate > 4°/s）→ 显著减小垂直后坐（满抖降至 0.22×，即 -78%）；
   *   2) 准心垂直移动速度（_aimPitchRate > 4°/s）→ 显著减小水平后坐（满抖降至 0.25×，即 -75%）；
   *   3) 玩家移动状态影响：
   *      - 地面横移 + 水平跟枪（Apex 移动平滑）：额外压低水平后坐 0.68×、垂直 0.88×；
   *      - 地面蹲伏：整体更稳 0.86×；
   *      - 空中 / 跑墙：整体略增 1.15×；纯跑动不跟枪：略增 1.06×/1.08×。
   * 静止不动手离鼠标时严格返回 (1, 1)，完整保留原版弹道墙测图案。
   */
  _recoilModifiers() {
    const yawRate = this._aimYawRate || 0;
    const pitchRate = this._aimPitchRate || 0;
    // 交叉轴抖枪衰减（起效阈值 ~0.07 rad/s ≈ 4°/s，与 Apex Recoil Smoothing 一致）
    const tYaw = clamp((yawRate - 0.07) / 0.98, 0, 1);
    const tPitch = clamp((pitchRate - 0.07) / 0.78, 0, 1);
    let vSmooth = 1 - 0.78 * tYaw;
    let hSmooth = 1 - 0.75 * tPitch;

    const p = this.player;
    if (p) {
      const hSpd = p.horizontalSpeed || 0;
      if (!p.onGround) {
        vSmooth *= 1.15;
        hSmooth *= 1.15;
      } else if (p.state === 'crouch') {
        vSmooth *= 0.86;
        hSmooth *= 0.86;
      } else if (hSpd > 2.2 && yawRate > 0.06) {
        // Apex 经典横移跟枪平滑（Strafe Recoil Smoothing）
        hSmooth *= 0.68;
        vSmooth *= 0.88;
      } else if (hSpd > 4.5 && yawRate <= 0.06) {
        vSmooth *= 1.06;
        hSmooth *= 1.08;
      }
    }
    return {
      vSmooth: clamp(vSmooth, 0.18, 1.35),
      hSmooth: clamp(hSmooth, 0.18, 1.35),
    };
  }

  /** 主更新 */
  update(dt, input) {
    // 始终保持当前武器 def 与定制配件有效参数同步，且当前弹匣永不超过有效上限（如 Peacekeeper 枪托 6→5）
    if (this.current) {
      const eff = this.getWeaponDef(this.current);
      if (eff && this.def !== eff) this.def = eff;
      if (this.def && this.def.kind !== 'melee' && this.mag > this.def.mag) {
        this.mag = this.def.mag;
        if (this.ammoState) this.ammoState[this.current] = { mag: this.mag, magOut: this.magOut };
        this.hud?.setAmmo?.(this.mag, this.reserve);
      }
    }
    // 统计玩家手动准心角速度（鼠标 + 手柄，不含武器自身后坐力上抬），供抖枪/平滑使用
    if (input && dt > 0) {
      const p = this.player;
      const sens = MOVE.viewSens * ((p && p.sensScale) ?? 1)
        * (this.adsT > 0.5 ? ((p && p.adsSens) ?? MOVE.adsSensScale) : 1);
      const rawYaw = Math.abs((input.mouseDX || 0) * sens) + Math.abs(input.padLookX || 0);
      const rawPitch = Math.abs((input.mouseDY || 0) * sens) + Math.abs(input.padLookY || 0);
      const safeDt = Math.max(dt, 0.004);
      const instY = Math.min(8, rawYaw / safeDt);
      const instP = Math.min(8, rawPitch / safeDt);
      // 快启（~35ms）+ 短保持（~100ms），保证 8~15Hz 高频抖枪在两发子弹间持续生效不闪断
      this._aimYawRate = damp(this._aimYawRate, instY, instY > this._aimYawRate ? 28 : 10, dt);
      this._aimPitchRate = damp(this._aimPitchRate, instP, instP > this._aimPitchRate ? 28 : 10, dt);
    }
    // 数字键切枪：main.js 把键位映射成 slotRequest，这里真正执行
    if (input && input.slotRequest) {
      const want = input.slotRequest;
      input.slotRequest = null;
      if (this._slotIsHeld(want)) {
        // 手持的就是这把枪：重复按同一数字键直接忽略。不调 equip()、不重置 switchT、
        // 不触发近战入画、不打断换弹、也不播切枪音（这些都在 equip/switchWeapon 里）。
        // 顺手清掉还挂着的补切，免得刚按完 1 又被拖去上一把排队中的枪。
        this._pendingSlot = null;
      } else if (this.models && this.models[want]) {
        this.equip(want);
      } else {
        // 模型还没加载完：记下来，下一帧重试
        this._pendingSlot = want;
        console.warn('[slot] 模型未就位，排队', want, '现有:', Object.keys(this.models || {}));
      }
    }
    if (this._pendingSlot && this.models && this.models[this._pendingSlot]
        && (!this._unpackedMode || this.models[this._pendingSlot].userData.isUnpacked)) {
      const want = this._pendingSlot;
      this._pendingSlot = null;
      // 补切到手的恰好就是当前这把（例如排队期间用户又回到原枪）时同样不重播掏枪
      if (!this._slotIsHeld(want)) this.equip(want);
    }
    // 快速近战：捅出去的那一刻才结算伤害 / 出声 / 震屏
    if (this._quickMelee) {
      const q = this._quickMelee;
      q.t += dt;
      if (!q.impacted && q.t >= q.impactAt) {
        q.impacted = true;
        const hit = this._meleeStrike(q.range, q.damage);
        // 无论命中都出声（棍击采样；球棒用的是另一份肘击采样）
        if (!this.audio.playQuickMelee?.()) {
          this.audio.playMelee?.('bat');
          this.audio.playHit?.('health');
        }
        if (this.player) {
          this.player.shake = Math.min(1, (this.player.shake || 0) + 0.9);
          this.player.camKickX += 0.02;
          this.player.camKickZ += (Math.random() * 2 - 1) * 0.008;
        }
      }
      if (q.t >= q.dur) this._quickMelee = null;
    }
    // 曳光：逐个衰减，到期销毁（不依赖对象池，绝不会耗尽）
    if (this.liveTracers && this.liveTracers.length) {
      for (let i = this.liveTracers.length - 1; i >= 0; i--) {
        const tr = this.liveTracers[i];
        tr.life -= dt;
        if (tr.life <= 0) {
          tr.life = 0;
          tr.mesh.visible = false;
        } else {
          tr.mesh.material.opacity = (tr.mesh.material.color.g > 0.6 ? 0.75 : 0.8) * (tr.life / tr.total);
        }
      }
    }

    const d = this.def;

    // 切枪 / 换弹
    if (input.switchPressed) this.switchWeapon();
    if (input.reloadPressed) {
      if (this.def.kind === 'melee') this.spinKnife();
      else this.reload();
    }
    // 防御性判断：检视只对近战（传家宝）生效。持枪时触发检视会让
    // meleeAnim 卡在 type:'inspect'，把 viewModelRoot 停在一个歪角上。
    if (input.inspectPressed && this.def.kind === 'melee') this.inspectWeapon();
    // 近战没有弹匣：不触发任何自动装填
    if (this.def.kind !== 'melee') {
      // 激光蓄力中（按下已扣弹）不要自动换弹，否则会边蓄力边换弹
      const laserBusy = this.def.kind === 'laser' && this._laserCycle;
      if (input.firePressed && this.mag === 0 && this.reloading <= 0 && !laserBusy) this.reload();
      if (input.fireHeld && this.mag === 0 && this.reloading <= 0 && !laserBusy) this.reload();
    }

    if (this.switchT > 0) this.switchT = Math.max(0, this.switchT - dt);

    // 切刀入画结束后自动检视一次（等于按 V 的原地转刀）
    if (this._autoInspect && this.switchT <= 0) {
      this._autoInspect = false;
      if (this.def.kind === 'melee' && !this.meleeDraw) this.inspectWeapon();
    }

    if (this.reloading > 0) {
      this.reloading -= dt;
      const t = 1 - this.reloading / Math.max(0.0001, this.reloadTotal);
      if (this.segmentedReload && this.reloadMode === 'full' && !this.magOut
          && t >= this._reloadOutThreshold()) {
        this._markMagOut();
      }
      if (this.reloading <= 0) {
        this.reloading = 0;
        this._finishReload();
      }
    }

    // 后坐力图案重置：停火满 2 秒才回到第一发。
    // 之前借用 _shotsInString 当索引，而它 0.3s 就被下面的伤害统计清零，
    // 于是「歇 0.3 秒弹道就重头」，压枪手感完全对不上真实图案。
    if (this._recoilIndex > 0) {
      this._recoilIdle += dt;
      if (this._recoilIdle >= RECOIL_RESET_IDLE) this._recoilIndex = 0;
    }

    // 停火 0.3s 后显示本次连续射击的总伤害（所有武器，单发也显示）
    if (this._shotsInString > 0) {
      this._stringIdle += dt;
      if (this._stringIdle > 0.3) {
        const total = this.magDamage;
        const shots = this._shotsInString;
        const p = this._lastDamageScreen;
        this.magDamage = 0;
        this._shotsInString = 0;
        this._stringIdle = 0;
        if (total > 0.5 && shots >= 2 && p) {
          const sx = Math.max(24, Math.min(window.innerWidth - 24, p.x));
          const sy = Math.max(24, Math.min(window.innerHeight - 24, p.y + 26));
          this.hud?.damageTotal?.(sx, sy, Math.round(total));
        }
      }
    }

    // ADS（近战没有开镜：按住右键不该改变构图）
    if (this.shotgunSpin) {
      this.shotgunSpin.t += dt;
      if (this.shotgunSpin.t >= this.shotgunSpin.dur) this.shotgunSpin = null;
    }
    const spinActive = !!this.shotgunSpin;
    this.adsInput = !spinActive && input.adsHeld && this.def.kind !== 'melee'
      && this.reloading <= 0 && this.switchT <= 0.12;
    const adsSpeed = 1 / Math.max(0.05, d.adsTime);
    this.adsT = clamp(this.adsT + (this.adsInput ? dt * adsSpeed : -dt * adsSpeed * 1.25), 0, 1);
    if (spinActive) this.adsT = Math.max(0, this.adsT - dt * 10);
    // 只要武器定义了 adsFov2 就允许两档镜（Kraber 与 Chargerifle 共用同一套）
    if (d.adsFov2 != null && this.adsT > 0.5 && input.zoomPressed) {
      this.scopeZoom = this.scopeZoom ? 0 : 1;   // L-Shift：第一段/第二段镜
    }
    // 和平守护者精准收束（Precision Choke）：开镜 1.1s 收束；关镜先保留 1.0s 再 0.45s 平滑散开，短时间内可无缝接上蓄力或快速腰射
    if (d.kind === 'shotgun') {
      if (this.reloading > 0 || spinActive || this.player.dead) {
        this.adsConverge = 0;
        this._chokeHold = 0;
      } else if (this.adsInput && this.adsT > 0.5) {
        this.adsConverge = clamp(this.adsConverge + dt / Math.max(0.05, d.adsConvergeTime || 1.1), 0, 1);
        this._chokeHold = d.chokeHoldTime ?? 1.0;
      } else if (this._chokeHold > 0) {
        this._chokeHold = Math.max(0, this._chokeHold - dt);
      } else if (this.adsConverge > 0) {
        this.adsConverge = Math.max(0, this.adsConverge - dt / Math.max(0.05, d.chokeDecayTime || 0.45));
      }
    } else {
      this.adsConverge = 0;
      this._chokeHold = 0;
    }
    const adsEase = this.adsT * this.adsT * (3 - 2 * this.adsT);
    // 持枪移速与开镜移速倍率（含枪托诅咒配件：持枪不减速 1.16，开镜 = 原持枪移速 1.0）
    if (this.player) {
      this.player.speedScale = (this.def && this.def.kind === 'melee') ? 1.16 : ((this.def && this.def.moveSpeedScale) ?? 1.0);
      const adsMove = (this.def && this.def.adsMove != null) ? this.def.adsMove : 1;
      this.player.adsMoveScale = lerp(1, adsMove, this.adsT);
    }

    // 射击
    this.fireTimer -= dt;
    this.lastShot += dt;
    if (this._comboTimer > 0) {
      this._comboTimer -= dt;
      if (this._comboTimer <= 0) this._combo = {};
    }
    this._updateSpread(dt);

    const canFire = this.fireTimer <= 0 && this.reloading <= 0 && this.switchT <= 0.08 && !this.player.dead
      && (this.def.kind === 'melee' || this.mag > 0);
    if (d.kind === 'laser') {
      if (this._spinup > 0) { this._spinup = 0; this.audio.setSpinup?.(0); }
      this._updateLaser(dt, input);
    } else if (d.spinupTime > 0) {
      // 哈沃克：600 伤害解锁免蓄力（B 键可切回蓄力模式）；蓄力模式保持 0.35s 后 0.65s 平滑退回
      const canSpin = this.reloading <= 0 && this.switchT <= 0.08 && !this.player.dead && this.mag > 0;
      this._havocTriggerHeld = !!(input.fireHeld && canSpin);
      if (this.isHavocTurbo()) {
        if (this._havocTriggerHeld) {
          this._spinup = 1;
          this._spinupHold = 0;
          this.audio.setSpinup?.(0);
          if (canFire) this._fire();
        } else {
          this._spinup = 0;
          this._spinupHold = 0;
          this.audio.setSpinup?.(0);
        }
      } else if (this._havocTriggerHeld) {
        this._spinup = Math.min(1, this._spinup + dt / d.spinupTime);
        this._spinupHold = d.spinupHold ?? 0.35;
        this.audio.setSpinup?.(this._spinup < 1 ? this._spinup : 0.32);
        if (this._spinup >= 1 && canFire) this._fire();
      } else if (canSpin) {
        if (this._spinupHold > 0) {
          this._spinupHold = Math.max(0, this._spinupHold - dt);
        } else {
          this._spinup = Math.max(0, this._spinup - dt / (d.spinupDecay || 0.65));
        }
        this.audio.setSpinup?.(0);
      } else {
        this._spinup = 0;
        this._spinupHold = 0;
        this.audio.setSpinup?.(0);
      }
    } else if (d.burst && !(this.current === 'prowler' && this.isProwlerAuto())) {
      this._havocTriggerHeld = false;
      if (this._spinup > 0) { this._spinup = 0; this.audio.setSpinup?.(0); }
      // 连发枪（复仇女神 4 连发 / 猎兽 5 连发）：一次按下打满 N 连发
      // 复仇女神：每次开火（每次连发）能量条增长 1/6（600 伤害升级后增长 1/2），能量越多组内/组间射速越快
      if (input.fireHeld && canFire && !this.burstActive) {
        this.burstActive = true;
        this.burstLeft = d.burst;
        this.burstTimer = 0;
        if (this.current === 'smg') {
          const step = this.isWeaponUpgraded('smg')
            ? (d.upgradedChargePerBurst ?? 0.5)
            : (d.chargePerBurst ?? (1 / 6));
          this._nemesisCharge = Math.min(1, (this._nemesisCharge || 0) + step);
          this._nemesisHold = d.chargeHoldTime ?? 4.5;
        }
      }
      if (this.burstActive) {
        this.burstTimer -= dt;
        const charge = this.current === 'smg' ? (this._nemesisCharge || 0) : 0;
        const bDelay = this.current === 'smg'
          ? lerp(d.burstDelay, d.burstDelayMax ?? 0.056, charge)
          : d.burstDelay;
        while (this.burstTimer <= 0 && this.burstLeft > 0 && this.mag > 0) {
          this._fire();
          this.burstLeft--;
          this.burstTimer += bDelay;
        }
        if (this.burstLeft <= 0 || this.mag <= 0) {
          this.burstActive = false;
          this.burstTimer = 0;
          const bCool = this.current === 'smg'
            ? lerp(d.burstCooldown ?? 0.24, d.burstCooldownMin ?? 0.095, charge)
            : (d.burstCooldown ?? 0.16);
          this.fireTimer = Math.max(this.fireTimer, bCool);
        }
      }
    } else if (d.semi) {
      if (this._spinup > 0) { this._spinup = 0; this.audio.setSpinup?.(0); }
      if (input.firePressed && canFire) this._fire();
    } else {
      if (this._spinup > 0) { this._spinup = 0; this.audio.setSpinup?.(0); }
      if (input.fireHeld && canFire) this._fire();
    }
    if (!input.fireHeld) {
      this.burst = Math.max(0, this.burst - dt * 7);
    }

    // 未持有的枪：3 秒后自动补满。
    // 分段换弹只影响“当前枪”的拔匣/插匣节奏；切到别的武器后，
    // 后备自动装填照常生效，并清掉拔匣标记，避免弹匣一直空着。
    for (const id of Object.keys(WEAPONS)) {
      if (id === this.current) { this.holsterTimer[id] = 0; continue; }
      this.holsterTimer[id] += dt;
      const st = this.ammoState[id];
      const max = (this.getWeaponDef(id) && this.getWeaponDef(id).mag) || 0;
      if (this.holsterTimer[id] > 3 && st && st.mag < max) {
        st.mag = max;
        st.magOut = false;
        this.hud?.autoReloadNotice?.(id);
      }
    }
    this.ammoState[this.current] = { mag: this.mag, magOut: this.magOut };

    // 强制可见性同步：只显示当前武器（异步加载后不会再出现两把枪）
    for (const k in this.models) {
      const m = this.models[k];
      if (m) m.visible = k === this.current;
    }

    // CS 式狙击镜：完全开镜时隐藏视图模型，让黑边圆形镜片接管画面
    const scopeOn = !!d.scope
      && this.adsT > 0.78 && !this.player.dead;
    if (scopeOn) {
      this._scopeHidden = true;
      // 激光枪在开镜后仍要保留一点时间淡出，否则枪口位置一帧跳变会让光束起点闪一下
      this.viewModelRoot.visible = false;
    } else if (this._scopeHidden) {
      this._scopeHidden = false;
      // 不要无条件显示：GLB 未就位时 viewmodel 本来就该保持隐藏
      this.viewModelRoot.visible = !!(this.currentModel && this.currentModel.userData.isUnpacked);
    }
    this.hud?.setScope?.(scopeOn);

    this._updateVisual(dt, adsEase, input);
    this._vmStateWatchdog(dt);
    this._vmSanitize();
    if (this.hud && this.hud.setCrosshair) {
      this.hud.setCrosshair(this.current, adsEase > 0.5, this.getActiveOptic());
    }
    if (this.hud && this.hud.setVmDebug) {
      const p = this.viewModelRoot.position;
      const n = this.viewModelRoot.children.length;
      const vis = this.viewModelRoot.children.filter((c) => c.visible).length;
      const r = this.viewModelRoot.rotation;
      const D2 = 180 / Math.PI;
      // 模型自身的姿态：开镜错乱的真正源头常常在这里（root 的 s/p/r 看着正常，
      // 但 m.rotation 没被设成 ADS_ROT，枪就"正着朝前 + 被放大"占满屏幕）。
      const cm = this.currentModel;
      const mr = cm ? cm.rotation : null;
      const mp = cm ? cm.position : null;
      // 视角错乱多半是这里的某个值跑飞了（scale 巨大 / 旋转累积 / FOV 异常），
      // 出事时截图这行数字就能定位。
      this.hud.setVmDebug(
        `s=${this.viewModelRoot.scale.x.toFixed(3)}`
        + ` p=${p.x.toFixed(2)},${p.y.toFixed(2)},${p.z.toFixed(2)}`
        + ` r=${(r.x * D2).toFixed(0)},${(r.y * D2).toFixed(0)},${(r.z * D2).toFixed(0)}`
        + ` m=${mr ? `${(mr.x * D2).toFixed(0)},${(mr.y * D2).toFixed(0)},${(mr.z * D2).toFixed(0)}` : '-'}`
        + ` mp=${mp ? `${mp.x.toFixed(2)},${mp.y.toFixed(2)},${mp.z.toFixed(2)}` : '-'}`
        + ` up=${cm && cm.userData && cm.userData.isUnpacked ? 1 : 0}`
        + ` fov=${this.camera.fov.toFixed(0)} ads=${this.adsT.toFixed(2)}`
        + ` scz=${this.scopeZoom}${this.def && this.def.adsFov2 != null ? `/${this.def.adsFov2}` : ''}`
        + ` vis=${vis}/${n}`
        + ` qm=${this._qmBlock || 'ok'}`
        + (this._vmFaultCount ? ` ⚠${this._vmFaultLast}×${this._vmFaultCount}` : ''),
      );
    }
    this._updateProjectiles(dt);
    this._updateEffects(dt);

    if (this.hud) {
      // 第 5 个参数是当前视角 FOV：霰弹枪的圆形准心要按真实投影换算成像素，
      // 开镜时 FOV 收窄，同样的散布角在屏幕上投影更大，圈也跟着变大。
      this.hud.setSpread(this.spread, this.adsT, this.current, this.adsConverge, this.camera.fov);
      this.hud.setCrosshairVisible(!this.player.dead);
      this._syncWeaponUpgradeHud();
    }
  }

  _fire() {
    if (this.def.kind === 'melee') { this.stopInspect(); this._meleeAttack(); return; }
    const d = this.def;
    // 先刷新相机矩阵：腰射曳光要把 vmScene（相机空间）坐标转到世界
    this.camera.updateMatrixWorld(true);
    const sightOrigin = this.adsT > 0.5 ? this._sightWorld() : this._opticWorld();
    if (this.current === 'shotgun') {
      // 每次开火绕本地 rx 负方向转一整圈；开镜开火会强制先回腰射，转完若仍按住 ADS 再自动开镜；开火后消耗当前收束蓄力
      this.shotgunSpin = { t: 0, dur: 0.38 };
      if (this.adsT > 0.5) {
        this.adsT = 0;
        this.adsInput = false;
      }
      this.adsConverge = 0;
      this._chokeHold = 0;
    }
    if (this.current === 'havoc') {
      this._havocHeat = Math.min(1.15, Math.max(this._havocHeat || 0, 0.85) + 0.12);
      this._havocSpinVel = Math.max(this._havocSpinVel || 0, 22);
      this._havocArcFlash = 1.0;
    } else if (this.current === 'smg') {
      // 复仇女神：能量条按每次连发 +1/6（升级后 +1/2）在连发起点累加；这里只触发每发闪电脉冲
      this._nemesisArcFlash = 1.0;
    }
    const prowlerAuto = this.current === 'prowler' && this.isProwlerAuto();
    const smgDelay = this.current === 'smg'
      ? lerp(d.burstDelay, d.burstDelayMax ?? 0.056, this._nemesisCharge || 0)
      : d.burstDelay;
    this.fireTimer = prowlerAuto
      ? 60 / (d.autoRpm || 800)
      : (d.burst ? smgDelay : 60 / (d.rpm || 600));
    this.lastShot = 0;
    if (this.def.kind !== 'melee') {
      this.mag--;
      this._shotsInString++;
      this._stringIdle = 0;
      // 后坐力图案索引独立于 _shotsInString：后者 0.3s 就被伤害统计清零，
      // 拿它当索引会导致「歇 0.3 秒弹道就从头开始」。这里按用户要求，
      // 停火满 2 秒才回到第一发。
      this._recoilIndex++;
      this._recoilIdle = 0;
    }
    this.shots++;
    if (this.player.stats) this.player.stats.shots = this.shots;

    // ---- 弹道（先按当前准心朝向射出本发子弹，再施加本发后坐力把准心顶到下一发位置） ----
    // 关键：把相机矩阵刷到本帧，否则射线方向会落后一帧（横扫时最明显）
    this.camera.updateMatrixWorld(true);
    const origin = this.player.eyePosition;
    const dir = new THREE.Vector3();
    this.camera.getWorldDirection(dir);
    // 扩散
    const spreadRad = this.spread * DEG;
    const right = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 1, 0)).normalize();
    if (right.lengthSq() < 0.01) right.set(1, 0, 0);
    const up = new THREE.Vector3().crossVectors(right, dir).normalize();

    // ---- 后坐力（把 Apex 2D 逐发图案的 dy 与 dx 同步累积到 player.pitch / player.yaw，
    //      叠加移动影响与交叉轴抖枪平滑；此前仅把 pitchUp 写入 player.pitch 而把 dx 扔进
    //      高速衰减的 recoilYaw，导致两发间水平偏移归零、弹道变成一条竖直线） ----
    this.burst = Math.min(this.burst + 1, 14);
    const burstScale = 1 + Math.min(this.burst, 8) * 0.055;
    const adsScale = lerp(1, d.adsRecoilScale, this.adsT);
    const { vSmooth, hSmooth } = this._recoilModifiers();
    const curseAdsRecoil = (d.adsRecoilCurse && this.adsT > 0.5) ? d.adsRecoilCurse : 1;
    const pat = RECOIL_PATTERNS[d.recoilPattern || ''];
    if (!window.__norecoil) {
      if (pat) {
        const idx = Math.max(0, this._recoilIndex - 1);
        const step = recoilDeltaAt(pat, idx);
        // 猎兽五连发模式：第 1~10 发 ×0.2、第 11~35 发 ×0.5；
        // 600 伤害解锁全自动模式时按原版 Apex 后座 1.2 倍（×1.2）
        let burstMul = 1;
        if (this.current === 'prowler') {
          if (this.isProwlerAuto()) {
            burstMul = 1.2;
          } else {
            const perBurst = d.burst || 5;
            if (idx < perBurst * 2) burstMul = 0.2;
            else if (idx < perBurst * 7) burstMul = 0.5;
          }
        }
        const baseMul = Math.abs(pat.multiplier) * burstMul * curseAdsRecoil;
        // step.dy 负 = 上抬 → pitch 加正；step.dx 正 = 右偏 → Three.js YXZ 下 yaw 减正
        const pitchRad = (-step.dy) * DEG_PER_UNIT * baseMul * vSmooth * DEG;
        const yawRad = (-step.dx) * DEG_PER_UNIT * baseMul * hSmooth * DEG;
        this.player.pitch = clamp(this.player.pitch + pitchRad, -1.48, 1.48);
        this.player.yaw += yawRad;
        // 叠加短促弹簧视效回弹，保持枪口机械击发感（方向与真实弹道一致）
        this.recoilPitch += Math.abs(pitchRad) * 0.35;
        this.recoilYaw += yawRad * 0.25;
      } else {
        const v = d.recoilVert * burstScale * adsScale * curseAdsRecoil * vSmooth * (0.82 + Math.random() * 0.36);
        const h = d.recoilHoriz * adsScale * curseAdsRecoil * hSmooth * (Math.random() * 2 - 1);
        this.recoilPitch += v * DEG;
        this.recoilYaw += h * DEG;
        const pitchUp = (d.recoilVert || 1.0) * (this.adsT > 0.5 ? 0.55 : 1.0) * curseAdsRecoil * 0.0125 * vSmooth;
        this.player.pitch = clamp(this.player.pitch + pitchUp, -1.48, 1.48);
        this.player.yaw += h * DEG * 0.45;
      }
      if (prowlerAuto) {
        // 猎兽全自动模式：大幅增强开火视野抖动（仅作用于视野相机，不抖动枪身）
        this.player.camKickX = (this.player.camKickX || 0) + 0.014 + Math.random() * 0.009;
        this.player.camKickZ = (this.player.camKickZ || 0) + (Math.random() - 0.5) * 0.036;
        this.player.shake = Math.min(1.0, (this.player.shake || 0) + 0.48);
        this._fireJitter = Math.min(1.5, (this._fireJitter || 0) + 0.70);
      }
      if (d.adsShakeCurse && this.adsT > 0.5) {
        // 红激光诅咒：开镜后座 ×1.5 的同时显著增强开镜视野抖动（仅作用于视野相机，不抖动枪身）
        this.player.camKickX = (this.player.camKickX || 0) + (Math.random() - 0.3) * 0.012;
        this.player.camKickZ = (this.player.camKickZ || 0) + (Math.random() - 0.5) * 0.026;
        this.player.shake = Math.min(1.0, (this.player.shake || 0) + 0.36);
        this._fireJitter = Math.min(1.5, (this._fireJitter || 0) + 0.52);
      }
      this.camera.rotation.x = this.player.pitch + (this.player.camKickX || 0);
      this.camera.rotation.y = this.player.yaw;
    }
    this.kickVel -= 0;   // 枪身默认不抖
    if (this.current === 'prowler') {
      // 猎兽开火液冷管加速：随猎兽自身的击杀进化档位(0/1/2/3)逐级提升
      const pTier = this.getWeaponTier('prowler');
      const fireSpin = [16.0, 22.0, 28.0, 36.0][pTier] ?? 16.0;
      this._prowlerSpinVel = Math.max(this._prowlerSpinVel, fireSpin);
    }
    this.bloom = Math.min(d.spreadMax, this.bloom + d.spreadPerShot);
    const muzzle = this._muzzleWorld();
    const pellets = Math.max(1, d.pellets || 1);
    if (pellets > 1) {
      this._spawnShell(muzzle);
      this.audio.playGun(this.current, d, { ads: this.adsT > 0.5 && !d.scope });
      const tracerOrigin = sightOrigin || muzzle;
      this._firePellets(d, origin, dir, right, up, spreadRad, muzzle, tracerOrigin, pellets);
      if (this.hud) this.hud.setAmmo(this.mag, this.reserve);
      if (this.hud) this.hud.recoilPulse(0.2);
      return;
    }
    const ang = Math.random() * Math.PI * 2;
    const rad = Math.sqrt(Math.random()) * spreadRad;
    dir.addScaledVector(right, Math.cos(ang) * rad).addScaledVector(up, Math.sin(ang) * rad).normalize();

    emitShot(origin, dir, this.current, this.getWeaponMod(this.current).curse);   // 联机：交给服务端做完整弹丸模拟

    const maxDist = 220;
    const wallHit = this.physics.raycast(origin, dir.toArray(), maxDist);
    let endT = wallHit ? wallHit.t : maxDist;
    let hitEnemy = null;
    let hitPart = null;

    // 敌人命中体积检测（头=细圆柱，躯干/腿=盒）
    for (const e of this.enemies) {
      if (!e.alive) continue;
      const hit = e.rayHit(origin, dir, endT);
      if (hit && hit.t <= endT + 1e-6) {
        endT = hit.t;
        hitEnemy = e;
        hitPart = hit.part;
      }
    }

    const endPoint = origin.clone().addScaledVector(dir, endT);
    const mode = this.ballisticsMode;
    // 开镜时若从准心正后方出弹，弹道与视线重合，屏幕上只剩一个点；
    // 改为枪口出弹（狙击镜内偏下一点）并瞄向准心命中点，才能看到曳光轨迹。
    const scoped = !!d.scope && this.adsT > 0.5;
    const shotOrigin = scoped
      ? sightOrigin.clone().addScaledVector(right, 0.05).addScaledVector(up, -0.035)
      : muzzle;

    // ---- 效果 ----
    // 曳光从当前瞄具中心出；前半段弯到「起点 → 命中点」中点，后半段直线到命中点。
    if (mode === 'full') {
      this._spawnProjectile(shotOrigin, endPoint, { def: d });
      this._spawnShell(muzzle);
      this.audio.playGun(this.current, d, { ads: this.adsT > 0.5 && !d.scope });
      if (this.hud) this.hud.setAmmo(this.mag, this.reserve);
      if (this.hud) this.hud.recoilPulse(0.2);
      return;
    }
    if (mode === 'visual') {
      this._spawnProjectile(shotOrigin, endPoint, { def: d, visualOnly: true });
    } else {
      const tracerOrigin = sightOrigin || muzzle;
      const fromSight = tracerOrigin !== muzzle;
      const tracerStart = tracerOrigin.clone();
      const camDown = new THREE.Vector3(0, -1, 0).applyQuaternion(this.camera.quaternion);
      if (!fromSight) tracerStart.addScaledVector(camDown, 0.05);
      const tracerMid = tracerOrigin.clone().add(endPoint).multiplyScalar(0.5);
      this._spawnTracer(tracerStart, endPoint, {
        energy: this.def.kind === 'burst',
        mid: tracerMid,
        ctrl: tracerOrigin,
      });
    }
    // 枪口闪光已关闭：改为只用弹道表现（R99 实弹曳光 / 复仇女神能量射线）
    this._spawnShell(muzzle);

    // ---- 音效 ----
    this.audio.playGun(this.current, d, { ads: this.adsT > 0.5 && !d.scope });

    if (hitEnemy) {
      const dist = origin.distanceTo(endPoint);
      const head = hitPart === 'head';
      const leg = hitPart === 'legs';
      let dmg = head ? (d.damageHead ?? d.damage) : leg ? (d.damageLeg ?? d.damage) : (d.damageBody ?? d.damage);
      // 远距离爆头降为躯干伤害（R-99 30m / Peacekeeper 15m）
      if (head && d.headBodyRange && dist > d.headBodyRange) dmg = d.damageBody ?? d.damage;
      this.hits++;
      if (head) this.headshots++;
      if (this.player.stats) { this.player.stats.hits = this.hits; this.player.stats.heads = this.headshots; }
      const res = hitEnemy.takeDamage(dmg, head, endPoint);
      const kind = res ? res.type : 'health';
      if (res) {
        this.magDamage += res.dmg;
        this.addWeaponDamage(this.current, res.dmg);
      }
      if (this.hud && this.hud.addDamage && res) this.hud.addDamage(res.dmg);
      this.audio.playHit(head ? 'head' : kind);
      if (kind === 'break') {
        // 碎甲 = 爽点：屏幕中央大字 + 全屏蓝闪 + 4 秒快速换弹
        this._grantFastReload(4000);
        this.hud?.shieldBreak?.();
      }
      if (this.hud && this.hud.addScore && res) this.hud.addScore(Math.round(res.dmg));
      if (kind === 'kill') this._registerKill(head);
      if (this.hud) this.hud.hitmarker(head);
      if (res && this.hud && this.hud.damageNumber) {
        // 伤害数字锚定在命中点（护甲青白 / 生命橙 / 碎甲大号蓝）
        const sp = endPoint.clone().project(this.camera);
        const sx = (sp.x * 0.5 + 0.5) * window.innerWidth;
        const sy = (-sp.y * 0.5 + 0.5) * window.innerHeight;
        const shown = res.total ?? res.dmg;
        this._lastDamageScreen = { x: sx + 56, y: sy - 4 };
        this.hud.damageNumber(sx + 56, sy - 4, shown > 0 ? shown : dmg, kind, head);
      }
      this._spawnImpact(endPoint, head ? 0xff4d9e : kind === 'break' ? 0x7fd8ff : 0x9ff5ff);
    } else if (wallHit) {
      this._spawnImpact(endPoint, 0x7fe6ff);
    }

    if (this.hud) this.hud.setAmmo(this.mag, this.reserve);
    if (this.hud) this.hud.recoilPulse(0.2);
  }

  // ---- 激光枪（CHARGERIFLE）：持续照射 + 1.5s 蓄力爆发 ----

  /** 建一条可缩放/旋转的激光束（世界空间） */
  _ensureLaserBeam() {
    if (this.laserBeam) return this.laserBeam;
    const geo = new THREE.CylinderGeometry(1, 1, 1, 10, 1, true);
    geo.translate(0, 0.5, 0);   // 以底部为原点，方便从中点缩放
    const mat = new THREE.MeshBasicMaterial({
      color: 0x7fe9ff, transparent: true, opacity: 0.9,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.visible = false;
    mesh.frustumCulled = false;
    // viewModelRoot 整棵树都在 layer 1（由视图模型相机渲染），
    // 弹条作为它的子节点也必须在这个 layer，否则永远不显示。
    mesh.layers.set(1);
    mesh.layers.set(0);
    this.scene.add(mesh);
    this.laserBeam = mesh;
    return mesh;
  }

  /** 激光指向：相机中心射线，命中墙/敌人取最近点（初速无穷大、无下坠） */
  _laserCast() {
    const d = this.def;
    this.camera.updateMatrixWorld(true);
    const origin = this.player.eyePosition;
    const dir = new THREE.Vector3();
    this.camera.getWorldDirection(dir);
    // 开镜散射几乎为 0；腰射给一点点抖动
    const spread = (this.adsT > 0.5 ? d.adsSpread : d.hipSpread) * DEG * (this.adsT > 0.5 ? 0 : 0.5);
    if (spread > 0) {
      const right = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 1, 0)).normalize();
      const up = new THREE.Vector3().crossVectors(right, dir).normalize();
      const a = Math.random() * Math.PI * 2;
      const r = Math.sqrt(Math.random()) * spread;
      dir.addScaledVector(right, Math.cos(a) * r).addScaledVector(up, Math.sin(a) * r).normalize();
    }
    const maxDist = 400;
    const wallHit = this.physics.raycast(origin, dir.toArray(), maxDist);
    let dist = wallHit ? wallHit.t : maxDist;
    let enemy = null, part = null;
    for (const e of this.enemies) {
      if (!e.alive) continue;
      const hit = e.rayHit(origin, dir, dist);
      if (hit && hit.t <= dist + 1e-6) { dist = hit.t; enemy = e; part = hit.part; }
    }
    const endPoint = origin.clone().addScaledVector(dir, dist);
    return { origin, dir, dist, enemy, part, endPoint };
  }

  _laserRangeMul(dist) {
    const tiers = this.def.rangeTiers || [];
    for (const t of tiers) if (dist <= t.max) return t.mul;
    return 1;
  }

  /** 激光伤害：部位倍率 × 距离增幅 */
  _laserDamage(hit, base) {
    const d = this.def;
    if (!hit.enemy) return 0;
    const head = hit.part === 'head';
    const leg = hit.part === 'legs';
    const mul = head ? (d.headMul ?? 1) : leg ? (d.legMul ?? 1) : 1;
    const dmg = base * mul * this._laserRangeMul(hit.dist);
    const res = hit.enemy.takeDamage(dmg, head, hit.endPoint);
    if (!res) return 0;
    this.hits++;
    if (head) this.headshots++;
    if (this.player.stats) { this.player.stats.hits = this.hits; this.player.stats.heads = this.headshots; }
    // 激光的连续伤害不累加「总伤害」弹窗，每跳各自弹数字
    if (this.hud) {
      this.hud.addDamage?.(res.dmg);
      this.hud.addScore?.(Math.round(res.dmg));
      this.hud.hitmarker?.(head);
    }
    if (res.type === 'break') { this._grantFastReload(4000); this.hud?.shieldBreak?.(); }
    if (res.type === 'kill') this._registerKill(head);
    if (this.hud?.damageNumber) {
      const sp = hit.endPoint.clone().project(this.camera);
      const sx = (sp.x * 0.5 + 0.5) * window.innerWidth;
      const sy = (-sp.y * 0.5 + 0.5) * window.innerHeight;
      this._lastDamageScreen = { x: sx + 56, y: sy - 4 };
      this.hud.damageNumber(sx + 56, sy - 4, Math.round(res.dmg), res.type, head);
    }
    this._spawnImpact?.(hit.endPoint, head ? 0xff4d9e : 0x9ff5ff);
    return res.dmg;
  }

  /** 蓄力满：60 点伤害 + 震屏 + 爆响（子弹在按下的那一刻就已经扣了） */
  _laserBurst(hit) {
    const d = this.def;
    this._laserDamage(hit, d.chargeDamage);
    this._laserFlash = 0.14;
    // 开枪声在按下那一刻就开始播了，这里不再重复
    if (this.player) {
      this.player.shake = Math.min(1, (this.player.shake || 0) + 0.55);
      this.player.camKickX += 0.012;
    }
  }

  /** 光束熄灭 / 蓄力清零（子弹不退）；开火打完后让枪声尾音放完 */
  _laserHideBeam(dt = 0, keepSound = false) {
    if (this._laserOn) {
      this._laserOn = false;
      if (!keepSound) this.audio.stopLaser?.();
    }
    this._laserCharge = 0;
    this._laserTick = 0;
    this._laserFlash = Math.max(0, (this._laserFlash || 0) - dt);
    if (this.laserBeam && !this._laserFlash) this.laserBeam.visible = false;
  }

  /**
   * 激光枪（单发）：按下左键吃一发子弹 → 持续照射（0.1s 一跳 3 点）→ 蓄满 1.5s 打一发 60。
   * 松开左键光束立即断、蓄力作废（子弹不退）；蓄满打完必须松开再按，不能按住连发。
   */
  _updateLaser(dt, input) {
    const d = this.def;
    const canStart = this.reloading <= 0 && this.switchT <= 0.08 && !this.player.dead && this.mag > 0;
    if (!this._laserCycle) {
      if (input.firePressed && canStart) {
        this._laserCycle = true;
        this.mag--;                 // 按下即扣，打没打出去都不退
        this.shots++;
        if (this.player.stats) this.player.stats.shots = this.shots;
        this._laserCharge = 0;
        this._laserTick = 0;
        this._laserOn = false;
        if (this.hud) this.hud.setAmmo(this.mag, this.reserve);
        // 点一下也要有一下伤害和一道短闪：按下瞬间先结算一跳
        const hit0 = this._laserCast();
        this._laserDamage(hit0, d.hitDamage);
        this._laserFlash = Math.max(this._laserFlash || 0, 0.08);
        this._drawLaserBeam(hit0, 0);
      } else {
        this._laserHideBeam(dt);
        return;
      }
    }
    if (!input.fireHeld || this.switchT > 0.08 || this.player.dead) {
      this._laserCycle = false;
      this._laserHideBeam(dt);
      return;
    }
    if (!this._laserOn) {
      this._laserOn = true;
      this.audio.playLaserCharge?.();
    }
    this._laserCharge = Math.min(d.chargeTime, (this._laserCharge || 0) + dt);

    const hit = this._laserCast();
    this._laserTick += dt;
    while (this._laserTick >= d.hitInterval) {
      this._laserTick -= d.hitInterval;
      this._laserDamage(hit, d.hitDamage);
    }
    this._drawLaserBeam(hit, this._laserCharge / d.chargeTime);
    if (this._laserCharge >= d.chargeTime) {
      this._laserBurst(hit);
      this._laserCycle = false;      // 必须松开左键再按下
      this._laserHideBeam(dt, true); // 枪声尾音继续放完
    }
  }

  _drawLaserBeam(hit, ratio) {
    const beam = this._ensureLaserBeam();
    const flash = this._laserFlash || 0;
    // 圆柱光束：初始很细，蓄满也最多 3 倍粗；爆发瞬间再粗一点点
    const r0 = 0.0045;
    // 蓄满时最大直径压到原来的 2/3：倍率从 (1 + 2×ratio) 改成 (1 + 1×ratio)，
    // 即最粗 2×r0（原 3×r0 的 2/3），起点粗细不变。
    const radius = r0 * (1 + ratio) * (1 + Math.min(1, flash / 0.14) * 0.4);
    const a = hit.origin.clone();
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(this.camera.quaternion);
    // 真实枪口 → 命中点（开镜/腰射一致）
    const muzzle = this._muzzleWorld?.();
    const from = (muzzle && muzzle.distanceTo(a) < 8)
      ? muzzle.clone()
      : a.clone().addScaledVector(right, 0.05).addScaledVector(up, -0.04);
    const to = hit.endPoint;
    const dir = to.clone().sub(from).normalize();
    const len = from.distanceTo(to);
    if (len < 0.05) { beam.visible = false; return; }
    beam.visible = true;
    beam.position.copy(from);
    beam.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    beam.scale.set(radius, len, radius);
    beam.material.color.setHex(0x7fe9ff);
    beam.material.opacity = 0.85;
  }


  /** 霰弹枪：一次发射 N 颗弹丸，按命中同一敌人的弹丸数聚合伤害；曳光可从瞄具中心出 */
  _firePellets(d, origin, baseDir, right, up, spreadRad, muzzle, tracerOrigin, count) {
    const maxDist = 220;
    const tracerStart = tracerOrigin.clone();
    const fromSight = tracerOrigin !== muzzle;
    const camDown = new THREE.Vector3(0, -1, 0).applyQuaternion(this.camera.quaternion);
    if (!fromSight) tracerStart.addScaledVector(camDown, 0.05);
    const hits = new Map();
    const mode = this.ballisticsMode;
    const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
    const shotRot = Math.random() * Math.PI * 2;
    let fullGroup = null;
    if (mode === 'full') {
      fullGroup = { hits: new Map(), projectiles: [], timer: -1, life: 2.6, def: d, finalized: false };
      this.volleys.push(fullGroup);
    }

    for (let i = 0; i < count; i++) {
      const dir = baseDir.clone();
      // 圆盘内均匀分布：等面积半径分层 + 黄金角，弹丸铺满圆内而不是挤在外圈
      const rad = spreadRad * Math.sqrt((i + 0.5) / count) * (0.96 + Math.random() * 0.04);
      const ang = shotRot + i * GOLDEN_ANGLE + (Math.random() - 0.5) * 0.08;
      dir.addScaledVector(right, Math.cos(ang) * rad).addScaledVector(up, Math.sin(ang) * rad).normalize();

      const wallHit = this.physics.raycast(origin, dir.toArray(), maxDist);
      let endT = wallHit ? wallHit.t : maxDist;
      let hitEnemy = null;
      let hitPart = null;
      for (const e of this.enemies) {
        if (!e.alive) continue;
        const hit = e.rayHit(origin, dir, endT);
        if (hit && hit.t <= endT + 1e-6) {
          endT = hit.t;
          hitEnemy = e;
          hitPart = hit.part;
        }
      }

      const endPoint = origin.clone().addScaledVector(dir, endT);
      if (mode === 'full') {
        this._spawnProjectile(muzzle, endPoint, { def: d, group: fullGroup });
        continue;
      }
      if (mode === 'visual') {
        this._spawnProjectile(muzzle, endPoint, { def: d, visualOnly: true });
      } else {
        const tracerMid = tracerOrigin.clone().add(endPoint).multiplyScalar(0.5);
        this._spawnTracer(tracerStart, endPoint, { energy: false, mid: tracerMid, ctrl: tracerOrigin });
      }

      if (hitEnemy) {
        const shotDist = origin.distanceTo(endPoint);
        const rec = hits.get(hitEnemy) || { count: 0, headCount: 0, legCount: 0, point: endPoint, dist: shotDist };
        rec.dist = Math.min(rec.dist ?? shotDist, shotDist);
        rec.count++;
        if (hitPart === 'head') rec.headCount++;
        else if (hitPart === 'legs') rec.legCount++;
        hits.set(hitEnemy, rec);
      } else if (wallHit) {
        this._spawnImpact(endPoint, 0x7fe6ff);
      }
    }

    if (mode === 'full') return;

    let anyHit = false;
    let anyHeadShot = false;
    for (const [enemy, rec] of hits) {
      const legCount = rec.legCount || 0;
      let headCount = rec.headCount || 0;
      let bodyCount = Math.max(0, rec.count - headCount - legCount);
      if (d.headBodyRange && (rec.dist ?? 0) > d.headBodyRange) {
        bodyCount += headCount;
        headCount = 0;
      }
      const bodyDmg = d.damageBody ?? d.damage ?? 12;
      const headDmg = d.damageHead ?? 15;
      const legDmg = d.damageLeg ?? bodyDmg;
      const dmg = bodyCount * bodyDmg + headCount * headDmg + legCount * legDmg;
      const anyHead = rec.headCount > 0;
      const res = enemy.takeDamage(dmg, anyHead, rec.point);
      if (!res) continue;
      anyHit = true;
      if (anyHead) anyHeadShot = true;
      this.magDamage += res.dmg;
      this.hud?.addDamage?.(res.dmg);
      this.audio.playHit(res.type === 'kill' ? 'health' : anyHead ? 'head' : res.type);
      if (res.type === 'break') {
        this._grantFastReload(4000);
        this.hud?.shieldBreak?.();
      }
      if (this.hud?.addScore) this.hud.addScore(Math.round(res.dmg));
      if (res.type === 'kill') this._registerKill(anyHead);
      if (this.hud?.damageNumber) {
        const sp = rec.point.clone().project(this.camera);
        const sx = (sp.x * 0.5 + 0.5) * window.innerWidth;
        const sy = (-sp.y * 0.5 + 0.5) * window.innerHeight;
        this._lastDamageScreen = { x: sx + 56, y: sy - 4 };
        this.hud.damageNumber(sx + 56, sy - 4, (res.total ?? res.dmg) > 0 ? (res.total ?? res.dmg) : dmg, res.type, anyHead);
      }
      this._spawnImpact(rec.point, res.type === 'break' ? 0x7fd8ff : 0x9ff5ff);
    }

    if (anyHit) {
      this.hits++;
      if (anyHeadShot) this.headshots++;
      if (this.player.stats) { this.player.stats.hits = this.hits; this.player.stats.heads = this.headshots; }
      this.hud?.hitmarker?.(anyHeadShot);
    }
  }
  _refreshUnpackedAnchors(model, id) {
    if (!model) return;
    // 关键：锚点必须与 viewModelRoot 当前的姿态无关。
    // worldToLocal 用的是 root 此刻的 matrixWorld —— 加载时是腰射位、切枪后是 ADS 位，
    // 同一个世界点会得到不同的局部坐标，这就是「切枪后开镜视角变化」的根因。
    // 所以先把 root 归一化成 identity，再取样。
    const rootPos = this.viewModelRoot.position.clone();
    const rootRot = this.viewModelRoot.rotation.clone();
    const rootScale = this.viewModelRoot.scale.clone();
    // 说明：root 的姿态归零再取样，实测会让 ADS 位置整体偏移，
    // 这里保留原始局部坐标（加载时 root 处于腰射姿态），ADS 公式按此校准。

    const savedRot = model.rotation.clone();
    const savedZ = model.position.z;
    if (model.userData.baseRot) {
      const b0 = model.userData.baseRot;
      model.rotation.set(b0[0] - 0.035, b0[1], b0[2]);   // ADS_PITCH：开镜枪口略低，别挡住准心
    }
    if (model.userData.baseZ !== undefined) model.position.z = model.userData.baseZ + 0.38;
    model.updateMatrixWorld(true);
    const sightBox = new THREE.Box3();
    let hasSight = false;
    model.traverse((o) => {
      if (!o.isMesh) return;
      const mat = Array.isArray(o.material) ? o.material[0] : o.material;
      const nm = `${(mat && mat.name) || ''} ${o.name || ''}`;
      const isOptic = /hcog|holo|acog|aog|cro_|scope_lens|reflex|optic/i.test(nm);
      const isIron = /sight_front|sight_rear/i.test(nm);
      if (isOptic && !isIron) {
        sightBox.expandByObject(o);
        hasSight = true;
      }
    });
    const whole = new THREE.Box3().setFromObject(model);
    const wc = whole.getCenter(new THREE.Vector3());
    const ws = whole.getSize(new THREE.Vector3());
    const anchor = hasSight
      ? new THREE.Vector3(
          (sightBox.min.x + sightBox.max.x) / 2,
          sightBox.max.y - (sightBox.max.y - sightBox.min.y) * 0.15,
          (sightBox.min.z + sightBox.max.z) / 2)
      : new THREE.Vector3(wc.x, whole.max.y - ws.y * 0.06, wc.z);
    this.adsSightRoot = this.viewModelRoot.worldToLocal(anchor.clone());
    this.emissiveMats = [];
    model.traverse((o) => {
      if (o.isMesh && o.material && o.material.emissiveMap) this.emissiveMats.push(o.material);
    });
    // 侧面散热壳：击杀后向外张开并散发蓝光。
    // 每个模型只创建一次，否则每次切枪都会再加一组点光，最终触发 shader 重编译卡顿。
    this.sightRoots[id] = this.adsSightRoot;
    this.sightRoots[id + '_mats'] = this.emissiveMats;
    this._applyReactive(this.reactiveTier, false);
    model.rotation.copy(savedRot);
    model.position.z = savedZ;
    // 恢复 root 姿态
    this.viewModelRoot.position.copy(rootPos);
    this.viewModelRoot.rotation.copy(rootRot);
    this.viewModelRoot.scale.copy(rootScale);
    this.viewModelRoot.updateMatrixWorld(true);
    model.updateMatrixWorld(true);
  }

  /** 击杀反应进化（0/1/2/3 MAX，按武器独立）：R-99 两侧黑片呼吸张开+蓝光轻雾，Prowler 液冷管自转+开火加速 */
  _applyReactive(tier, flash = false, weaponId = this.current) {
    const next = Math.max(0, Math.min(3, Math.round(Number(tier) || 0)));
    const wid = weaponId || this.current;
    if (flash && (next > this.reactiveTier || next === 3)) {
      this._reactiveFlash = 1.0;
      if (wid === 'prowler' && next > 0) {
        this._prowlerSpinVel = Math.max(this._prowlerSpinVel || 0, 12.0 + next * 5.0);
      }
    }
    this.reactiveTier = next;
    const arTier = wid === 'ar' ? next : this.getWeaponTier('ar');
    const targets = [0, 0.36, 0.70, 1.0];
    if (!flash || wid !== 'ar') this._reactiveVis = targets[arTier];
    if (this._r99Uniforms) {
      this._r99Uniforms.uReactiveLevel.value = this._reactiveVis;
      this._r99Uniforms.uReactiveFlash.value = wid === 'ar' ? this._reactiveFlash : 0;
    }
    const r99 = this.models && this.models.ar;
    const fx = r99 && r99.userData && r99.userData.r99Fx;
    if (fx && fx.light) {
      fx.light.intensity = this._reactiveVis * 0.12 + (wid === 'ar' ? this._reactiveFlash * 0.14 : 0);
    }
  }

  /** 霰弹枪瞄具中心（ADS 时用相机准心前方的点，和准心完全对齐） */
  _sightWorld() {
    const dir = this.camera.getWorldDirection(new THREE.Vector3());
    const pos = this.camera.getWorldPosition(new THREE.Vector3());
    return pos.addScaledVector(dir, 0.35);
  }

  /** vmScene 相机是 70°~72°，主相机是 88°~100°；按 FOV 比例换算，屏幕位置才和枪模上的瞄具一致 */
  _vmToWorld(vm) {
    const camFov = THREE.MathUtils.degToRad(this.camera.fov || 88);
    const vmFov = THREE.MathUtils.degToRad((this.vmCamera && this.vmCamera.fov) || 70);
    const k = Math.tan(camFov * 0.5) / Math.tan(vmFov * 0.5);
    const p = vm.clone();
    p.x *= k;
    p.y *= k;
    return this.camera.localToWorld(p);
  }

  /** 枪上瞄具中心：霰弹枪取 HCOG，其他枪取解包时记录的 optic 中心 */
  _opticWorld() {
    if (this.current === 'shotgun') return this._sightMeshWorld();
    const m = this.currentModel;
    const local = m && m.userData.sightLocal;
    if (!local) return null;
    this.viewModelRoot.updateMatrixWorld(true);
    m.updateMatrixWorld(true);
    // vmScene 是独立场景，坐标等于相机空间；必须先转到世界，否则曳光会从世界原点附近冒出
    const vm = m.localToWorld(local.clone());
    return this._vmToWorld(vm);
  }

  /** 腰射时取枪上 HCOG 镜片中心的世界坐标 */
  _sightMeshWorld() {
    const m = this.currentModel;
    const sight = m && m.userData.shotgunSight;
    if (!sight || !sight.geometry) return null;
    this.viewModelRoot.updateMatrixWorld(true);
    sight.updateMatrixWorld(true);
    sight.geometry.computeBoundingBox();
    const b = sight.geometry.boundingBox;
    if (!b) return null;
    const c = b.getCenter(new THREE.Vector3());
    // 镜片中心在 bbox 上部 25%，不要取到下方支架
    c.z = b.min.z + (b.max.z - b.min.z) * 0.25;
    const vm = sight.localToWorld(c);
    return this._vmToWorld(vm);
  }

  _muzzleWorld() {
    // 在模型局部空间里取「长轴最大端」的中心，再用模型矩阵转到世界。
    // 在局部空间算，避免模型旋转后世界 bbox 的长轴不再是枪管方向。
    const m = this.currentModel;
    if (m && m.userData.isUnpacked) {
      const lb = new THREE.Box3();
      m.traverse((o) => {
        if (o.isMesh && o.geometry) {
          o.geometry.computeBoundingBox();
          if (o.geometry.boundingBox) lb.union(o.geometry.boundingBox);
        }
      });
      if (!lb.isEmpty()) {
        const size = lb.getSize(new THREE.Vector3());
        const c = lb.getCenter(new THREE.Vector3());
        const axis = (size.y >= size.x && size.y >= size.z) ? 'y'
          : (size.x >= size.z ? 'x' : 'z');
        const p = c.clone();
        p[axis] = lb.max[axis];      // 枪口在长轴正端
        this.viewModelRoot.updateMatrixWorld(true);
        m.updateMatrixWorld(true);
        const vm = m.localToWorld(p.clone());        // → vmScene 空间（= 相机空间）
        const world = this._vmToWorld(vm);           // → 主场景世界坐标（按 FOV 对齐屏幕位置）
        // 起点再往枪身方向退一点（沿视线反方向）
        const back = this.camera.getWorldDirection(new THREE.Vector3()).negate();
        return world.addScaledVector(back, 0.075);
      }
    }
    const local = (m && m.userData.muzzleLocal) || new THREE.Vector3(0, 0.006, -0.9);
    return this._vmToWorld(local.clone());
  }

  _muzzleFlash(pos, dir) {
    this.flash.position.copy(pos);
    this.flash.position.addScaledVector(dir, 0.06);
    this.flash.lookAt(pos.clone().add(dir));
    this.flash.material.opacity = 0.95;
    this.flash.material.rotation = Math.random() * Math.PI;
    const s = 0.6 + Math.random() * 0.5;
    this.flash.scale.set(s, s, s);
    this.muzzleLight.position.copy(pos);
    this.muzzleLight.intensity = 0;   // 枪口闪光已关闭（白球）
    this._flashLife = 0;
  }

  /**
   * 蒙皮刀根补偿：角色 rseq 的手腕/前臂轨道会把整把刀绕腕关节公转，
   * 直接播就“刀乱飞”。这里每帧把刀根骨骼的位移反算回来，
   * 让它原地转 —— 转刀、检视、挥砍都留在槽位里。
   */
  _compensateSkinPivot(root) {
    const comp = root && root.userData && root.userData.skinPivot;
    const anchor = root && root.userData && root.userData.basePos;
    if (!comp || !anchor) return;
    root.updateMatrixWorld(true);
    const now = root.worldToLocal(comp.bone.getWorldPosition(this._pivotTmp || (this._pivotTmp = new THREE.Vector3())));
    const dq = comp.base.clone().sub(now);              // root 局部空间
    dq.applyQuaternion(root.quaternion).multiplyScalar(root.scale.x || 1);   // → 父空间
    // 必须是「锚点 + 招式位移 + 本帧修正」的绝对摆位。
    // 错法：root.position.add(dq) —— worldToLocal 会把 root.position 完全消掉，
    // 于是 dq 每帧都等于同一个常量，累加就是正反馈：实测 0.3s 甩出 69 单位、
    // 1.05s 已到 -203 单位，刀直接飞出世界。
    root.position.copy(anchor).add(dq);
  }

  /** 按需加载独立动画 glb（拆分加载：主 glb 只带 hand_pose） */
  async loadMeleeClip(name) {
    this._meleeClips = this._meleeClips || {};
    if (this._meleeClips[name]) return this._meleeClips[name];
    const url = `./assets/models/knife_anim/${name}.glb`;
    const gltf = await new Promise((res, rej) => {
      const L = this._gltfLoader || (this._gltfLoader = new (window.__GLTFLoader)());
      L.load(url, res, undefined, rej);
    });
    const clip = gltf.animations && gltf.animations[0];
    if (clip) this._meleeClips[name] = clip;
    return clip;
  }

  /** 播一段近战动画（自动按需加载） */
  async playMeleeAnim(name, { loop = false } = {}) {
    const MX = this.mixers && this.mixers[this.current];
    if (!MX) return;
    // 这些 glb 是**整角色 rseq**（146 条轨道，含 jx_c_delta 位移根轨），不是武器级动画：
    // 手腕在角色空间里绕 jx 转一大圈，刀绑在 weapon_bone 上离腕关节 1.7 单位，
    // 播起来必然被甩出视图模型机位。视图模型只允许走程序化动作（meleeAnim）。
    if (MX.characterSpace) return;
    this.stopInspect();
    const clip = await this.loadMeleeClip(name);
    if (!clip) return;
    const act = MX.mixer.clipAction(clip);
    act.reset();
    act.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, loop ? Infinity : 1);
    act.clampWhenFinished = !loop;
    act.setEffectiveWeight(1);
    act.play();
    if (loop) this._inspectAct = act;
    return act;
  }

  /** 播真实 rseq 烘出的「武器相对相机」轨迹（assets/models/knife_anim/<name>.json） */
  async playMeleeRseq(name, { loop = false, attack = false } = {}) {
    const weapon = this.current;
    const model = this.currentModel;
    let data = null;
    try {
      const res = await fetch('./assets/models/knife_anim/' + name + '.json', { cache: 'no-store' });
      if (res.ok) data = await res.json();
    } catch (e) { /* offline */ }
    if (!data || !data.frames || !data.frames.length) return false;
    if (this.current !== weapon || this.currentModel !== model) return false;
    this.meleeRseq = { name, frames: data.frames, dur: data.dur, t: 0, loop, attack };
    this.meleeDraw = null;
    this.meleeAnim = null;
    this.meleeTwirl = 0;
    this.switchT = Math.max(this.switchT, attack ? 0 : (loop ? 0.32 : data.dur));
    return true;
  }

  _stopMeleeRseq() {
    this.meleeRseq = null;
  }

  /** 近战检视：V 键，蹲着看蹲姿检视，站着看站立检视（循环） */
  inspectMelee() {
    if (!this.def || this.def.kind !== 'melee') return;
    // 视图模型不播角色 rseq（见 playMeleeAnim 的说明），检视走程序化动作
    this.inspectWeapon();
  }

  /** 打断检视（移动/攻击时） */
  stopInspect() {
    if (this._inspectAct) { this._inspectAct.fadeOut(0.15); this._inspectAct = null; }
    this._stopMeleeRseq();
    if (this.meleeAnim && this.meleeAnim.def) {
      // 检视结束时可能停在 2π（视觉上就是 0），归一化掉，避免下一招倒转一整圈
      const TAU = Math.PI * 2;
      this.viewModelRoot.rotation.x -= Math.round(this.viewModelRoot.rotation.x / TAU) * TAU;
      this.viewModelRoot.rotation.y -= Math.round(this.viewModelRoot.rotation.y / TAU) * TAU;
      this.viewModelRoot.rotation.z -= Math.round(this.viewModelRoot.rotation.z / TAU) * TAU;
      this.meleeAnim = null;
    }
    this.inspecting = false;
  }

  /** 设置里选传家宝：切换近战槽的模型；正在持刀时立即换（若未懒加载完则排队等就位） */
  setMeleeChoice(id) {
    if (!ALL_WEAPONS[id] || ALL_WEAPONS[id].kind !== 'melee') return;
    this.meleeChoice = id;
    if (this.def && this.def.kind === 'melee' && this.current !== id) {
      if (this.models[id] && (!this._unpackedMode || this.models[id].userData?.isUnpacked)) {
        this.equip(id);
      } else {
        this._pendingSlot = id;
      }
    }
  }

  /** 跳跃 / 蹬墙跳：持近战时自动检视一次（不打断攻击/切刀/已有检视） */
  autoInspectFromMove() {
    if (!this.def || this.def.kind !== 'melee') return;
    if (this.switchT > 0 || this.meleeDraw || this.meleeDrawAbs || this.meleeAttackAnim) return;
    if (this.meleeTwirlAnim) return;
    this.inspectWeapon();
  }

  /** R 键近战动作已按用户要求删除；保留空实现避免旧输入路径报错 */
  twirl() { /* removed */ }

  /** 绝对动作起手过渡：记录当前位姿，随后 0.08s 内从它滑到新动作首帧 */
  _startAbsBlend(dur = 0.08) {
    const m = this.currentModel;
    this._absBlend = {
      t: 0,
      dur,
      pos: this.viewModelRoot.position.clone(),
      q: m ? m.quaternion.clone() : null,
    };
  }

  /** 近战攻击：匕首用 HIP → ADS 冲拳；Rivnation 用两段绝对姿态 */
  _meleeAttack() {
    if (this.meleeDraw || this.meleeDrawAbs) return;
    this._autoInspect = false;
    this.stopInspect();
    this._stopMeleeRseq();
    this.meleeMove = null;
    this.meleeAnim = null;
    this.meleeTwirl = 0;
    this.meleeTwirlAnim = null;
    this.meleeDrawAbs = null;
    this._startAbsBlend();
    if (this.current === 'knife2') {
      this.meleePose = null;
      this.meleeAttackAnim = { t: 0, dur: WeaponSystem.MELEE_ATTACK2.dur, def: WeaponSystem.MELEE_ATTACK2 };
    } else {
      // 匕首：两段绝对关键帧（握持 → A → B → 握持）
      this.meleePose = null;
      this.meleeAttackAnim = { t: 0, dur: WeaponSystem.MELEE_ATTACK1.dur, def: WeaponSystem.MELEE_ATTACK1 };
    }
    const d = this.def;
    this.reloading = 0;
    // 出伤仍在触发时立即结算；但下一刀要等完整动画结束
    this.fireTimer = 60 / Math.max(30, d.rpm || 120);
    if (this.meleeAttackAnim) {
      this.fireTimer = Math.max(this.fireTimer, this.meleeAttackAnim.dur);
    }
    // 有 soundAt 的动作（匕首）把刀声留到第二段，其余武器起手就响
    const delayedSound = !!(this.meleeAttackAnim && this.meleeAttackAnim.def.soundAt != null);
    if (!delayedSound) {
      this.audio.playMelee?.(this.current === 'knife2' ? 'bat' : 'knife');
      this.audio.playHit?.('health');
    }
    // 有 damageAt 的动作（匕首/球棒）等动作推进到第二段才出伤，其余武器按下即结算
    const animDef = this.meleeAttackAnim && this.meleeAttackAnim.def;
    if (!animDef || animDef.damageAt == null) {
      this._meleeStrike(d.range || 2.6, d.damageBody ?? d.damage ?? 50);
    }
  }

  /** 近战命中判定与结算：锥形范围内最近的一个敌人，返回是否命中 */
  _meleeStrike(range, rawDmg) {
    const origin = this.camera.getWorldPosition(new THREE.Vector3());
    const dir = this.camera.getWorldDirection(new THREE.Vector3());
    let hitEnemy = null, endPoint = origin.clone().addScaledVector(dir, range);
    for (const e of this.enemies || []) {
      if (!e.alive) continue;
      const to = e.pos.clone().add(new THREE.Vector3(0, 1.1, 0)).sub(origin);
      const dist = to.length();
      if (dist > range + 0.6) continue;
      if (to.normalize().dot(dir) < 0.55) continue;
      hitEnemy = e; endPoint = origin.clone().addScaledVector(dir, dist);
      break;
    }
    if (hitEnemy) {
      const res = hitEnemy.takeDamage(rawDmg, false, endPoint);
      // 只有刀“打碎护甲”才给快速换弹；普通命中/单纯切刀不给。
      // 击杀走统一结算，后续切枪时 fastReloadUntil 继续有效。
      if (res?.type === 'break' || res?.type === 'kill') this._grantFastReload(4000);
      if (res?.type === 'break') this.hud?.shieldBreak?.();
      if (res?.type === 'kill') this._registerKill(false);
      if (res && this.hud) {
        this.hud.addDamage?.(res.dmg);
        this.hud.addScore?.(Math.round(res.dmg));
        this.hud.hitmarker?.(false);
        if (this.hud.damageNumber) {
          const sp = endPoint.clone().project(this.camera);
          const sx = (sp.x * 0.5 + 0.5) * window.innerWidth;
          const sy = (-sp.y * 0.5 + 0.5) * window.innerHeight;
          this.hud.damageNumber(sx + 56, sy - 4, (res.total ?? res.dmg) > 0 ? (res.total ?? res.dmg) : rawDmg, res.type, false);
        }
      }
      this._spawnImpact?.(endPoint, 0x7fe8ff, 1.15, true);
      return true;
    }
    return false;
  }

  /**
   * 快速近战（默认 F）：持枪时也能直接出一下传家宝的刀。
   * 不换武器、不套近战姿态——只让枪身做一个短促的枪托前捅（meleeMove），
   * 命中、声音和震屏都落在捅出去的那一刻。
   */
  quickMelee() {
    // 每条 return 都记下原因：诊断行的 qm= 会显示它，
    // 否则「按了没反应」只能靠猜是哪个守卫挡的。
    const why = () => {
      if (!this.def) return 'nodef';
      if (!this.currentModel) return 'nomodel';
      if (this.meleeDraw) return 'draw';
      if (this.meleeDrawAbs) return 'drawAbs';
      if (this.switchT > 0) return 'switch';
      if (this._quickMelee) return 'qm';
      return '';
    };
    this._qmBlock = why();
    if (!this.def || !this.currentModel) return;
    if (this.def.kind === 'melee') { this._meleeAttack(); return; }
    if (this.meleeDraw || this.meleeDrawAbs || this.switchT > 0 || this._quickMelee) return;
    // 换弹中也能出招，但会把换弹打断（拔匣阶段保留 magOut 状态）
    if (this.reloading > 0) this._interruptReload();
    // 激光蓄力会被快速近战打断：光束熄灭、蓄力清零（已扣的子弹不退）
    if (this.def.kind === 'laser' && this._laserCycle) {
      this._laserCycle = false;
      this._laserHideBeam(0);
    }
    const md = ALL_WEAPONS[this.meleeChoice] || MELEE.knife;
    const def = WeaponSystem.QUICK_MELEE;
    this.meleeMove = { t: 0, def };
    this._quickMelee = {
      t: 0,
      dur: def.dur,
      impactAt: def.impactAt,
      range: md.range || 2.6,
      damage: md.damageBody ?? md.damage ?? 50,
      sound: this.meleeChoice === 'knife2' ? 'bat' : 'knife',
      impacted: false,
    };
    this.fireTimer = Math.max(this.fireTimer, def.dur * 0.8);
  }

  /** 攻击姿态混合：0=HIP，1=ADS；快出 + 到点停顿 + 回程慢起快收 */
  meleePoseK() {
    const p = this.meleePose;
    if (!p) return 0;
    const u = Math.min(1, Math.max(0, p.t / p.dur));
    // 0~0.26：快速冲出去，带一点过冲
    if (u < 0.26) {
      const a = u / 0.26;
      return 1.06 * (1 - Math.pow(1 - a, 3));
    }
    // 0.26~0.34：过冲收回 1
    if (u < 0.34) {
      const a = (u - 0.26) / 0.08;
      return 1.06 - 0.06 * a;
    }
    // 0.34~0.52：停在目标坐标，表现力量感
    if (u < 0.52) return 1;
    // 0.52~1：回程慢起、末段加速
    const a = (u - 0.52) / 0.48;
    return 1 - Math.pow(a, 2.6);
  }

  _spawnTracer(a, b, opts = {}) {
    const energy = !!opts.energy;
    const mid = (opts.mid || a.clone().add(b).multiplyScalar(0.5)).clone();
    if (a.distanceTo(b) < 0.25) return;
    // 前半段：从起点弯到原射线中点；控制点默认靠近起点。
    // Apex 的弹道是 projectile：飞行期间枪口还在随移动摆动，视觉上会形成横向弯曲。
    // 这里用玩家横向速度 × 子弹飞行时间，给控制点加一个横向偏移来近似这个效果。
    let ctrl = (opts.ctrl || mid.clone().addScaledVector(b.clone().sub(mid), -0.7)).clone();
    const camRight = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion);
    const strafe = this.player.vel ? this.player.vel.dot(camRight) : 0;
    const travel = a.distanceTo(b) / (this.def.kind === 'sniper' ? 500 : 300);
    const side = Math.max(-0.55, Math.min(0.55, strafe * travel));
    if (Math.abs(side) > 0.002) ctrl.addScaledVector(camRight, side);
    const first = new THREE.QuadraticBezierCurve3(a.clone(), ctrl, mid.clone());
    const second = new THREE.LineCurve3(mid.clone(), b.clone());
    const path = new THREE.CurvePath();
    path.add(first);
    path.add(second);
    if (!this.liveTracers) this.liveTracers = [];
    // 预创建池：最多 32 条，复用 mesh / material
    let slot = this.liveTracers.find((t) => t.life <= 0);
    if (!slot) {
      if (this.liveTracers.length >= 32) return;
      const mat = new THREE.MeshBasicMaterial({
        transparent: true, opacity: 0.75,
        blending: THREE.AdditiveBlending, depthWrite: false,
      });
      const mesh = new THREE.Mesh(new THREE.BufferGeometry(), mat);
      mesh.frustumCulled = false;
      mesh.visible = false;
      this.scene.add(mesh);
      slot = { mesh, life: 0, total: 0.1, geo: null };
      this.liveTracers.push(slot);
    }
    if (slot.geo) slot.geo.dispose();
    const radius = 0.015 * (energy ? 1.7 : 1.15);
    slot.geo = new THREE.TubeGeometry(path, 20, radius, 4, false);
    slot.mesh.geometry = slot.geo;
    slot.mesh.position.set(0, 0, 0);
    slot.mesh.quaternion.identity();
    slot.mesh.scale.set(1, 1, 1);
    slot.mesh.visible = true;
    slot.mesh.material.color.setHex(energy ? 0xb48eff : 0xffe49e);
    slot.mesh.material.toneMapped = false;
    slot.mesh.material.opacity = energy ? 0.94 : 0.90;
    slot.a = a.clone();
    slot.mid = mid.clone();
    slot.b = b.clone();
    slot.total = energy ? 0.19 : 0.16;
    slot.life = slot.total;
  }

  _enemyAtPoint(point) {
    for (const e of this.enemies) {
      if (!e.alive) continue;
      const part = e.partAtPoint ? e.partAtPoint(point) : null;
      if (part) return { enemy: e, part };
    }
    return null;
  }

  _spawnProjectile(origin, target, { def, visualOnly = false, group = null, color = null } = {}) {
    const d = def || this.def;
    const delta = target.clone().sub(origin);
    const dist = delta.length();

    // 贴脸：出弹点已经在敌人 AABB 内时 rayBox 会返回 null，直接就地结算
    if (!visualOnly) {
      const pointBlank = this._enemyAtPoint(origin);
      if (pointBlank) {
        this._projectileHit({ group, def: d }, pointBlank.enemy, origin.clone(), pointBlank.part);
        return;
      }
    }
    if (dist < 0.05) return;

    const dir = delta.multiplyScalar(1 / dist);
    const speed = d.bulletSpeed || 320;
    const gravity = visualOnly ? 0 : (d.bulletGravity ?? 9.8);
    const mat = new THREE.MeshBasicMaterial({
      color: color ?? d.tracerColor ?? 0xffe296,
      transparent: true, opacity: 0.96,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    });
    const mesh = new THREE.Mesh(this.projectileGeo, mat);
    mesh.frustumCulled = false;
    this.scene.add(mesh);
    const p = {
      pos: origin.clone(), prev: origin.clone(), vel: dir.clone().multiplyScalar(speed),
      targetDist: dist, traveled: 0, gravity, speed, def: d,
      visualOnly, group, mesh, life: 2.4, tailFade: 0,
    };
    this.projectiles.push(p);
    this._updateProjectileMesh(p);
    if (group) {
      group.projectiles.push(p);
      group.remaining = (group.remaining || 0) + 1;
    }
  }

  _updateProjectileMesh(p) {
    const v = p.vel.clone();
    if (v.lengthSq() < 1e-8) return;
    const dir = v.normalize();
    // 明显加长并提亮子弹飞行拖尾：按弹速自适应 5.5~11m 拖尾，同时限制不向后穿出枪口背面
    const maxLen = Math.min(11.0, Math.max(5.5, (p.speed || 400) * 0.016));
    const len = Math.max(1.4, Math.min(maxLen, (p.traveled || 0) + 1.8));
    p.mesh.position.copy(p.pos).addScaledVector(dir, -len * 0.5);
    p.mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    p.mesh.scale.set(1, len, 1);
    const fade = p.tailFade > 0 ? clamp(p.tailFade / 0.06, 0, 1) : 1;
    p.mesh.material.opacity = (p.visualOnly ? 0.96 : 0.92) * fade;
  }

  _removeProjectile(i) {
    const p = this.projectiles[i];
    if (!p) return;
    if (p.group) p.group.remaining = Math.max(0, (p.group.remaining || 0) - 1);
    this.scene.remove(p.mesh);
    try { p.mesh.material.dispose(); } catch (e) { /* noop */ }
    this.projectiles.splice(i, 1);
  }

  _updateProjectiles(dt) {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.life -= dt;
      if (p.life <= 0) { this._removeProjectile(i); continue; }
      p.prev.copy(p.pos);
      if (p.gravity) p.vel.y -= p.gravity * dt;
      const step = p.vel.clone().multiplyScalar(dt);
      const dist = step.length();
      if (dist < 1e-5) continue;
      const dir = step.clone().multiplyScalar(1 / dist);

      if (p.visualOnly) {
        if (p.tailFade > 0) {
          p.tailFade -= dt;
          if (p.tailFade <= 0) { this._removeProjectile(i); continue; }
          this._updateProjectileMesh(p);
          continue;
        }
        p.pos.add(step);
        p.traveled += dist;
        if (p.traveled >= p.targetDist) {
          p.pos.addScaledVector(dir, -(p.traveled - p.targetDist));
          p.traveled = p.targetDist;
          p.tailFade = 0.06;
        }
        this._updateProjectileMesh(p);
        continue;
      }

      let endT = dist;
      const wall = this.physics.raycast(p.pos, dir.toArray(), dist);
      if (wall && wall.t > 0 && wall.t < endT) endT = wall.t;
      let hitEnemy = null;
      let hitPart = null;
      // 敌人帧间走进弹丸位置时射线从盒内出发会漏判，先做包含判定
      const inside = this._enemyAtPoint(p.pos);
      if (inside) {
        hitEnemy = inside.enemy;
        hitPart = inside.part;
        endT = 0;
      } else {
        for (const e of this.enemies) {
          if (!e.alive) continue;
          const hit = e.rayHit(p.pos, dir, endT);
          if (hit && hit.t <= endT + 1e-6) {
            endT = hit.t;
            hitEnemy = e;
            hitPart = hit.part;
          }
        }
      }
      if (endT < dist - 1e-4) {
        p.pos.addScaledVector(dir, endT);
        this._projectileHit(p, hitEnemy, p.pos.clone(), hitPart);
        this._removeProjectile(i);
      } else {
        p.pos.add(step);
        p.traveled += dist;
        this._updateProjectileMesh(p);
      }
    }

    for (let i = this.volleys.length - 1; i >= 0; i--) {
      const g = this.volleys[i];
      g.life -= dt;
      if (g.timer >= 0) {
        // 命中后固定 35ms 汇总窗口，不再等所有零散弹丸落地（近距离手感）
        g.timer -= dt;
        if (g.timer <= 0) {
          this._finalizeVolley(g);
          g.finalized = true;
          this.volleys.splice(i, 1);
          continue;
        }
      }
      if (g.life <= 0 && (g.remaining || 0) <= 0) this.volleys.splice(i, 1);
    }
  }

  _projectileHit(p, enemy, point, part = null) {
    if (!enemy) {
      this._spawnImpact(point, 0x7fe6ff);
      return;
    }
    const relY = point.y - enemy.pos.y;
    const head = part ? part === 'head' : relY > HEADSHOT_MIN_Y;
    const leg = part ? part === 'legs' : relY < LEG_MAX_Y;

    if (p.group) {
      const g = p.group;
      const hitDist = point.distanceTo(this.player.eyePosition);
      if (g.finalized) {
        // 35ms 汇总窗口已结束后才落地的零散弹丸：直接结算，避免整发伤害被拖住
        const dd = p.def;
        let pd = head ? (dd.damageHead ?? dd.damage) : leg ? (dd.damageLeg ?? dd.damage) : (dd.damageBody ?? dd.damage);
        if (head && dd.headBodyRange && hitDist > dd.headBodyRange) pd = dd.damageBody ?? dd.damage;
        this._applyProjectileDamage(enemy, pd, head, point);
        return;
      }
      let rec = g.hits.get(enemy);
      if (!rec) { rec = { count: 0, headCount: 0, legCount: 0, point, dist: hitDist }; g.hits.set(enemy, rec); }
      rec.dist = Math.min(rec.dist ?? hitDist, hitDist);
      rec.count++;
      if (head) rec.headCount++;
      else if (leg) rec.legCount++;
      g.timer = 0.035;
      return;
    }

    const d = p.def;
    let dmg = head ? (d.damageHead ?? d.damage) : leg ? (d.damageLeg ?? d.damage) : (d.damageBody ?? d.damage);
    const dist = point.distanceTo(this.player.eyePosition);
    if (head && d.headBodyRange && dist > d.headBodyRange) dmg = d.damageBody ?? d.damage;
    this._applyProjectileDamage(enemy, dmg, head, point, d && d.id);
  }

  _applyProjectileDamage(enemy, dmg, head, point, weaponId = this.current) {
    const res = enemy.takeDamage(dmg, head, point);
    if (!res) return;
    this.magDamage += res.dmg;
    this.addWeaponDamage(weaponId || this.current, res.dmg);
    this.hits++;
    if (head) this.headshots++;
    if (this.player.stats) { this.player.stats.hits = this.hits; this.player.stats.heads = this.headshots; }
    this.hud?.addDamage?.(res.dmg);
    this.hud?.addScore?.(Math.round(res.dmg));
    this.audio.playHit(head ? 'head' : res.type);
    if (res.type === 'break') {
      this._grantFastReload(4000);
      this.hud?.shieldBreak?.();
    }
    if (res.type === 'kill') this._registerKill(head);
    this.hud?.hitmarker?.(head);
    if (res && this.hud?.damageNumber) {
      const sp = point.clone().project(this.camera);
      const sx = (sp.x * 0.5 + 0.5) * window.innerWidth;
      const sy = (-sp.y * 0.5 + 0.5) * window.innerHeight;
      const shown = res.total ?? res.dmg;
      this._lastDamageScreen = { x: sx + 56, y: sy - 4 };
      this.hud.damageNumber(sx + 56, sy - 4, shown, res.type, head);
    }
    this._spawnImpact(point, head ? 0xff4d9e : res.type === 'break' ? 0x7fd8ff : 0x9ff5ff);
  }

  _finalizeVolley(g) {
    g.finalized = true;
    const d = g.def;
    for (const [enemy, rec] of g.hits) {
      if (!enemy || !enemy.alive) continue;
      const legCount = rec.legCount || 0;
      let headCount = rec.headCount || 0;
      let bodyCount = Math.max(0, rec.count - headCount - legCount);
      if (d.headBodyRange && (rec.dist ?? 0) > d.headBodyRange) {
        bodyCount += headCount;
        headCount = 0;
      }
      const bodyDmg = d.damageBody ?? d.damage ?? 12;
      const headDmg = d.damageHead ?? 15;
      const legDmg = d.damageLeg ?? bodyDmg;
      const dmg = bodyCount * bodyDmg + headCount * headDmg + legCount * legDmg;
      if (dmg > 0) this._applyProjectileDamage(enemy, dmg, rec.headCount > 0, rec.point);
    }
    g.hits.clear();
  }

  _spawnShell(pos) {
    // 哈沃克、复仇女神、充能步枪为能量武器，不抛弹壳
    if (this.current === 'havoc' || this.current === 'smg' || this.current === 'laser') return;
    const m = new THREE.Mesh(this.shellGeo, this.shellMat);
    m.position.copy(pos);
    this.scene.add(m);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(this.camera.quaternion);
    const back = new THREE.Vector3(0, 0, 1).applyQuaternion(this.camera.quaternion);
    this.shells.push({
      mesh: m,
      vel: right.multiplyScalar(2.2 + Math.random()).addScaledVector(up, 1.6 + Math.random()).addScaledVector(back, 0.8),
      spin: new THREE.Vector3(Math.random() * 20, Math.random() * 20, Math.random() * 20),
      life: 1.4,
    });
  }

  _spawnImpact(pos, color, scale = 1, flash = false) {
    const s = Math.max(0.5, scale);
    const total = 0.35 + (s - 1) * 0.12;
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.05 * s, 8, 6), this.impactMat.clone());
    m.material.color.setHex(color);
    m.position.copy(pos);
    this.scene.add(m);
    this.impacts.push({ mesh: m, life: total, total });
    if (!flash) return;
    // 面向镜头的爆闪：视频里命中是一大团蓝白光，单靠小球不够
    if (!this._hitTex) this._hitTex = this._flashTexture();
    const sm = new THREE.SpriteMaterial({
      map: this._hitTex, color, transparent: true, opacity: 0.95,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false,
    });
    const sp = new THREE.Sprite(sm);
    sp.position.copy(pos);
    sp.scale.setScalar(0.7 * s);
    this.scene.add(sp);
    this.hitFlashes = this.hitFlashes || [];
    this.hitFlashes.push({ mesh: sp, life: 0.22, total: 0.22, base: 0.7 * s });
  }

  _updateEffects(dt) {
    if (this._flashLife > 0) {
      this._flashLife -= dt;
      this.flash.material.opacity = Math.max(0, this._flashLife / 0.045) * 0.95;
      this.muzzleLight.intensity = 0;
      if (this._flashLife <= 0) {
        this.flash.material.opacity = 0;
        this.muzzleLight.intensity = 0;
      }
    }
    for (const t of this.tracers) {
      if (t.life <= 0) continue;
      t.life -= dt;
      t.mesh.material.opacity = Math.max(0, t.life / 0.055) * 0.5;
      if (t.life <= 0) t.mesh.visible = false;
    }
    for (let i = this.shells.length - 1; i >= 0; i--) {
      const s = this.shells[i];
      s.life -= dt;
      s.vel.y -= 18 * dt;
      s.mesh.position.addScaledVector(s.vel, dt);
      s.mesh.rotation.x += s.spin.x * dt;
      s.mesh.rotation.y += s.spin.y * dt;
      s.mesh.rotation.z += s.spin.z * dt;
      if (s.mesh.position.y < 0.02) {
        s.mesh.position.y = 0.02;
        s.vel.multiplyScalar(0.4);
        s.vel.y = Math.abs(s.vel.y) * 0.35;
        s.spin.multiplyScalar(0.6);
      }
      if (s.life <= 0) {
        this.scene.remove(s.mesh);
        s.mesh.geometry?.dispose?.();
        s.mesh.material?.dispose?.();
        this.shells.splice(i, 1);
      }
    }
    for (let i = this.impacts.length - 1; i >= 0; i--) {
      const p = this.impacts[i];
      p.life -= dt;
      p.mesh.scale.multiplyScalar(1 + dt * 5);
      p.mesh.material.opacity = Math.max(0, p.life / (p.total || 0.35)) * 0.55;
      if (p.life <= 0) {
        this.scene.remove(p.mesh);
        p.mesh.geometry.dispose();
        p.mesh.material.dispose();
        this.impacts.splice(i, 1);
      }
    }
    if (this.hitFlashes) {
      for (let i = this.hitFlashes.length - 1; i >= 0; i--) {
        const h = this.hitFlashes[i];
        h.life -= dt;
        const k = 1 - Math.max(0, h.life) / h.total;
        h.mesh.scale.setScalar(h.base * (1 + k * 1.6));
        h.mesh.material.opacity = Math.max(0, h.life / h.total) * 0.95;
        if (h.life <= 0) {
          this.scene.remove(h.mesh);
          h.mesh.material.dispose();
          this.hitFlashes.splice(i, 1);
        }
      }
    }
    this.tracers = this.tracers.filter((t) => t.life > 0);
  }

  /**
   * 视图模型自愈：任何 NaN 或离谱的变换值一律拉回正常范围。
   * 枪模「突然变巨大 / 歪掉」通常就是某一帧算出了 NaN，
   * 之后 damp() 会一直返回 NaN 并永久保持 —— 这里直接重置断掉污染。
   */
  // 招式状态看门狗：这些字段各自靠「t 推进到 dur 就清」维护，一旦某个 dur
  // 变成 undefined/0，比较永远为 false，状态就永久卡住。而 _meleeAttack 与
  // autoInspectFromMove 的守卫都会检查它们 —— 表现是「传家宝再也打不出招、
  // 也检视不了」，只能切回枪再切刀才可能恢复。这里按各自时长给个硬上限，
  // 超时直接清，保证任何一条违规路径都不会把近战锁死。
  _vmStateWatchdog(dt) {
    const w = this._vmWatch || (this._vmWatch = Object.create(null));
    const tick = (key, max) => {
      if (!this[key]) { w[key] = 0; return; }
      const v = (w[key] || 0) + dt;
      if (v > max) { this[key] = null; w[key] = 0; }
      else w[key] = v;
    };
    tick('meleeDraw', 2.5);
    tick('meleeDrawAbs', 2.5);
    tick('meleeAnim', 3.5);
    tick('meleeTwirlAnim', 2.5);
    tick('meleeAttackAnim', 3.0);
    tick('_quickMelee', 2.0);
  }

  _vmSanitize() {
    const root = this.viewModelRoot;
    const s = root.scale.x;
    const p = root.position;
    const r = root.rotation;
    const badScale = !Number.isFinite(s) || s < 0.05 || s > 8;
    const badPos = !Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.z);
    const nanRot = !Number.isFinite(r.x) || !Number.isFinite(r.y) || !Number.isFinite(r.z);
    // 这是 _updateVisual 之后唯一还能改写 root 的地方，也是唯一能兜住
    // "招式用 rotation.set / quaternion.copy 硬覆盖后残留"的位置。
    // 开镜时（adsT > 0.5）任何超过 1.5° 的倾斜都只能是残留 —— 正常叠加只有
    // sway/跑墙的零点几度。之前阈值 0.25 rad 太宽，-4° 这种刚好漏过去。
    const leakRot = this.adsT > 0.5 && (Math.abs(r.x) > 0.026 || Math.abs(r.z) > 0.026);
    const badRot = nanRot || leakRot;
    if (!badScale && !badPos && !badRot) return;

    if (badScale) root.scale.setScalar(0.62);
    if (badPos) { p.x = 0; p.y = -0.22; p.z = -0.5; }
    if (badRot) r.set(0, 0, 0);
    this._vmFaultCount = (this._vmFaultCount || 0) + 1;
    this._vmFaultLast = `${badScale ? 'S' : ''}${badPos ? 'P' : ''}${badRot ? 'R' : ''}`;
  }

  _updateVisual(dt, adsEase, input) {
    if (!this.currentModel) return;
    // —— 防御性同步：任何时序问题都不允许出现「双枪」或「无枪」——
    // 深度遍历：任何带 isWeapon 标记但非当前枪的对象一律隐藏（防残留模型）
    this.viewModelRoot.traverse((o) => {
      if (o.userData && o.userData.isWeapon) o.visible = (o === this.currentModel);
      if (o.isMesh && o.userData && o.userData.isGlowPanel) o.visible = false;
    });
    const cm = this.currentModel;
    if (cm && cm.parent !== this.viewModelRoot) this.viewModelRoot.add(cm);
    if (!this.adsSightRoot && this.sightRoots[this.current]) {
      this.adsSightRoot = this.sightRoots[this.current];
    }
    // 后坐力回正
    // 回正：有 pattern 时用原生 hipfire/ads 两套回正弹簧（按 adsT 插值）
    {
      const _p = RECOIL_PATTERNS[this.def.recoilPattern || ''];
      if (_p) {
        this.recoilPitch = damp(this.recoilPitch, 0, springAt(_p, 'pitch', this.adsT), dt);
        this.recoilYaw = damp(this.recoilYaw, 0, springAt(_p, 'yaw', this.adsT), dt);
      } else {
        this.recoilPitch = damp(this.recoilPitch, 0, this.def.recoilRecover, dt);
        this.recoilYaw = damp(this.recoilYaw, 0, this.def.recoilRecover * 0.85, dt);
      }
    }

    // 应用到相机（视觉后坐力，射击方向取自相机，所以压枪有效）
    this.camera.rotation.x += this.recoilPitch;
    this.camera.rotation.y += this.recoilYaw;

    // 枪模弹簧
    this.kickVel += -this.kick * 260 * dt;
    this.kickVel *= Math.exp(-22 * dt);
    this.kick += this.kickVel * dt;
    this.kick = clamp(this.kick, -0.12, 0.06);

    // 鼠标摆动
    const mdx = input.mouseDX || 0;
    const mdy = input.mouseDY || 0;
    this.swayTargetX = clamp(-mdx * 0.0016, -0.05, 0.05);
    this.swayTargetY = clamp(mdy * 0.0014, -0.04, 0.04);
    this.swayX = damp(this.swayX, this.swayTargetX, 9, dt);
    this.swayY = damp(this.swayY, this.swayTargetY, 9, dt);

    // 跑动 bob
    const sp = this.player.horizontalSpeed;
    this.bobT += dt * (5 + sp);
    const bobScale = clamp(sp / MOVE.runSpeed, 0, 1.3) * (1 - adsEase);
    const bobX = Math.cos(this.bobT) * 0.014 * bobScale;
    const bobY = Math.sin(this.bobT * 2) * 0.011 * bobScale;

    // 弹匣换弹动画（有独立 clip mesh 时优先用它）
    const mx = this.mixers && this.mixers[this.current];
    if (mx) {
      mx.mixer.update(dt);
      // 蒙皮传家宝：角色 rseq 的手腕轨道会让刀绕腕关节公转（实测 0.4s 内甩出 1.2 单位，
      // 而刀身只有 ~0.5），所以每帧把「刀根骨骼」拉回槽位，让刀原地转而不是飞出屏幕
      this._compensateSkinPivot(this.currentModel);
    }

    const clip = this.clipMeshes && this.clipMeshes[this.current];
    if (!this._clipLog) {
      this._clipLog = 1;
      console.log('[clip]', this.current, clip ? 'found' : 'MISSING',
        clip ? `base=${clip.base.toArray().map((n) => n.toFixed(2)).join(',')} scale=${clip.scale.toFixed(4)}` : '');
    }
    if (clip && clip.mesh) {
      const unit = 1 / Math.max(clip.scale, 0.001);
      const dropDist = 0.14 * unit;
      const smg = this.current === 'smg';
      const sniper = this.current === 'sniper';
      const havoc = this.current === 'havoc';
      const sniperOut = 9.5;          // Kraber 侧挂弹匣：沿局部 +X 抽出
      if (this.reloading > 0) {
        const t = 1 - this.reloading / this.reloadTotal;
        if (this.reloadMode === 'insert') {
          // 分段换弹：弹匣已经在外面，只播插回（比完整换弹短）
          const a = clamp(t / 0.78, 0, 1);
          if (sniper) {
            clip.mesh.position.x = clip.base.x + (1 - a) * sniperOut;
            clip.mesh.position.y = clip.base.y;
            clip.mesh.position.z = clip.base.z;
            clip.mesh.visible = true;
          } else if (smg) {
            const left = 1 - a, down = 1 - a;
            clip.mesh.position.x = clip.base.x + left * dropDist;
            clip.mesh.position.y = clip.base.y;
            clip.mesh.position.z = clip.base.z + down * dropDist;
          } else if (havoc) {
            // 哈沃克分段插回：先在机身左侧(+X)抬平再横向推进弹匣槽，避免穿模下机匣
            const ease = (v) => v * v * (3 - 2 * v);
            const hOutX = 3.8, hDownZ = 5.0;
            const left = a < 0.45 ? 1 : 1 - ease((a - 0.45) / 0.55);
            const down = a < 0.45 ? 1 - ease(a / 0.45) : 0;
            clip.mesh.position.x = clip.base.x + left * hOutX;
            clip.mesh.position.y = clip.base.y;
            clip.mesh.position.z = clip.base.z + down * hDownZ;
          } else {
            clip.mesh.position.x = clip.base.x;
            clip.mesh.position.y = clip.base.y;
            clip.mesh.position.z = clip.base.z + (1 - a) * dropDist;
          }
          clip.mesh.visible = true;
        } else if (sniper) {
          // KRABER：整体向左下方沿曲线离开视野；回程原路返回
          const leftDist = 22;
          const downDist = 80;
          const ease = (v) => v * v * (3 - 2 * v);
          let u = 0;
          if (t < 0.10) {
            u = 0;
          } else if (t < 0.52) {
            u = ease((t - 0.10) / 0.42);
          } else if (t < 0.66) {
            u = 1;
          } else if (t < 0.94) {
            u = 1 - ease((t - 0.66) / 0.28);
          }
          // 曲线：x、y 同时变化，后半段更偏向下方，避免“先纯左再纯下”
          const cx = leftDist * (0.65 * u + 0.35 * u * u);
          const cy = -downDist * (0.35 * u + 0.65 * u * u);
          clip.mesh.position.x = clip.base.x + cx;
          clip.mesh.position.y = clip.base.y + cy;
          clip.mesh.position.z = clip.base.z;
          clip.mesh.visible = true;
        } else if (smg) {
          // 复仇女神：屏幕左 → 下 → 上 → 右归位
          // 模型局部 +X = 屏幕左，+Z = 屏幕下（实测轴映射）
          let left = 0, down = 0;
          if (t < 0.28) { left = t / 0.28; }                       // 左
          else if (t < 0.55) { left = 1; down = (t - 0.28) / 0.27; } // 下
          else if (t < 0.8) { const a = (t - 0.55) / 0.25; left = 1 - a; down = 1 - a; }  // 上 + 右
          clip.mesh.position.x = clip.base.x + left * dropDist;
          clip.mesh.position.y = clip.base.y;
          clip.mesh.position.z = clip.base.z + down * dropDist;
          clip.mesh.visible = !(t > 0.5 && t < 0.58);
        } else if (havoc) {
          // 哈沃克：弹匣仓上下被导轨与下机匣封死、左右(+X/-X)完全敞开；
          // 必须先向屏幕左侧(+X)水平滑出机身，再向下换电池、抬起后水平推进，彻底消除下机匣穿模
          const ease = (v) => v * v * (3 - 2 * v);
          const hOutX = 3.8, hDownZ = 5.0;
          let left = 0, down = 0, vis = true;
          if (t < 0.18) { left = 0; down = 0; }
          else if (t < 0.34) { left = ease((t - 0.18) / 0.16); down = 0; }
          else if (t < 0.46) { left = 1; down = ease((t - 0.34) / 0.12); }
          else if (t < 0.56) { left = 1; down = 1; vis = false; }
          else if (t < 0.66) { left = 1; down = 1 - ease((t - 0.56) / 0.10); }
          else if (t < 0.78) { left = 1 - ease((t - 0.66) / 0.12); down = 0; }
          clip.mesh.position.x = clip.base.x + left * hOutX;
          clip.mesh.position.y = clip.base.y;
          clip.mesh.position.z = clip.base.z + down * hDownZ;
          clip.mesh.visible = vis;
        } else {
          // R-99：向下 → 向上（局部 +Z = 屏幕下，不再用会横向偏移的 Y）
          let out = 0;
          if (t < 0.32) out = t / 0.32;
          else if (t < 0.52) out = 1;
          else if (t < 0.82) out = 1 - (t - 0.52) / 0.30;
          clip.mesh.position.x = clip.base.x;
          clip.mesh.position.y = clip.base.y;
          clip.mesh.position.z = clip.base.z + out * dropDist;
          clip.mesh.visible = out < 0.985;
        }
      } else if (this.segmentedReload && this.magOut) {
        // 弹匣已拔出且未在换弹：留在外面并隐藏，等下次插回
        if (sniper) {
          clip.mesh.position.x = clip.base.x + sniperOut;
          clip.mesh.position.y = clip.base.y;
          clip.mesh.position.z = clip.base.z;
          clip.mesh.visible = false;
        } else if (smg) {
          clip.mesh.position.x = clip.base.x + dropDist;
          clip.mesh.position.y = clip.base.y;
          clip.mesh.position.z = clip.base.z + dropDist;
        } else {
          clip.mesh.position.x = clip.base.x;
          clip.mesh.position.y = clip.base.y;
          clip.mesh.position.z = clip.base.z + dropDist;
        }
        clip.mesh.visible = false;
      } else {
        clip.mesh.position.x = clip.base.x;
        clip.mesh.position.y = clip.base.y;
        clip.mesh.position.z = clip.base.z;
        clip.mesh.visible = true;
      }
      // PEACEKEEPER 的独立弹匣与枪身没有对齐，任何状态都不显示，避免悬空
      if (this.current === 'shotgun') clip.mesh.visible = false;
    }

    // PEACEKEEPER：换弹时前半段枪身绕 rx 负方向转到 -90° 再转回
    const front = this.currentModel && this.currentModel.userData.shotgunFront;
    if (front) {
      if (this.current === 'shotgun' && this.reloading > 0) {
        const t = 1 - this.reloading / Math.max(0.001, this.reloadTotal);
        // 与机械声对齐：0→0.15 放下，0.15→0.68 保持，0.68→0.9 收回
        const down = Math.min(1, t / 0.15);
        const up = t > 0.68 ? Math.min(1, (t - 0.68) / 0.22) : 0;
        front.rotation.x = Math.PI / 2 * (down - up);
      } else {
        front.rotation.x = 0;
      }
    }
    // 和平捍卫者神话动作模组：收束蓄力与开火时鲨鱼上下颚咬合张嘴、两侧机械鱼肋外张呼吸、转枪上膛时下杠杆拉栓
    const pkM = this.models && this.models.shotgun;
    if (pkM && pkM.userData && pkM.userData.pkMythic) {
      const m = pkM.userData.pkMythic;
      const isPk = this.current === 'shotgun' && this.reloading <= 0;
      const spinP = (isPk && this.shotgunSpin) ? clamp(this.shotgunSpin.t / Math.max(this.shotgunSpin.dur, 0.01), 0, 1) : 0;
      const fireSnap = spinP > 0 ? Math.sin(Math.min(1, spinP * 2.4) * Math.PI) : 0;
      const choke = isPk ? clamp(this.adsConverge || 0, 0, 1) : 0;
      const jawTarget = isPk ? Math.min(1.15, choke * 0.65 + fireSnap * 0.95) : 0;
      const ribTarget = isPk ? Math.min(1.1, choke * 0.75 + fireSnap * 0.85) : 0;
      this._pkJawOpen = damp(this._pkJawOpen || 0, jawTarget, jawTarget > (this._pkJawOpen || 0) ? 16 : 6.5, dt);
      this._pkRibOpen = damp(this._pkRibOpen || 0, ribTarget, ribTarget > (this._pkRibOpen || 0) ? 14 : 5.5, dt);
      const leverSwing = spinP > 0 ? Math.sin(spinP * Math.PI) : 0;
      if (m.head) m.head.rotation.x = -0.14 * this._pkJawOpen;
      if (m.jaw) m.jaw.rotation.x = 0.48 * this._pkJawOpen;
      if (m.ribsL) {
        m.ribsL.position.x = m.ribsLBaseX + 0.36 * this._pkRibOpen;
        m.ribsL.rotation.z = -0.22 * this._pkRibOpen;
      }
      if (m.ribsR) {
        m.ribsR.position.x = m.ribsRBaseX - 0.36 * this._pkRibOpen;
        m.ribsR.rotation.z = 0.22 * this._pkRibOpen;
      }
      if (m.lever) m.lever.rotation.x = -0.78 * leverSwing;
    }

    // 猎兽：按猎兽自身击杀进化档位(0/1/2/3)获得持续自转（0/2.2/4.8/8.5 rad/s），开火加速后平滑回落；同步刷新尾部余弹屏幕
    const pSpin = this.currentModel && this.currentModel.userData.prowlerSpinner;
    if (pSpin && this.current === 'prowler') {
      const pTier = this.getWeaponTier('prowler');
      const idleSpin = [0, 2.2, 4.8, 8.5][pTier] ?? 0;
      this._prowlerSpinVel = damp(this._prowlerSpinVel || 0, idleSpin, 5.5, dt);
      if (this._prowlerSpinVel > 0.01) {
        pSpin.rotation.y += this._prowlerSpinVel * dt;
      }
    }
    if (this.current === 'prowler') this._updateProwlerAmmoScreen();
    if (this.current === 'ar') {
      this._updateR99ReactiveFx(dt);
      this._updateR99AmmoTriangle();
    }
    this._updateOpticAmmoBar();
    if (this._havocArcFlash > 0) this._havocArcFlash = Math.max(0, this._havocArcFlash - dt * 4.5);
    if (this._nemesisArcFlash > 0) this._nemesisArcFlash = Math.max(0, this._nemesisArcFlash - dt * 3.8);
    if (this.current === 'havoc') {
      const hArcLevel = (this._havocTriggerHeld && (this._spinup || 0) > 0.08 ? (0.35 + this._spinup * 0.65) : 0)
        + (this._havocArcFlash || 0) * 0.65 + Math.max(0, (this._havocHeat || 0) - 0.35) * 0.45;
      this._updateLightningFx('havoc', dt, Math.min(1.2, hArcLevel));
    } else if (this.current === 'smg') {
      const nArcLevel = (this._nemesisArcFlash || 0) * 0.95 + Math.max(0, (this._nemesisCharge || 0) - 0.30) * 0.65;
      this._updateLightningFx('smg', dt, Math.min(1.2, nArcLevel));
    }
    // 哈沃克：蓄力/开火时圆柱弹匣绕自身 Y 轴旋转、枪身熔岩自发光升温发亮；停火后平滑减速停转并缓缓冷却
    const hModel = this.models && this.models.havoc;
    if (hModel && hModel.userData) {
      const activeHavoc = this.current === 'havoc' && this.reloading <= 0 && this._havocTriggerHeld && (this._spinup || 0) > 0.01;
      const targetSpin = activeHavoc ? (5 + this._spinup * 17) : 0;
      const targetHeat = activeHavoc ? (0.28 + this._spinup * 0.72) : 0;
      const spinRate = activeHavoc ? 7.5 : (this.reloading > 0 ? 14.0 : 2.6);
      const heatRate = activeHavoc ? 6.0 : 1.7;
      this._havocSpinVel = damp(this._havocSpinVel || 0, targetSpin, spinRate, dt);
      this._havocHeat = damp(this._havocHeat || 0, targetHeat, heatRate, dt);
      const hClip = hModel.userData.havocClip;
      if (hClip && this.current === 'havoc' && this._havocSpinVel > 0.01) {
        hClip.rotation.y += this._havocSpinVel * dt;
      }
      // 哈沃克蓄力/开火时上下枪管护罩沿原版 charge_0.cast 轨道向前伸展并上下张开，停火/换弹平滑收回
      const targetOpen = (this.current === 'havoc' && this.reloading <= 0 && (activeHavoc || (this._havocHeat || 0) > 0.35))
        ? Math.max(this._spinup || 0, Math.min(1, this._havocHeat || 0))
        : 0;
      this._havocBarrelOpen = damp(this._havocBarrelOpen || 0, targetOpen, targetOpen > (this._havocBarrelOpen || 0) ? 9.5 : 4.2, dt);
      const hTop = hModel.userData.havocBarrelTop;
      const hBot = hModel.userData.havocBarrelBot;
      if (hTop) hTop.position.set(0, 1.707 * this._havocBarrelOpen, -0.524 * this._havocBarrelOpen);
      if (hBot) hBot.position.set(0, 1.707 * this._havocBarrelOpen, 0.512 * this._havocBarrelOpen);
      const lavaMats = hModel.userData.havocLavaMats;
      if (lavaMats && lavaMats.length) {
        const heat = Math.max(0, Math.min(1.15, this._havocHeat || 0));
        const flicker = 0.94 + 0.06 * Math.sin((this._reactiveTime || 0) * 11.0);
        const inten = (0.32 + heat * 3.1) * flicker;
        const r = 0.85 + Math.min(1, heat) * 0.15;
        const g = 0.30 + Math.min(1, heat) * 0.36;
        const b = 0.08 + Math.min(1, heat) * 0.16;
        for (const lm of lavaMats) {
          lm.emissiveIntensity = inten;
          lm.emissive.setRGB(r, g, b);
        }
      }
    }
    // 复仇女神：停火保持 4.5s 后 6s 平滑衰退，同步驱动枪身紫光充能亮度与射速能量条
    if ((this._nemesisHold || 0) > 0) {
      this._nemesisHold = Math.max(0, this._nemesisHold - dt);
    } else if ((this._nemesisCharge || 0) > 0) {
      const decayDur = (ALL_WEAPONS.smg && ALL_WEAPONS.smg.chargeDecayTime) || 6.0;
      this._nemesisCharge = Math.max(0, this._nemesisCharge - dt / decayDur);
    }
    const nModel = this.models && this.models.smg;
    const nemMats = nModel && nModel.userData && nModel.userData.nemesisGlowMats;
    if (nemMats && nemMats.length) {
      const c = Math.max(0, Math.min(1, this._nemesisCharge || 0));
      const pulse = 0.94 + 0.06 * Math.sin((this._reactiveTime || 0) * (3.0 + c * 7.0));
      const inten = (0.08 + Math.pow(c, 0.85) * 4.8) * pulse;
      for (const nm of nemMats) {
        nm.emissiveIntensity = inten;
        nm.emissive.setRGB(0.38 + c * 0.58, 0.10 + c * 0.56, 0.62 + c * 0.38);
      }
    }

    // 换弹动作
    let reloadRot = 0, reloadY = 0, reloadZ = 0;
    let havocReloadLift = 0;
    if (this.reloading > 0) {
      const t = 1 - this.reloading / Math.max(0.001, this.reloadTotal);
      if (this.current === 'havoc') {
        const sm = (u) => u * u * (3 - 2 * u);
        if (t < 0.18) havocReloadLift = sm(t / 0.18);
        else if (t < 0.80) havocReloadLift = 1;
        else havocReloadLift = 1 - sm((t - 0.80) / 0.20);
      } else {
        const curve = Math.sin(Math.min(1, t * 1.05) * Math.PI);
        reloadRot = 0;
        reloadY = (this.reloadMode === 'insert' ? -0.02 : -0.035) * curve;
        reloadZ = 0;
      }
    }
    // 切枪
    let switchY = 0;
    // 近战切刀有自己的入画关键帧，不能再叠加通用滑入
    if (this.switchT > 0 && !this.meleeDraw && !this.meleeDrawAbs && !this.meleeRseq) switchY = -(this.switchT / 0.32) * 0.35;

    // 滑铲/跑墙的枪身姿态
    let stateRotZ = 0;
    let stateY = 0;
    if (this.player.state === 'slide') { stateRotZ = 0.18; stateY = -0.02; }
    if (this.player.state === 'wallrun') { stateRotZ = -this.player.wallSide * 0.14; }
    if (!this.player.onGround) { stateY += -0.015; }

    const OPTIC_Y = 0.104;
    // —— 每把枪独立的构图参数（tune.html 实测标定）——
    const POSE = WeaponSystem.POSE[this.current] || WeaponSystem.POSE.ar;
    const D = Math.PI / 180;
    const HIP_SCALE = POSE.hip[0];
    const HIP_POS   = POSE.hip[1];
    const HIP_ROT   = [ POSE.hip[2][0] * D, POSE.hip[2][1] * D, POSE.hip[2][2] * D ];
    const activeOptic = this.getActiveOptic(this.current);
    const ADS_ENTRY = (POSE.adsByOptic && activeOptic && POSE.adsByOptic[activeOptic]) || POSE.ads;
    const ADS_SCALE = ADS_ENTRY[0];
    const ADS_POS   = ADS_ENTRY[1];
    const ADS_ROT   = [ ADS_ENTRY[2][0] * D, ADS_ENTRY[2][1] * D, ADS_ENTRY[2][2] * D ];
    const T = this._tune;
    const TH = this._tuneHip;
    const HAVOC_REL_SCALE = 0.90;
    const HAVOC_REL_POS = [ 0.029, -0.152, -0.494 ];
    const HAVOC_REL_ROT = [ -24.7 * D, 180 * D, 0 ];
    const hipScaleBase = TH ? TH.scale : HIP_SCALE;
    const hipScale = havocReloadLift > 0 ? lerp(hipScaleBase, HAVOC_REL_SCALE, havocReloadLift) : hipScaleBase;
    const adsScaleNow = T ? T.scale : ADS_SCALE;
    const m = this.currentModel;
    const unpacked = !!(m && m.userData.isUnpacked);
    // 近战攻击姿态：HIP → ADS → 停顿 → HIP
    if (this.meleePose) {
      this.meleePose.t += dt;
      if (this.meleePose.t >= this.meleePose.dur) this.meleePose = null;
    }
    // V 原地转刀：绝对姿态关键帧（Y 同方向转到 −370°）
    let twirlPose = null;
    if (this.meleeTwirlAnim) {
      this.meleeTwirlAnim.t += dt;
      if (this.meleeTwirlAnim.t >= this.meleeTwirlAnim.dur) this.meleeTwirlAnim = null;
      else {
        const twDef = this.meleeTwirlAnim.def || WeaponSystem.MELEE_TWIRL;
        twirlPose = WeaponSystem.samplePose(twDef, this.meleeTwirlAnim.t / this.meleeTwirlAnim.dur);
      }
    }
    // Rivnation：攻击 / 切刀也是绝对姿态关键帧
    let attackPose = null;
    if (this.meleeAttackAnim) {
      const aa = this.meleeAttackAnim;
      aa.t += dt;
      const u = aa.t / aa.dur;
      // 第二段起手才结算伤害（不再按下即出伤）
      if (!aa.struck && aa.def.damageAt != null && u >= aa.def.damageAt) {
        aa.struck = true;
        const md = this.def || {};
        this._meleeStrike(md.range || 2.6, md.damageBody ?? md.damage ?? 50);
      }
      // 关键帧上挂的震屏 / 刀声（第二段落点）。与是否命中无关，每次攻击只触发一次。
      if (!aa.shook && aa.def.shakeAt != null && u >= aa.def.shakeAt) {
        aa.shook = true;
        if (this.player) {
          this.player.shake = Math.min(1, (this.player.shake || 0) + (aa.def.shakeAmt ?? 0.4));
          this.player.camKickX += aa.def.kickX ?? 0;
          this.player.camKickZ += (Math.random() * 2 - 1) * (aa.def.kickZ ?? 0);
        }
      }
      if (!aa.sounded && aa.def.soundAt != null && u >= aa.def.soundAt) {
        aa.sounded = true;
        // 球棒用肘击采样，匕首用刀声 + 命中音，快速近战用棍击采样
        if (this.current === 'knife2') {
          if (!this.audio.playMeleeElbow?.()) this.audio.playMelee?.('bat');
        } else {
          this.audio.playMelee?.('knife');
          this.audio.playHit?.('health');
        }
      }
      if (aa.t >= aa.dur) this.meleeAttackAnim = null;
      else attackPose = WeaponSystem.samplePose(aa.def, u);
    }
    let drawAbsPose = null;
    if (this.meleeDrawAbs) {
      this.meleeDrawAbs.t += dt;
      if (this.meleeDrawAbs.t >= this.meleeDrawAbs.dur) this.meleeDrawAbs = null;
      else drawAbsPose = WeaponSystem.samplePose(this.meleeDrawAbs.def,
        this.meleeDrawAbs.t / this.meleeDrawAbs.dur);
    }
    const absPose = drawAbsPose || attackPose || twirlPose;
    // 绝对动作的入场过渡：动作切换时从上一帧姿态平滑过去（0.08s）
    let ab = this._absBlend;
    let abE = 0;
    if (ab) {
      ab.t += dt;
      const w = Math.min(1, ab.t / ab.dur);
      abE = w * w * (3 - 2 * w);
      if (w >= 1) {
        this._absBlend = null;
        ab = null;
        abE = 0;
      }
    }
    const meleeK = this.def.kind === 'melee' ? this.meleePoseK() : 0;
    const poseBlend = this.def.kind === 'melee' ? meleeK : adsEase;
    const absScale = absPose && absPose.length > 6 ? absPose[6] : null;
    const vmScale = absScale != null ? absScale : lerp(hipScale, adsScaleNow, poseBlend);
    this.viewModelRoot.scale.setScalar(vmScale);
    // 近战招式求值：关键帧插值 + smoothstep 缓动。
    // 必须在这里（旋转块之前）求值，后面的 rotation 叠加要用它
    let mv = null;
    if (this.meleeMove && !this.meleeDraw) {
      this.meleeMove.t += dt / this.meleeMove.def.dur;
      if (this.meleeMove.t >= 1) this.meleeMove = null;
      else mv = WeaponSystem.sampleMove(this.meleeMove.def, this.meleeMove.t);
    }
    // 切刀：绝对播放关键帧（首帧在画面外，末帧归零）
    let draw = null;
    if (this.meleeDraw) {
      this.meleeDraw.t += dt / this.meleeDraw.def.dur;
      if (this.meleeDraw.t >= 1) this.meleeDraw = null;
      else draw = WeaponSystem.sampleMove(this.meleeDraw.def, this.meleeDraw.t);
    }

    if (this.meleeTwirl > 0) this.meleeTwirl = Math.max(0, this.meleeTwirl - dt / 0.55);
    if (unpacked) {
      const b = m.userData.baseRot || [0, Math.PI, 0];
      const k = 1 - adsEase;                       // 开镜时姿态归零
      // 近战攻击/转刀/切刀：绝对或 HIP→ADS 插值
      if (this.def.kind === 'melee' && absPose) {
        m.rotation.set(absPose[3] * D, absPose[4] * D, absPose[5] * D);
        // 绝对动作起手的过渡：从上一帧姿态 slerp 过来，避免打断转刀/上一刀时瞬移
        if (ab && abE > 0 && ab.q) {
          const tq = new THREE.Quaternion().setFromEuler(m.rotation);
          m.quaternion.copy(ab.q).slerp(tq, abE);
        }
      } else if (this.def.kind === 'melee' && this.meleePose) {
        m.rotation.set(
          lerp(HIP_ROT[0], ADS_ROT[0], meleeK),
          lerp(HIP_ROT[1], ADS_ROT[1], meleeK),
          lerp(HIP_ROT[2], ADS_ROT[2], meleeK),
        );
      } else if (adsEase < 0.5) {
        // 腰射：优先用调参的 hip 旋转；哈沃克换弹期平滑抬枪到 HAVOC_REL_ROT
        const baseHipRot = (TH && TH.rot) ? TH.rot : HIP_ROT;
        if (havocReloadLift > 0) {
          m.rotation.set(
            lerp(baseHipRot[0], HAVOC_REL_ROT[0], havocReloadLift),
            lerp(baseHipRot[1], HAVOC_REL_ROT[1], havocReloadLift),
            lerp(baseHipRot[2], HAVOC_REL_ROT[2], havocReloadLift),
          );
        } else {
          m.rotation.set(baseHipRot[0], baseHipRot[1], baseHipRot[2]);
        }
      } else if (this._tune && this._tune.rot) {
        // 开镜：优先用调参的 ads 旋转
        m.rotation.set(this._tune.rot[0], this._tune.rot[1], this._tune.rot[2]);
      } else {
        m.rotation.set(ADS_ROT[0], ADS_ROT[1], ADS_ROT[2]);
      }
    // 近战转刀：绕刀轴自转一整圈（不叠加到位置，避免乱飞）
      if (this.meleeTwirl > 0) {
        m.rotation.z += (1 - this.meleeTwirl) * Math.PI * 2;
      }
    }
    // PEACEKEEPER：每次开火绕本地 rx 正方向转一整圈（视觉，不影响弹道）
    if (this.current === 'shotgun' && this.shotgunSpin) {
      const p = clamp(this.shotgunSpin.t / this.shotgunSpin.dur, 0, 1);
      m.rotation.x += Math.PI * 2 * p;
    }
    const hipPos = unpacked
      ? (TH ? new THREE.Vector3(TH.pos[0], TH.pos[1], TH.pos[2]) : new THREE.Vector3(...HIP_POS))
      : new THREE.Vector3(0.19, -0.185, -0.66);
    if (havocReloadLift > 0 && unpacked) {
      hipPos.set(
        lerp(hipPos.x, HAVOC_REL_POS[0], havocReloadLift),
        lerp(hipPos.y, HAVOC_REL_POS[1], havocReloadLift),
        lerp(hipPos.z, HAVOC_REL_POS[2], havocReloadLift),
      );
    }
    const adsPos = this.currentModel && this.currentModel.userData.isUnpacked
      ? (T ? new THREE.Vector3(T.pos[0], T.pos[1], T.pos[2]) : new THREE.Vector3(...ADS_POS))
      : new THREE.Vector3(0, -OPTIC_Y * ADS_SCALE, -0.42);

    let target;
    if (this.def.kind === 'melee' && absPose) {
      target = new THREE.Vector3(absPose[0], absPose[1], absPose[2]);
    } else {
      target = new THREE.Vector3().lerpVectors(hipPos, adsPos, poseBlend);
    }
    // 招式/切刀位移（视图模型空间）。位移作用在「握把」上（见下面的枢轴补偿）
    if (draw) {
      target.x += draw[0]; target.y += draw[1]; target.z += draw[2];
    } else if (mv) {
      target.x += mv[0]; target.y += mv[1]; target.z += mv[2];
    }
    const swayScale = lerp(1, 0.06, adsEase);   // 开镜时把晃动压到几乎为零
    target.x += (this.swayX + bobX) * swayScale;
    target.y += (this.swayY + bobY) * swayScale + reloadY + stateY + switchY;
    target.z += reloadZ;   // 射击不改变枪身位置

    // 招式旋转作用在 viewModelRoot 上：它是相机的子节点，
    // 所以这里的 Z 就是屏幕轴（画面内转）、X 是朝镜头翻、Y 是左右偏。
    // 绝不往模型局部欧拉上加 —— 换基（比如 -155,-10,-83）后局部轴和屏幕轴完全不对应，
    // 同一个增量会往反方向走，而且幅度被压扁（用户反馈的「方向不对、幅度很小」）。
    if (draw) {
      // 切刀用绝对姿态，跟关键帧走，避免阻尼把 0.7s 的转刀磨平
      this.viewModelRoot.rotation.set(draw[3], draw[4], draw[5]);
    } else {
      const mvRotX = mv ? mv[3] : 0, mvRotY = mv ? mv[4] : 0, mvRotZ = mv ? mv[5] : 0;
      const rotTargetX = reloadRot + this.swayY * 1.4 * lerp(1, 0.05, adsEase) + mvRotX;
      const rotTargetY = this.swayX * 2.2 * lerp(1, 0.05, adsEase) + stateRotZ * 0.4 + mvRotY;
      const rotTargetZ = lerp(stateRotZ, 0, adsEase) + reloadRot * 0.4 + mvRotZ;
      // 开镜越深，越把这个「渐入渐出」的叠加压掉（招式本身在后面才覆盖，
      // 真正的兜底在 _vmSanitize）。
      const rollK = 1 - adsEase;
      if (rollK < 1) {
        this.viewModelRoot.rotation.x *= rollK;
        this.viewModelRoot.rotation.y *= rollK;
        this.viewModelRoot.rotation.z *= rollK;
      }
      this.viewModelRoot.rotation.x = damp(this.viewModelRoot.rotation.x, rotTargetX, mv ? 34 : 18, dt);
      this.viewModelRoot.rotation.y = damp(this.viewModelRoot.rotation.y, rotTargetY, mv ? 34 : 18, dt);
      this.viewModelRoot.rotation.z = damp(this.viewModelRoot.rotation.z, rotTargetZ, mv ? 34 : 16, dt);
    }

    // 检视 / 转刀 动作叠加到枪模
    let meleeLift = 0;
    let meleeShiftX = 0;
    let inspectOff = null;
    if (this.meleeAnim && !draw) {
      const a = this.meleeAnim;
      a.t += dt;
      const p = Math.min(1, a.t / a.dur);
      if (a.def) {
        // 3 种检视：关键帧绝对姿态（2s 级慢动作，用阻尼会被磨平）
        const ins = WeaponSystem.sampleMove(a.def, p);
        this.viewModelRoot.rotation.set(ins[3], ins[4], ins[5]);
        inspectOff = ins;
        if (p >= 1) {
          const TAU = Math.PI * 2;
          this.viewModelRoot.rotation.x -= Math.round(this.viewModelRoot.rotation.x / TAU) * TAU;
          this.viewModelRoot.rotation.y -= Math.round(this.viewModelRoot.rotation.y / TAU) * TAU;
          this.viewModelRoot.rotation.z -= Math.round(this.viewModelRoot.rotation.z / TAU) * TAU;
          this.meleeAnim = null;
        }
      } else if (a.type === 'spin') {
        if (a.screenSpin) {
          // 屏幕转刀：直接设成 p*2π（原来用 += 会每帧累加，实测 0.75s 转出 22rad）
          this.viewModelRoot.rotation.z = p * Math.PI * 2;
          this.viewModelRoot.rotation.x = Math.sin(p * Math.PI) * 0.5;
          // 把握把抬到画面中右，否则绕右下角转整圈大半都在画面外
          const lift = Math.sin(p * Math.PI);
          meleeLift = lift * 0.10;
          meleeShiftX = -lift * 0.05;
        } else {
          this.viewModelRoot.rotation.z += p * Math.PI * 2;
          this.viewModelRoot.rotation.x += Math.sin(p * Math.PI) * 0.5;
        }
        if (p >= 1) {
          // 2π ≡ 0，归一化掉，否则下一帧阻尼会倒转一整圈
          if (a.screenSpin) {
            this.viewModelRoot.rotation.z -= Math.PI * 2;
            this.viewModelRoot.rotation.x = 0;
          }
          this.meleeAnim = null;
        }
      } else {
        const env = Math.sin(p * Math.PI);
        this.viewModelRoot.rotation.z += env * 0.9;
        this.viewModelRoot.rotation.x += env * 0.55;
        meleeLift = env * 0.05;
        if (p >= 1) this.meleeAnim = null;
      }
      if (this.currentModel) this.currentModel.rotation.y += 0;
    }
    if (inspectOff) {
      target.x += inspectOff[0]; target.y += inspectOff[1]; target.z += inspectOff[2];
    }

    // 真实 rseq 烘出的「武器相对相机」轨迹：q 直接套到 vmRoot，p 小幅搬握把
    if (this.meleeRseq) {
      const r = this.meleeRseq;
      r.t += dt;
      if (r.loop) {
        if (r.t >= r.dur) r.t %= r.dur;
      } else if (r.t >= r.dur) {
        this._stopMeleeRseq();
      }
      if (this.meleeRseq) {
        const frames = r.frames;
        const fp = Math.min(frames.length - 1, Math.max(0, r.t * 30));
        const i0 = Math.floor(fp);
        const i1 = Math.min(frames.length - 1, i0 + 1);
        const u = fp - i0;
        const a = frames[i0], b = frames[i1];
        const qa = new THREE.Quaternion(a[3], a[4], a[5], a[6]);
        const qb = new THREE.Quaternion(b[3], b[4], b[5], b[6]);
        this.viewModelRoot.quaternion.copy(qa.slerp(qb, u));
        const kp = 0.002;
        target.x += (a[0] + (b[0] - a[0]) * u) * kp;
        target.y += (a[1] + (b[1] - a[1]) * u) * kp;
        target.z += -(a[2] + (b[2] - a[2]) * u) * kp;
        // 真实轨迹的握把可能偏出画面，抬到中右
        const k = r.loop ? Math.min(1, r.t / 0.5) : Math.sin(Math.min(1, r.t / r.dur) * Math.PI);
        target.x -= 0.05 * k;
        target.y += 0.13 * k;
      }
    }

    // 招式绕「握把」转，而不是绕 viewModelRoot 原点。
    // vmRoot 原点在画面底部（NDC≈0.03,-0.86），握把在其右上；
    // 绕原点挥砍等于把整把刀当钟摆甩，实测刀尖从右下被甩到屏幕外（y −0.78→−1.5），
    // 看起来就是「只在身前上下晃」。这里把旋转支点钉在握把上：
    // 平移 (p − R·p)，R 就是本帧的屏幕空间旋转。开镜/枪械不受影响。
    // 握把位置必须按「本帧模型姿态」算：模型欧拉每帧从 POSE 重设，
    // 建模型时算一次会用到加载期的临时朝向（实测差 0.05 世界单位）。
    let piv = null;
    const skinPivot = unpacked && this.currentModel && this.currentModel.userData.skinPivot;
    if (skinPivot && this.def.kind === 'melee') {
      const pv = this._meleePivotLocal || (this._meleePivotLocal = new THREE.Vector3());
      pv.copy(skinPivot.base)
        .multiplyScalar(this.currentModel.scale.x)
        .applyQuaternion(this.currentModel.quaternion)
        .add(this.currentModel.position);
      piv = pv;
    }
    if (piv) {
      const q = this._meleePivotQ || (this._meleePivotQ = new THREE.Quaternion());
      const rp = this._meleePivotV || (this._meleePivotV = new THREE.Vector3());
      q.setFromEuler(this.viewModelRoot.rotation);
      rp.copy(piv).applyQuaternion(q);
      const s = this.viewModelRoot.scale.x;
      target.x += (piv.x - rp.x) * s;
      target.y += (piv.y - rp.y) * s;
      target.z += (piv.z - rp.z) * s;
    }

    // 开镜长焦去畸变：非狙击枪按 42° 基准等比推远枪模 Z 消除镜框广角厚边；
    // 3× 游侠镜额外将 vmCamera.fov 进一步收窄至 21°（约 2.07× 纯光学放大），令镜框占屏比例大而薄、贴近 Apex 原生 3× 观感
    const useTele = this.def.kind !== 'melee' && !this.def.scope;
    const teleBaseFov = useTele ? lerp(72, 42, adsEase) : lerp(72, 68, adsEase);
    const vmFov = (useTele && activeOptic === '3x')
      ? lerp(72, 21, adsEase)
      : (useTele && this.current === 'ar' && activeOptic === 'iron')
        ? lerp(72, 32, adsEase)
        : teleBaseFov;
    if (useTele && adsEase > 0.001) {
      const refFov = lerp(72, 68, adsEase);
      const kTele = Math.tan(refFov * 0.5 * DEG) / Math.tan(teleBaseFov * 0.5 * DEG);
      const dSight = Math.max(0.10, -(target.z + lerp(hipScale, adsScaleNow, adsEase) * 0.28));
      target.z -= (kTele - 1) * dSight;
    }

    if (draw || absPose) {
      this.viewModelRoot.position.copy(target);
      // 动作切换时位置也从上一帧滑过来（首帧就是 hip 时等于无效果）
      if (ab && abE > 0 && ab.pos) {
        this.viewModelRoot.position.lerpVectors(ab.pos, this.viewModelRoot.position, abE);
      }
    }
    else this.viewModelRoot.position.lerp(target, 1 - Math.exp(-22 * dt));
    if (meleeLift) this.viewModelRoot.position.y += meleeLift;
    if (meleeShiftX) this.viewModelRoot.position.x += meleeShiftX;
    if ((this._fireJitter || 0) > 0.005) {
      this._fireJitter = Math.max(0, this._fireJitter - dt * 7.5);
      const j = this._fireJitter;
      // 仅作用于视野相机旋转，不抖动枪身模型
      this.camera.rotation.x += (Math.random() - 0.5) * 0.011 * j;
      this.camera.rotation.y += (Math.random() - 0.5) * 0.011 * j;
      this.camera.rotation.z += (Math.random() - 0.5) * 0.016 * j;
    }

    // FOV：基础(含速度) → ADS（定制瞄具按相对倍率缩放，保证 70°–115° 任意 FOV 下 1×/2×/3×/机瞄缩放清晰区分）
    const zoom2 = this.def.adsFov2 != null && this.scopeZoom === 1;
    const adsFov = zoom2
      ? (this.def.adsFov2 ?? 10)
      : (this.def.adsZoom ? clamp(this.player.fov / this.def.adsZoom, 14, this.player.fov) : this.def.adsFov);
    const fov = lerp(this.player.fov, adsFov, adsEase);
    this.camera.fov = fov;
    this.camera.updateProjectionMatrix();
    if (this.vmCamera) {
      this.vmCamera.fov = vmFov;
      this.vmCamera.near = 0.01;
      this.vmCamera.aspect = this.camera.aspect;
      this.vmCamera.updateProjectionMatrix();
    }
    const sensScale = zoom2 ? (this.def.adsSensScale2 ?? this.def.adsSensScale) : this.def.adsSensScale;
    this.player.sensScale = lerp(1, this.player.adsSens * (sensScale ?? 1), adsEase);
  }

  /** 传家宝材质：Apex 解包贴图 col/nml/ilm；匕首 / 球棒各一套 */
  _knifeMaterial(id = 'knife') {
    const cache = id === 'knife2' ? '_knife2Mat' : '_knifeMat';
    if (this[cache]) return this[cache];
    const prefix = id === 'knife2' ? 'knife2/knife2_' : 'knife/knife_';
    const loader = new THREE.TextureLoader();
    const load = (file, srgb, flipY = false) => {
      const t = loader.load('./assets/tex/' + prefix + file);
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      t.flipY = flipY;
      t.anisotropy = 8;
      return t;
    };
    const col = load('col.png', true);
    const nml = load('nml.png', false);
    const isDagger = id === 'knife';
    this[cache] = new THREE.MeshStandardMaterial({
      map: col,
      normalMap: nml,
      normalScale: new THREE.Vector2(1, -1),
      // 匕首 col 贴图原值极暗 (RGB ~46,41,39)，在 vmScene 主光从 54 降为平衡三点光(10.5)后会发黑；
      // 用高反照率增益 + 极轻微贴图自发光补暗部，保留法线与高光层次且不偏青白。
      emissive: isDagger ? new THREE.Color(0xffffff) : new THREE.Color(0x000000),
      emissiveMap: isDagger ? col : null,
      emissiveIntensity: isDagger ? 0.22 : 0,
      color: isDagger ? new THREE.Color(2.6, 2.6, 2.6) : new THREE.Color(0xffffff),
      roughness: isDagger ? 0.42 : 0.50,
      metalness: isDagger ? 0.10 : 0.14,
      side: THREE.FrontSide,
      envMapIntensity: 0.12,
    });
    if (id === 'knife2') this._applyBatColor(this[cache]);
    return this[cache];
  }

  /** 瞄具材质：深灰金属，独立于武器皮肤（两把解包枪共用） */
  _opticMaterial() {
    if (this._opticMat) return this._opticMat;
    this._opticMat = new THREE.MeshStandardMaterial({
      map: makeOpticTexture(),
      color: 0xffffff,
      roughness: 0.47,
      metalness: 0.35,
      side: THREE.FrontSide,
      envMapIntensity: 0.36,
    });
    return this._opticMat;
  }

  /** PEACEKEEPER：把枪身/顶轨按瞄具前方切成前后两段，换弹时前半段绕 rx 负方向转 90° */
  _splitShotgunBody(root) {
    if (!root) return;
    let body = null;
    let bodyFront = null;
    let rearSight = null;
    let hcog = null;
    const pkExtras = {};
    root.traverse((o) => {
      if (!o.isMesh || o.isSkinnedMesh) return;
      const nm = `${o.name || ''} ${(o.material && o.material.name) || ''}`;
      if (!bodyFront && /shotgun_body_front/i.test(nm)) bodyFront = o;
      else if (/^pk_(lever|front_head|front_jaw|ribs_l|ribs_r)$/i.test(o.name || '')) pkExtras[o.name.toLowerCase()] = o;
      else if (!body && /body_0/i.test(nm) && !/sight|clip/i.test(nm)) body = o;
      if (!rearSight && /sight_rear/i.test(nm)) rearSight = o;
      if (!hcog && /sight_hcog_og_1/i.test(nm)) hcog = o;
    });
    const sources = bodyFront ? [rearSight].filter(Boolean) : [body, rearSight].filter(Boolean);
    if (!bodyFront && !sources.length) return;

    // 分割点：瞄具后方（环的后侧）；环后枪身不动，环前枪管/导轨/瞄具整体转
    let hcogMinY = Infinity;
    let hcogMaxY = -Infinity;
    if (hcog && hcog.geometry) {
      hcog.geometry.computeBoundingBox();
      if (hcog.geometry.boundingBox) {
        hcogMinY = hcog.geometry.boundingBox.min.y;
        hcogMaxY = hcog.geometry.boundingBox.max.y;
      }
    }
    if (body && body.geometry) body.geometry.computeBoundingBox();
    const bb = body && body.geometry && body.geometry.boundingBox;
    const splitY = Number.isFinite(hcogMinY)
      ? hcogMinY - 0.5
      : (bb ? (bb.min.y + bb.max.y) * 0.5 : 0);
    // 顶轨在瞄具前方的一段跟着转；瞄具后方的提把段丢弃
    const sightSplitY = Number.isFinite(hcogMaxY) ? hcogMaxY + 0.5 : splitY;

    const parent = (body && body.parent) || root;
    const pivot = new THREE.Group();
    pivot.name = 'shotgun_front_pivot';
    // 以枪身侧面那个圆形铰链为中心：x 不影响绕 X 轴旋转，取枪身高度中点
    const pivotZ = bb ? (bb.min.z + bb.max.z) * 0.5 : 0;
    pivot.position.set(0, splitY, pivotZ);
    let frontTris = 0;
    let rearTris = 0;
    // GLB 已按原版 def_c_parts 骨骼零毛刺拆分前半段时，直接整体挂到枢轴，不再按平面生切三角面
    if (bodyFront) {
      bodyFront.position.set(0, -splitY, -pivotZ);
      bodyFront.layers.set(1);
      bodyFront.frustumCulled = false;
      pivot.add(bodyFront);
      frontTris += (bodyFront.geometry && bodyFront.geometry.index ? bodyFront.geometry.index.count : 0) / 3;
    }
    // 挂接神话和平动作部件（以各部件实际包围盒铰链点建 Group 枢轴，不动共享顶点缓冲）
    const wrapHinge = (mesh, targetParent, offY, offZ, hx, hy, hz) => {
      const g = new THREE.Group();
      g.name = `${mesh.name}_hinge`;
      g.position.set(hx, hy + offY, hz + offZ);
      mesh.position.set(-hx, -hy, -hz);
      mesh.layers.set(1);
      mesh.frustumCulled = false;
      g.add(mesh);
      targetParent.add(g);
      return g;
    };
    // 按实际索引计算各拆分部件自己的包围盒（共享 POSITION BufferAttribute 时 computeBoundingBox 会扫全枪顶点）
    const indexedBox = (geo) => {
      const box = new THREE.Box3();
      const pos = geo && geo.attributes && geo.attributes.position;
      if (!pos) return box;
      const idx = geo.index ? geo.index.array : null;
      const v = new THREE.Vector3();
      const n = idx ? idx.length : pos.count;
      for (let i = 0; i < n; i++) {
        v.fromBufferAttribute(pos, idx ? idx[i] : i);
        box.expandByPoint(v);
      }
      return box;
    };
    const pkMythic = {};
    if (pkExtras.pk_front_head) {
      const b = indexedBox(pkExtras.pk_front_head.geometry);
      pkMythic.head = wrapHinge(pkExtras.pk_front_head, pivot, -splitY, -pivotZ, 0, b.min.y + 0.5, (b.min.z + b.max.z) * 0.5);
    }
    if (pkExtras.pk_front_jaw) {
      const b = indexedBox(pkExtras.pk_front_jaw.geometry);
      pkMythic.jaw = wrapHinge(pkExtras.pk_front_jaw, pivot, -splitY, -pivotZ, 0, b.min.y + 0.4, b.min.z + 0.8);
    }
    if (pkExtras.pk_ribs_l) {
      const b = indexedBox(pkExtras.pk_ribs_l.geometry);
      pkMythic.ribsL = wrapHinge(pkExtras.pk_ribs_l, pivot, -splitY, -pivotZ, b.min.x, (b.min.y + b.max.y) * 0.5, (b.min.z + b.max.z) * 0.5);
      pkMythic.ribsLBaseX = pkMythic.ribsL.position.x;
    }
    if (pkExtras.pk_ribs_r) {
      const b = indexedBox(pkExtras.pk_ribs_r.geometry);
      pkMythic.ribsR = wrapHinge(pkExtras.pk_ribs_r, pivot, -splitY, -pivotZ, b.max.x, (b.min.y + b.max.y) * 0.5, (b.min.z + b.max.z) * 0.5);
      pkMythic.ribsRBaseX = pkMythic.ribsR.position.x;
    }
    if (pkExtras.pk_lever) {
      const b = indexedBox(pkExtras.pk_lever.geometry);
      pkMythic.lever = wrapHinge(pkExtras.pk_lever, parent, 0, 0, 0, b.max.y - 0.5, b.min.z + 0.5);
    }
    if (Object.keys(pkMythic).length) root.userData.pkMythic = pkMythic;

    for (const src of sources) {
      const geo = src.geometry;
      const pos = geo && geo.attributes && geo.attributes.position;
      if (!pos) continue;
      const idx = geo.index ? geo.index.array : null;
      const count = idx ? idx.length : pos.count;
      const cutY = src === rearSight ? sightSplitY : splitY;
      const frontIdx = [];
      const rearIdx = [];
      for (let i = 0; i < count; i += 3) {
        const a = idx ? idx[i] : i;
        const b = idx ? idx[i + 1] : i + 1;
        const c = idx ? idx[i + 2] : i + 2;
        if (src === rearSight) {
          // 顶轨要求三顶点均在瞄具前方才保留，消除跨越切面的锯齿毛刺
          if (Math.min(pos.getY(a), pos.getY(b), pos.getY(c)) > cutY) frontIdx.push(a, b, c);
        } else {
          const cy = (pos.getY(a) + pos.getY(b) + pos.getY(c)) / 3;
          (cy > cutY ? frontIdx : rearIdx).push(a, b, c);
        }
      }
      if (!frontIdx.length && !rearIdx.length) continue;
      const make = (indices) => {
        const g = new THREE.BufferGeometry();
        for (const [name, attr] of Object.entries(geo.attributes)) g.setAttribute(name, attr);
        g.setIndex(indices);
        g.computeBoundingBox();
        g.computeBoundingSphere();
        return g;
      };
      const mat = Array.isArray(src.material) ? src.material[0] : src.material;
      if (frontIdx.length) {
        const front = new THREE.Mesh(make(frontIdx), mat);
        front.name = `${src.name}_front`;
        front.position.set(0, -splitY, -pivotZ);
        front.layers.set(1);
        front.frustumCulled = false;
        pivot.add(front);
        frontTris += frontIdx.length / 3;
      }
      if (rearIdx.length && src !== rearSight) {
        // 枪身环后部分原地不动
        const rear = new THREE.Mesh(make(rearIdx), mat);
        rear.name = `${src.name}_rear`;
        rear.layers.set(1);
        rear.frustumCulled = false;
        parent.add(rear);
        rearTris += rearIdx.length / 3;
      }
      // rearSight 的环后段就是提把，直接丢弃
      parent.remove(src);
    }

    if (!pivot.children.length) return;
    // HCOG 在分割线前方：挂到前半段，换弹时跟枪管一起转下去
    if (hcog) {
      hcog.position.set(0, -splitY, -pivotZ);
      hcog.layers.set(1);
      hcog.frustumCulled = false;
      pivot.add(hcog);
      root.userData.shotgunSight = hcog;
    }
    parent.add(pivot);
    root.userData.shotgunFront = pivot;
    root.userData.shotgunSplitY = splitY;
    console.log('[shotgun] split body', splitY.toFixed(2), 'front', frontTris, 'rear', rearTris);
  }

  /** 解包枪模接管（自动归一化到 demo 尺度，保证手感/取景一致） */
  applyUnpackedModel(id, gltf) {
    if (!gltf || !gltf.scene) return false;
    const model = gltf.scene;
    model.traverse((o) => {
      o.layers.set(1);
      if (o.isMesh) {
        o.castShadow = false;
        o.receiveShadow = false;
        if (id === 'knife' || id === 'knife2') {
          // 传家宝：用 raw/apex 解包出来的真实贴图（col/nml/ilm）
          o.material = this._knifeMaterial(id);
        } else {
          // 统一重建为受光材质：解包模型的 unlit/高亮度贴图在暗场里会直接过曝
          // 修复 cast2glb --rotx -90 旧导出的 GLB 仅转顶点未转法线的问题（含瞄具与弹匣，保留原光滑组）
          if (!o.isSkinnedMesh && o.geometry) this._fixRotxNormals(o.geometry);
          const src = o.material;
          const nm = `${(src && src.name) || ''} ${o.name || ''}`;
          const orangeLens = id === 'sniper' && /rifle_scope_lens_orange|lens_orange/i.test(nm);
          // 激光枪的长瞄具镜片：给一块玻璃质感的镜片，而不是黑片
          const scopeLens = id === 'laser' && /lens|lense/i.test(nm);
          // 瞄具：皮肤图集不属于瞄具，换成独立的中性深灰金属，避免皮肤花纹糊上去
          if (scopeLens) {
            o.material = new THREE.MeshStandardMaterial({
              color: 0x0a2230,
              emissive: new THREE.Color(0x35d8ff),
              emissiveIntensity: 0.55,
              roughness: 0.06,
              metalness: 0.25,
              transparent: true,
              opacity: 0.62,
              side: THREE.DoubleSide,
              depthWrite: false,
            });
            if (src && src.dispose) src.dispose();
          } else if (orangeLens) {
            o.material = new THREE.MeshStandardMaterial({
              color: 0x2a0d00,
              emissive: new THREE.Color(0xff7a1a),
              emissiveIntensity: 2.4,
              roughness: 0.28,
              metalness: 0.15,
              transparent: true,
              opacity: 0.92,
            });
            if (src && src.dispose) src.dispose();
          } else if ((/sight_(?:hcog|acgs)|hcog|acgs|holo|acog|reflex|optic/i.test(nm) || (/sight_(?:front|rear)/i.test(nm) && !(src && src.map))) && id !== 'sniper') {
            o.material = this._opticMaterial();
            if (src && src.dispose) src.dispose();
          } else {
            const mat = new THREE.MeshStandardMaterial({
              map: src && src.map ? src.map : null,
              normalMap: src && src.normalMap ? src.normalMap : null,
              normalScale: new THREE.Vector2(0.8, 0.8),
              // vmScene 无环境贴图(environment=null)，高 metalness 会把金属反射算成纯黑；降到 0.18 并保留贴图原色
              color: 0xffffff,
              roughness: 0.45,
              metalness: 0.18,
              side: THREE.FrontSide,
              envMapIntensity: 0.26,
            });
            // R-99 Cutting Edge 击杀反应流光着色器（冰白芯 → 冰蓝 → 紫蓝微光，按击杀档位 0/1/2/3 平滑增强）
            if (id === 'ar' && this.tierTextures && this.tierTextures[1] && this._r99Uniforms) {
              mat.emissiveMap = this.tierTextures[1];
              mat.emissive = new THREE.Color(0x000000);
              mat.emissiveIntensity = 0;
              const u = this._r99Uniforms;
              mat.customProgramCacheKey = () => 'r99-reactive-v6';
              mat.onBeforeCompile = (shader) => {
                shader.uniforms.uReactiveMask0 = u.uReactiveMask0;
                shader.uniforms.uReactiveNoise = u.uReactiveNoise;
                shader.uniforms.uReactiveLevel = u.uReactiveLevel;
                shader.uniforms.uReactiveFlash = u.uReactiveFlash;
                shader.uniforms.uReactiveTime = u.uReactiveTime;
                shader.uniforms.uEdgeCol = u.uEdgeCol;
                shader.uniforms.uMidCol = u.uMidCol;
                shader.uniforms.uCoreCol = u.uCoreCol;
                shader.uniforms.uRainbow = u.uRainbow;
                shader.uniforms.uVeinMask = u.uVeinMask;
                shader.vertexShader = shader.vertexShader
                  .replace('#include <common>', '#include <common>\nvarying float vR99Y;')
                  .replace('#include <begin_vertex>', '#include <begin_vertex>\nvR99Y = position.y;');
                shader.fragmentShader = shader.fragmentShader
                  .replace(
                    '#include <emissivemap_pars_fragment>',
                    `#include <emissivemap_pars_fragment>
                    varying float vR99Y;
                    uniform sampler2D uReactiveMask0;
                    uniform sampler2D uReactiveNoise;
                    uniform sampler2D uVeinMask;
                    uniform float uReactiveLevel;
                    uniform float uReactiveFlash;
                    uniform float uReactiveTime;
                    uniform vec3 uEdgeCol;
                    uniform vec3 uMidCol;
                    uniform vec3 uCoreCol;
                    uniform float uRainbow;`,
                  )
                  .replace(
                    '#include <emissivemap_fragment>',
                    `#include <emissivemap_fragment>
                    #ifdef USE_EMISSIVEMAP
                    if (uReactiveLevel > 0.005 || uReactiveFlash > 0.005 || uRainbow > 0.5) {
                      float m0 = texture2D(uReactiveMask0, vEmissiveMapUv).r;
                      float m1 = texture2D(emissiveMap, vEmissiveMapUv).r;
                      float mask = mix(m0, m1, smoothstep(0.25, 0.72, uReactiveLevel));
                      float n1 = texture2D(uReactiveNoise, vEmissiveMapUv * 3.4 + vec2(uReactiveTime * 0.28, -uReactiveTime * 0.52)).r;
                      float n2 = texture2D(uReactiveNoise, vEmissiveMapUv * 6.8 + vec2(-uReactiveTime * 0.36, uReactiveTime * 0.32)).r;
                      float shimmer = 0.62 + 0.56 * (n1 * 0.65 + n2 * 0.35);
                      float pulse = 0.90 + 0.10 * sin(uReactiveTime * 3.2);
                      if (uRainbow > 0.5) {
                        // 神秘线圈：沿枪身雕纹从枪头(+Y)流向枪尾(-Y)的常驻七彩发光（避开 pow(<=0) 的 GLSL NaN 黑点）
                        float vein = smoothstep(0.18, 0.72, texture2D(uVeinMask, vEmissiveMapUv).r);
                        float w = clamp(0.5 + 0.5 * sin(vR99Y * 0.55 + uReactiveTime * 3.4 + n1 * 1.4), 0.0, 1.0);
                        float flowWave = 0.36 + 0.92 * (w * w);
                        float ph = vR99Y * 0.14 + uReactiveTime * 0.32 + n1 * 0.35;
                        vec3 rb = 0.54 + 0.46 * cos(6.28318 * (ph + vec3(0.0, 0.33, 0.67)));
                        float veinE = vein * flowWave * (0.95 + uReactiveLevel * 1.15 + uReactiveFlash * 0.85);
                        float seamE = mask * shimmer * pulse * (0.35 + uReactiveLevel * 1.8 + uReactiveFlash * 1.2);
                        totalEmissiveRadiance += mix(rb, vec3(1.0), 0.22) * (veinE + seamE);
                      } else if (uReactiveLevel > 0.005 || uReactiveFlash > 0.005) {
                        float e = mask * shimmer * pulse * (uReactiveLevel * 2.1 + uReactiveFlash * 1.4);
                        vec3 glowCol = mix(uEdgeCol, uMidCol, smoothstep(0.15, 0.65, mask * shimmer));
                        glowCol = mix(glowCol, uCoreCol, smoothstep(0.55, 1.10, mask * shimmer * (0.55 + uReactiveLevel * 0.55)));
                        totalEmissiveRadiance += glowCol * e;
                      }
                    }
                    #endif`,
                  );
              };
            }
            // 哈沃克（RA Gold 熔岩纹）与复仇女神（紫色充能纹）：保留 GLB 内嵌 2K illum 自发光贴图，由蓄力/开火动态驱动亮度
            if (id === 'havoc' && src && src.emissiveMap) {
              mat.emissiveMap = src.emissiveMap;
              mat.emissive = new THREE.Color(0xd94e16);
              mat.emissiveIntensity = 0.32;
            } else if (id === 'smg' && src && src.emissiveMap) {
              mat.emissiveMap = src.emissiveMap;
              mat.emissive = new THREE.Color(0xb847ff);
              mat.emissiveIntensity = 0.38;
            }
            // 将 Apex Specular-Gloss 金属本色(spc)烘入基础贴图，避免全武器金属件在无 IBL 场景下偏暗
            const spcBakedUrl = {
              ar: './assets/tex/r99/r99_orig_col.webp',
              prowler: './assets/tex/prowler/prowler_orig_col.webp',
              havoc: './assets/tex/weapons/havoc_col.webp',
              shotgun: './assets/tex/weapons/peacekeeper_col.webp',
              sniper: './assets/tex/weapons/kraber_col.webp',
              laser: './assets/tex/weapons/chargerifle_col.webp',
            }[id];
            if (mat.map && spcBakedUrl && !/optic|scope|lens|hcog|acgs|holo|suppressor|laser_sight/i.test((src && src.name) || nm)) {
              if (!this._spcBakedTex) this._spcBakedTex = {};
              if (!this._spcBakedTex[id]) {
                const bt = new THREE.TextureLoader().load(spcBakedUrl);
                bt.colorSpace = THREE.SRGBColorSpace;
                bt.flipY = false;
                bt.wrapS = THREE.RepeatWrapping;
                bt.wrapT = THREE.RepeatWrapping;
                bt.anisotropy = 8;
                this._spcBakedTex[id] = bt;
              }
              mat.map = this._spcBakedTex[id];
            }
            if (mat.map) mat.map.colorSpace = THREE.SRGBColorSpace;
            if (id === 'prowler' && mat.map) mat.userData.prowlerSkinOrigMap = mat.map;
            if (id === 'ar' && mat.map) mat.userData.r99SkinOrigMap = mat.map;
            if (id === 'shotgun' && mat.map) mat.userData.pkSkinOrigMap = mat.map;
            if (mat.emissiveMap) mat.emissiveMap.colorSpace = THREE.SRGBColorSpace;
            o.material = mat;
            if (src && src.dispose && src !== mat) src.dispose();
          }
        }
      }
    });

    // 尺度归一：最长边 → 0.78 m（与程序化枪模一致）
    // —— 蒙皮模型需要一层外层 pivot ——
    // 蒙皮网格的顶点被骨骼矩阵驱动，平移 geometry 会破坏绑定；而直接改 model.position
    // 又会让旋转中心离开刀身（转刀/挥砍变成绕远处一点公转 → “刀乱飞”）。
    // 所以：内层 model 只负责把视觉中心摆到原点，外层 root 负责缩放/旋转/位移。
    let skinned = false;
    model.traverse((o) => { if (o.isSkinnedMesh) skinned = true; });
    let root = model;
    if (skinned) {
      root = new THREE.Group();
      root.name = 'weapon_root_' + id;
      root.add(model);
    }

    // 关键：归一化前必须把 scale 重置为 1，否则第二次调用会在已缩放的基础上再归一化，
    // 结果收敛到 1.0 → 枪一会儿巨大一会儿极小的"跳变"
    // 归一化与居中只计算原厂默认网格包围盒（忽略后置挂载的切换用瞄具/机瞄，保证 POSE 与屏幕坐标 100% 不偏移）
    const isAltSight = (o) => {
      if (!o || !o.isMesh) return false;
      const nm = `${(o.material && o.material.name) || ''} ${o.name || ''}`;
      if (/sight_front|sight_rear|r99_iron|nemesis_iron/i.test(nm)) {
        return id === 'ar' || id === 'prowler' || id === 'smg' || id === 'havoc';
      }
      if ((id === 'ar' || id === 'prowler') && /hcog_r2|sight_hcog_1_LOD|acgs_R5|sight_acgs/i.test(nm)) return true;
      if ((id === 'smg' || id === 'havoc') && /hcog_r1|sight_hcog_og_1|acgs_R5|sight_acgs/i.test(nm)) return true;
      return false;
    };
    root.scale.setScalar(1);
    root.updateMatrixWorld(true);
    const boxN = new THREE.Box3();
    root.traverse((o) => { if (o.isMesh && !isAltSight(o)) boxN.expandByObject(o); });
    if (boxN.isEmpty()) boxN.setFromObject(root);
    const size = boxN.getSize(new THREE.Vector3());
    // 按"枪管长度"归一化，同时限制截面尺寸，避免解包模型在近景里占满屏
    // 按截面优先归一化：解包模型的截面比程序化枪粗，按长度归一化会显得很细
    // size.y 是枪长（19.37），转到 -Z 后成为纵深；x 是宽、z 是枪高
    // 尺寸异常（NaN / 空包围盒）直接放弃归一化，否则 NaN 污染矩阵 → 白屏
    let s;
    if (!Number.isFinite(size.x) || !Number.isFinite(size.y) || !Number.isFinite(size.z)
        || size.length() < 0.01) {
      console.warn('[unpack] 模型尺寸异常，跳过归一化', id, size.toArray());
      s = 0.02;
    } else {
      // 不同解包模型的「长轴」不一定是 Y（_v 版传家宝长轴是 Z）→ 按最长轴归一化
      const dims = [size.x, size.y, size.z].sort((a, b) => a - b);
      let s0 = 0.55 / Math.max(dims[2], 0.001);
      s0 = Math.min(s0, 0.10 / Math.max(dims[0], 0.001));
      s0 = Math.min(s0, 0.22 / Math.max(dims[1], 0.001));
      s = s0;
    }
    root.scale.setScalar(s);
    // 居中
    root.updateMatrixWorld(true);
    const box2 = new THREE.Box3();
    root.traverse((o) => { if (o.isMesh && !isAltSight(o)) box2.expandByObject(o); });
    if (box2.isEmpty()) box2.setFromObject(root);
    const centerWorld = box2.getCenter(new THREE.Vector3());          // 含 scale 的父空间坐标
    const centerLocal = centerWorld.clone().divideScalar(root.scale.x || 1);  // 模型自身尺度下的中心
    // 共享同一 POSITION BufferAttribute 的拆分网格（如哈沃克枪管、和平神话部件）只平移一次，避免重复偏移飞出视野
    const translatedPos = new Set();
    model.traverse((o) => {
      if (o.isMesh && o.geometry) {
        // 刀刃边缘消失：蒙皮/大模型的包围球不可信，关掉视锥剔除
        o.frustumCulled = false;
        // SkinnedMesh 的顶点被骨骼矩阵驱动，平移 geometry 会破坏绑定 → 只居中非蒙皮网格
        if (!o.isSkinnedMesh) {
          const posAttr = o.geometry.attributes && o.geometry.attributes.position;
          if (!posAttr || !translatedPos.has(posAttr)) {
            if (posAttr) translatedPos.add(posAttr);
            o.geometry.translate(-centerLocal.x, -centerLocal.y, -centerLocal.z);
          }
          o.geometry.computeBoundingBox();
        }
      }
    });
    // 蒙皮模型：用内层 model 的 position 居中（根节点保持在原点，旋转才绕刀身）
    if (skinned) {
      model.position.set(-centerLocal.x, -centerLocal.y, -centerLocal.z);
      model.updateMatrixWorld(true);
    }
    root.position.set(0, 0, 0);
    root.position.z += 0.28;   // 拉近相机
    root.position.x += 0.20;   // 摆到右下
    root.position.y += 0.16;
    root.userData.basePos = root.position.clone();
    root.userData.baseZ = 0;
    // 朝向修正：Apex 的 viewmodel 顶点是绑定姿势下的坐标，长轴常落在 +X
    // 优先按 manifest 的 modelRotation，其次按包围盒自动摆正
    // Apex viewmodel 的绑定姿势里长轴落在 +X，绕 Y 转 -90° 才枪口朝前；
    // manifest 可用 modelRotation 覆盖（gltf.userData.modelRotation）
    // 先把顶点绕 X 转 -90°（模型长轴是 Y，转完才朝前），烘进 geometry
    const rot = (gltf.userData && gltf.userData.modelRotation) || [0.16, Math.PI + 0.12, 0.34];
    root.rotation.set(rot[0] || 0, rot[1] || 0, rot[2] || 0);
    root.userData.baseRot = [rot[0] || 0, rot[1] || 0, rot[2] || 0];


    // 枪口：优先读 glTF 里名为 muzzle 的节点，否则取模型最前端
    // 先清掉这一槽位的程序化旧模型（异步加载时序不同，避免两把枪同时挂在相机上）
    const prev = this.models[id];
    if (prev && !prev.userData.isUnpacked && prev.parent) {
      this.viewModelRoot.remove(prev);
      prev.traverse((o) => { if (o.isMesh) { o.geometry?.dispose?.(); } });
    }
    const old = this.models[id];
    this.viewModelRoot.add(root);
    this.viewModelRoot.updateMatrixWorld(true);
    const wb = new THREE.Box3().setFromObject(root);
    console.log('[unpack]', id, 'skinned', skinned, 'scale', root.scale.x.toFixed(4), 'pos', root.position.toArray().map((n)=>n.toFixed(2)).join(','),
      'bboxW', wb.getSize(new THREE.Vector3()).toArray().map((n)=>n.toFixed(2)).join(','),
      'vmScale', this.viewModelRoot.scale.x.toFixed(2), 'vmPos', this.viewModelRoot.position.toArray().map((n)=>n.toFixed(2)).join(','));
    this.viewModelRoot.updateMatrixWorld(true);
    let muzzle = null;
    root.traverse((o) => {
      if (!muzzle && /muzzle|tip|barrel_end/i.test(o.name)) muzzle = o;
    });
    const muzzleLocal = new THREE.Vector3();
    if (muzzle) {
      muzzle.getWorldPosition(muzzleLocal);
      this.viewModelRoot.worldToLocal(muzzleLocal);
    } else {
      const b3 = new THREE.Box3().setFromObject(root);
      const c = b3.getCenter(new THREE.Vector3());
      const probe = new THREE.Vector3(c.x, b3.min.y, b3.min.z);
      this.viewModelRoot.worldToLocal(probe);
      muzzleLocal.copy(probe);
    }

    root.visible = id === this.current;
    root.userData.muzzleLocal = muzzleLocal;
    root.userData.isUnpacked = true;
    root.userData.isWeapon = true;

    // 弹匣：单独抽出来做换弹动画
    this.clipMeshes = this.clipMeshes || {};
    let clipMesh = null;
    root.traverse((o) => {
      if (clipMesh || !o.isMesh) return;
      const mat = Array.isArray(o.material) ? o.material[0] : o.material;
      const nm = `${(mat && mat.name) || ''} ${o.name || ''}`;
      if (/clip_/i.test(nm) || (id === 'sniper' && /magazine_/i.test(nm))) clipMesh = o;
    });
    this.clipMeshes[id] = clipMesh ? { mesh: clipMesh, base: clipMesh.position.clone(), scale: root.scale.y || 1 } : null;

    // 骨骼动画（传家宝这类带蒙皮的模型）
    // 以前这里写了 clip.tracks.length —— clip/tracks 都不在作用域里，
    // 一进这个分支就 ReferenceError，异常冲出 applyUnpackedModel，
    // models[id] 永远不会被赋值 → isUnpacked 永远 false（轮询 36 秒也等不到）。
    if (skinned) {
      try {
        this.mixers = this.mixers || {};
        // 只保留手腕/前臂/道具手的旋转轨道：整条角色 rseq 会把武器拉到世界里的手上
        const want = /(wrist|forearm|propHand)/i;
        const mixer = new THREE.AnimationMixer(root);
        const clips = (gltf.animations || []).map((c, i) => {
          const tracks = c.tracks.filter((t) => want.test(t.name) && /quaternion/i.test(t.name));
          return new THREE.AnimationClip(`k${i}`, c.duration, tracks);
        });
        this.mixers[id] = { mixer, clips, characterSpace: true };
        if (gltf.animations && gltf.animations.length) {
          console.log('[skin]', id, '总轨道', gltf.animations[0].tracks.length,
            '→ 手腕轨道', clips[0] ? clips[0].tracks.length : 0);
        }

        // 刀根骨骼：补偿基准。传家宝的网格绑在 weapon_bone/头部骨上，
        // 记下它在模型局部空间里的静止位置，之后每帧拉回来（见 _compensateSkinPivot）
        const pivotBone = root.getObjectByName('weapon_bone')
          || root.getObjectByName('def_c_blade_slide')
          || (() => { let b = null; root.traverse((o) => { if (!b && o.isBone && /propHand/i.test(o.name)) b = o; }); return b; })();
        if (pivotBone) {
          root.updateMatrixWorld(true);
          const p0 = root.worldToLocal(pivotBone.getWorldPosition(new THREE.Vector3()));
          root.userData.skinPivot = { bone: pivotBone, base: p0.clone() };
          console.log('[skin] 刀根骨骼', pivotBone.name, '局部基准', p0.toArray().map((n) => n.toFixed(3)).join(','));
        }
      } catch (err) {
        console.error('[skin-err]', id, err && (err.stack || err.message));
      }
    }


    // 镜片/镜框单独放大：开镜时视觉上的"镜"更大
    model.traverse((o) => {
      if (!o.isMesh) return;
      const mat = Array.isArray(o.material) ? o.material[0] : o.material;
      const nm = `${(mat && mat.name) || ''} ${o.name || ''}`;
      // 不再缩放镜片：per-node 输出后 scale 绕 mesh 原点生效，会把镜子推到模型外
      o.userData.lensScaled = false;
    });

    // 移除线框/描边对象
    const junk = [];
    model.traverse((o) => { if (o.isLine || o.isLineSegments) junk.push(o); });
    junk.forEach((o) => { o.parent && o.parent.remove(o); o.geometry?.dispose?.(); });

    // 所有 mesh 的局部变换归一（cast 顶点已含世界坐标，node 变换必须为 identity）
    // 蒙皮网格的节点变换参与 bindMatrix，动它会把绑定打散 → 跳过
    root.traverse((o) => {
      if (o !== model && o !== root && o.isMesh && !o.isSkinnedMesh) {
        o.position.set(0, 0, 0);
        o.rotation.set(0, 0, 0);
        o.scale.set(1, 1, 1);
      }
    });

    if (id === 'ar') {
      this._attachR99ReactiveFx(root);
      this._attachR99AmmoTriangle(root);
    }
    if (id === 'shotgun') {
      try {
        this._splitShotgunBody(root);
      } catch (err) {
        console.error('[shotgun-split]', err && (err.stack || err.message));
      }
    }
    // 1× HCOG（R-99/猎兽/和平）与 2× HCOG Bruiser（复仇女神/哈沃克）瞄具底部居中收缩蓝色余弹条
    if (id === 'ar' || id === 'prowler' || id === 'shotgun' || id === 'smg' || id === 'havoc') {
      this._attachOpticAmmoBar(root, id);
    }
    // 哈沃克：圆柱能量弹匣设同轴旋转枢轴（并同步更新 clipMeshes.havoc.base），收集熔岩自发光材质，挂接周身金色闪电特效
    if (id === 'havoc') {
      const lavaMats = [];
      model.traverse((o) => {
        if (!o.isMesh || !o.geometry) return;
        if (o.material && o.material.emissiveMap && !lavaMats.includes(o.material)) {
          lavaMats.push(o.material);
        }
        if (/havoc_barrel_top/i.test(o.name || '')) root.userData.havocBarrelTop = o;
        if (/havoc_barrel_bot/i.test(o.name || '')) root.userData.havocBarrelBot = o;
        if (/clip_/i.test(o.name || '')) {
          o.geometry.computeBoundingBox();
          const sc = o.geometry.boundingBox.getCenter(new THREE.Vector3());
          o.geometry.translate(-sc.x, -sc.y, -sc.z);
          o.geometry.computeBoundingBox();
          o.position.copy(sc);
          root.userData.havocClip = o;
          if (this.clipMeshes && this.clipMeshes.havoc && this.clipMeshes.havoc.mesh === o) {
            this.clipMeshes.havoc.base.copy(sc);
          }
        }
      });
      root.userData.havocLavaMats = lavaMats;
      this._attachLightningFx(root, 'havoc');
    }
    // 复仇女神：收集带 2K 紫光自发光贴图的材质，随开火充能动态提亮，挂接周身紫色闪电特效
    if (id === 'smg') {
      const nemMats = [];
      model.traverse((o) => {
        if (o.isMesh && o.material && o.material.emissiveMap && !nemMats.includes(o.material)) {
          nemMats.push(o.material);
        }
      });
      root.userData.nemesisGlowMats = nemMats;
      this._attachLightningFx(root, 'smg');
    }
    // 猎兽液冷管（def_c_reactive_spinner_coils）：必须在上面的 identity 归零之后设枢轴，
    // 否则 o.position 会被清成 (0,0,0) 导致液冷管掉到枪身中心弹簧处
    if (id === 'prowler') {
      model.traverse((o) => {
        if (o.isMesh && o.geometry && /prowler_spinner_coils/i.test(o.name || '')) {
          o.geometry.computeBoundingBox();
          const sc = o.geometry.boundingBox.getCenter(new THREE.Vector3());
          o.geometry.translate(-sc.x, -sc.y, -sc.z);
          o.geometry.computeBoundingBox();
          o.position.copy(sc);
          root.userData.prowlerSpinner = o;
        }
      });
      this._attachProwlerAmmoScreen(root);
    }

    // 瞄具锚点（模型空间）：取瞄具节点 geometry 包围盒中心，用 mesh 的局部矩阵换到 model 空间。
    // 这样与 viewModelRoot 的姿态完全无关，切枪不会漂。
    let sightLocal = null;
    let best = 0;
    model.traverse((o) => {
      if (!o.isMesh || !o.geometry) return;
      const nm = `${(o.material && o.material.name) || ''} ${o.name || ''}`;
      const isOptic = /hcog|holo|acog|aog|cro_|scope_lens|reflex/i.test(nm);
      const isIron = /sight_front|sight_rear/i.test(nm);
      if (!isOptic || isIron) return;
      o.geometry.computeBoundingBox();
      const bb = o.geometry.boundingBox;
      if (!bb) return;
      const c = bb.getCenter(new THREE.Vector3());
      // mesh 局部 → model 局部（链路：model→...→o）
      const path = [];
      let n = o;
      while (n && n !== model) { path.unshift(n); n = n.parent; }
      for (const node of path) {
        c.applyMatrix4(node.matrix);
      }
      const vol = bb.getSize(new THREE.Vector3()).length();
      if (vol > best) { best = vol; sightLocal = c; }
    });
    model.userData.sightLocal = sightLocal;
    model.userData.sightBoxVol = best;
    root.userData.sightLocal = sightLocal;
    root.userData.sightBoxVol = best;

    // 锚点 / 自发光 / 侧壳统一在这里算（内部按"开镜状态"取样，
    // 保证首次加载和切枪回来走的是同一套逻辑）
    try {
      this._refreshUnpackedAnchors(root, id);
    } catch (err) {
      console.error('[anchor-err]', id, err && err.message);
    }

    if (old) {
      this.viewModelRoot.remove(old);
      disposeObject3D(old, new Set(this.tierTextures || []));
    }
    this.muzzleOffset = new THREE.Vector3(0.19, -0.17, -0.95);
    this.models[id] = root;
    this._syncOpticMesh(id, root);
    this._unpackedMode = true;
    // Rivnation 球棒懒加载就位后重放涂装色，避免切出来变回原色
    if (id === 'knife2' && this._knife2Mat) {
      this._applyBatColor(this._knife2Mat);
    }
    if (id === 'prowler') {
      this._applyProwlerSkin(root);
    }
    if (id === 'ar') {
      this._applyR99Skin(root);
    }
    if (id === 'shotgun') {
      this._applyPeacekeeperSkin(root);
    }
    if (this._pendingSlot === id) {
      this._pendingSlot = null;
      this.equip(id);
    } else if (id === this.current) {
      this.currentModel = root;
      this.viewModelRoot.visible = !this._scopeHidden;   // 解包模型就位，显示视图模型（开镜中保持隐藏）
      // 如果切刀时模型还没加载完，等它就位再补播切刀动作（否则会直接弹出）
      if (this.def && this.def.kind === 'melee' && !this.meleeDraw && !this.meleeMove) {
        this._startMeleeDraw();
      }
    }
    return true;
  }

  /**
   * 卸载未携带的解包武器模型，彻底释放 CPU/GPU 内存（几何体、材质、贴图与骨骼动画）。
   * 保留空占位 Group（~100B），不影响 loadout 槽位与后续再次懒加载。
   */
  unloadWeaponModel(id) {
    if (!id || id === this.current) return false;
    const old = this.models && this.models[id];
    if (!old || !old.userData?.isUnpacked) return false;
    if (this.mixers && this.mixers[id]) {
      try {
        this.mixers[id].mixer?.stopAllAction?.();
        this.mixers[id].mixer?.uncacheRoot?.(old);
      } catch { /* ignore */ }
      delete this.mixers[id];
    }
    if (this.clipMeshes) delete this.clipMeshes[id];
    if (this.sightRoots) {
      delete this.sightRoots[id];
      delete this.sightRoots[id + '_mats'];
    }
    if (id === 'shotgun') this.shotgunParts = null;
    if (id === 'knife') this._knifeMat = null;
    if (id === 'knife2') this._knife2Mat = null;
    this.viewModelRoot.remove(old);
    disposeObject3D(old, new Set(this.tierTextures || []));
    const placeholder = new THREE.Group();
    placeholder.visible = false;
    this.models[id] = placeholder;
    this.viewModelRoot.add(placeholder);
    return true;
  }

  /** 兼容旧版 cast2glb --rotx -90 漏转顶点法线的 GLB：检测到法线偏 90° 时原地补转 -90°（保留原光滑组） */
  _fixRotxNormals(geo) {
    const pos = geo && geo.attributes && geo.attributes.position;
    const norm = geo && geo.attributes && geo.attributes.normal;
    const idx = geo && geo.index;
    if (!pos || !norm || !idx || idx.count < 9) return;
    let rawSum = 0, rotSum = 0, samples = 0;
    const limit = Math.min(idx.count, 3000);
    for (let t = 0; t + 2 < limit; t += 3) {
      const a = idx.getX(t), b = idx.getX(t + 1), c = idx.getX(t + 2);
      const ax = pos.getX(a), ay = pos.getY(a), az = pos.getZ(a);
      const ux = pos.getX(b) - ax, uy = pos.getY(b) - ay, uz = pos.getZ(b) - az;
      const vx = pos.getX(c) - ax, vy = pos.getY(c) - ay, vz = pos.getZ(c) - az;
      const fx = uy * vz - uz * vy, fy = uz * vx - ux * vz, fz = ux * vy - uy * vx;
      const fl = Math.hypot(fx, fy, fz);
      if (fl < 1e-8) continue;
      const nx = norm.getX(a), ny = norm.getY(a), nz = norm.getZ(a);
      rawSum += (fx * nx + fy * ny + fz * nz) / fl;
      // rotX(-90°): (nx, ny, nz) -> (nx, nz, -ny)
      rotSum += (fx * nx + fy * nz - fz * ny) / fl;
      samples++;
    }
    if (samples > 0 && rawSum / samples < 0.55 && rotSum / samples > 0.85) {
      for (let i = 0; i < norm.count; i++) {
        const ny = norm.getY(i), nz = norm.getZ(i);
        norm.setY(i, nz);
        norm.setZ(i, -ny);
      }
      norm.needsUpdate = true;
    }
  }

  /** R-99 Cutting Edge 专属冰蓝补光 + 32 片上下锚定形变鼓起鳃片 + 流动电蓝内腔芯 + 散热槽上飘微雾 */
  _attachR99ReactiveFx(root) {
    if (!root || root.userData.r99Fx) return;
    // 1) 先找内腔底板 r99_core_glow 的居中后 Z 范围（applyUnpackedModel 已做过几何居中，不能硬编码原始 Z）
    let coreMesh = null;
    root.traverse((o) => {
      if (o.isMesh && o.geometry && /^r99_core_glow$/i.test(o.name || '')) coreMesh = o;
    });
    let coreZMin = -1.0, coreZMax = 1.0;
    if (coreMesh && coreMesh.geometry) {
      coreMesh.geometry.computeBoundingBox();
      const cbb = coreMesh.geometry.boundingBox;
      if (cbb) {
        coreZMin = cbb.min.z;
        coreZMax = cbb.max.z;
      }
    }
    const coreZRef = (coreZMin + coreZMax) * 0.5;
    const coreZSpan = Math.max(0.1, coreZMax - coreZMin);

    // 2) 为 32 片黑色侧翼鳃片(r99_flap_L/R_00..15)预计算上下锚定形变权重，并实测每片斜率用于精确定位 16 道鳃片缝隙
    const flaps = [];
    const flapCenters = new Array(16).fill(null);
    root.traverse((o) => {
      if (!o.isMesh || !o.geometry) return;
      const m = /^r99_flap_([LR])_(\d+)$/i.exec(o.name || '');
      if (m) {
        const side = m[1] === 'L' ? -1 : 1;
        const index = parseInt(m[2], 10) || 0;
        const isFront = index >= 10;
        const bankT = isFront ? (index - 10) / 5 : index / 9;
        // 拱形鼓包权重：每段中部略高、两端柔和收敛
        const arch = isFront
          ? 0.80 + 0.35 * Math.sin(bankT * Math.PI)
          : 0.72 + 0.42 * Math.sin(bankT * Math.PI);
        const posAttr = o.geometry.attributes.position;
        if (!posAttr || !posAttr.count) return;
        const normAttr = o.geometry.attributes.normal;
        const count = posAttr.count;
        const restPos = new Float32Array(posAttr.array);
        const restNorm = normAttr ? new Float32Array(normAttr.array) : null;
        let zMin = Infinity, zMax = -Infinity;
        for (let i = 0; i < count; i++) {
          const z = restPos[i * 3 + 2];
          if (z < zMin) zMin = z;
          if (z > zMax) zMax = z;
        }
        const zSpan = Math.max(1e-4, zMax - zMin);
        // 计算上下两端的 Y/Z 均值（每片鳃片倾角不同），用于精准收窄与定位片间缝隙线
        let yTopSum = 0, zTopSum = 0, yTopN = 0, yBotSum = 0, zBotSum = 0, yBotN = 0;
        for (let i = 0; i < count; i++) {
          const z = restPos[i * 3 + 2];
          const tz = (z - zMin) / zSpan;
          const y = restPos[i * 3 + 1];
          if (tz <= 0.22) { yTopSum += y; zTopSum += z; yTopN++; }
          if (tz >= 0.78) { yBotSum += y; zBotSum += z; yBotN++; }
        }
        const yTop = yTopN ? yTopSum / yTopN : restPos[1];
        const zTop = yTopN ? zTopSum / yTopN : zMin;
        const yBot = yBotN ? yBotSum / yBotN : restPos[1];
        const zBot = yBotN ? zBotSum / yBotN : zMax;
        if (side < 0 && index >= 0 && index < 16) {
          const slope = Math.abs(zBot - zTop) > 1e-3 ? (yBot - yTop) / (zBot - zTop) : 0;
          const yAtRef = yTop + slope * (coreZRef - zTop);
          flapCenters[index] = { yAtRef, slope };
        }
        const pinArr = new Float32Array(count);
        const slopeArr = new Float32Array(count);
        const dyArr = new Float32Array(count);
        let maxAbsDy = 1e-3;
        for (let i = 0; i < count; i++) {
          const tz = Math.max(0, Math.min(1, (restPos[i * 3 + 2] - zMin) / zSpan));
          const s = Math.sin(Math.PI * tz);
          pinArr[i] = Math.pow(Math.max(0, s), 0.9);
          slopeArr[i] = Math.cos(Math.PI * tz);
          const yMid = yTop + (yBot - yTop) * tz;
          const dy = restPos[i * 3 + 1] - yMid;
          dyArr[i] = dy;
          if (Math.abs(dy) > maxAbsDy) maxAbsDy = Math.abs(dy);
        }
        const rearArr = new Float32Array(count);
        for (let i = 0; i < count; i++) {
          rearArr[i] = Math.max(0, Math.min(1, -dyArr[i] / maxAbsDy));
        }
        flaps.push({
          mesh: o,
          side,
          index,
          arch,
          isFront,
          count,
          restPos,
          restNorm,
          pinArr,
          slopeArr,
          dyArr,
          rearArr,
          deformed: false,
        });
      }
    });

    // 由相邻两片鳃片的实测斜中线求中点，得到 16 条精确的片间缝隙线 uSeamLines[16] = vec2(yAtCoreZRef, dy/dz)
    const seamLines = [];
    const addSeam = (a, b, offset = 0) => {
      if (a && b) {
        seamLines.push(new THREE.Vector2((a.yAtRef + b.yAtRef) * 0.5, (a.slope + b.slope) * 0.5));
      } else if (a) {
        seamLines.push(new THREE.Vector2(a.yAtRef + offset, a.slope));
      } else {
        seamLines.push(new THREE.Vector2(-999, 0));
      }
    };
    // 后段 9 条片间缝 (0-1..8-9) + 1 条末端缝 + 前段 5 条片间缝 (10-11..14-15) + 1 条前端缝 = 16 条
    for (let i = 0; i < 9; i++) addSeam(flapCenters[i], flapCenters[i + 1]);
    addSeam(flapCenters[9], null, 0.42);
    for (let i = 10; i < 15; i++) addSeam(flapCenters[i], flapCenters[i + 1]);
    addSeam(flapCenters[15], null, 0.36);

    let coreMat = null;
    let coreUniforms = null;
    if (coreMesh) {
      // 黑色鳃片正下方的内腔底板：仅在精确的 16 条鳃片缝隙线上透出流动电蓝微光，其余区域保持深暗腔底
      const energyTex = (this.tierTextures && this.tierTextures[2]) || null;
      const cu = {
        uCoreLevel: { value: 0 },
        uCoreFlash: { value: 0 },
        uCoreTime: { value: 0 },
        uCoreZRef: { value: coreZRef },
        uCoreZMin: { value: coreZMin },
        uCoreZSpan: { value: coreZSpan },
        uSeamLines: { value: seamLines },
        uCoreEnergyTex: { value: energyTex },
        uEdgeCol: this._r99Uniforms.uEdgeCol,
        uMidCol: this._r99Uniforms.uMidCol,
        uCoreCol: this._r99Uniforms.uCoreCol,
        uRainbow: this._r99Uniforms.uRainbow,
      };
      const cm = new THREE.MeshStandardMaterial({
        color: 0x050914,
        emissive: new THREE.Color(0x000000),
        emissiveIntensity: 1.0,
        roughness: 0.45,
        metalness: 0.1,
        side: THREE.DoubleSide,
      });
      cm.onBeforeCompile = (shader) => {
        shader.uniforms.uCoreLevel = cu.uCoreLevel;
        shader.uniforms.uCoreFlash = cu.uCoreFlash;
        shader.uniforms.uCoreTime = cu.uCoreTime;
        shader.uniforms.uCoreZRef = cu.uCoreZRef;
        shader.uniforms.uCoreZMin = cu.uCoreZMin;
        shader.uniforms.uCoreZSpan = cu.uCoreZSpan;
        shader.uniforms.uSeamLines = cu.uSeamLines;
        shader.uniforms.uEdgeCol = cu.uEdgeCol;
        shader.uniforms.uMidCol = cu.uMidCol;
        shader.uniforms.uCoreCol = cu.uCoreCol;
        shader.uniforms.uRainbow = cu.uRainbow;
        if (energyTex) shader.uniforms.uCoreEnergyTex = cu.uCoreEnergyTex;
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nvarying vec3 vR99CorePos;')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\nvR99CorePos = position;');
        const texDecl = energyTex ? 'uniform sampler2D uCoreEnergyTex;\n' : '';
        const flowExpr = energyTex
          ? `float e1 = texture2D(uCoreEnergyTex, vec2(vR99CorePos.y * 0.15 - uCoreTime * 0.65, vR99CorePos.z * 0.28 + uCoreTime * 0.25)).r;
             float e2 = texture2D(uCoreEnergyTex, vec2(vR99CorePos.y * 0.26 + uCoreTime * 0.42, vR99CorePos.z * 0.36 - uCoreTime * 0.34)).g;
             float flow = clamp(0.32 + (e1 * 0.65 + e2 * 0.60) * 1.25, 0.0, 2.0);`
          : `float e1 = 0.5 + 0.5 * sin(vR99CorePos.y * 1.4 - uCoreTime * 4.5 + vR99CorePos.z * 1.2);
             float e2 = 0.5 + 0.5 * cos(vR99CorePos.y * 2.1 + uCoreTime * 3.1 - vR99CorePos.z * 1.8);
             float flow = 0.35 + (e1 * 0.65 + e2 * 0.55) * 1.15;`;
        shader.fragmentShader = shader.fragmentShader
          .replace(
            '#include <common>',
            `#include <common>
            varying vec3 vR99CorePos;
            uniform float uCoreLevel;
            uniform float uCoreFlash;
            uniform float uCoreTime;
            uniform float uCoreZRef;
            uniform float uCoreZMin;
            uniform float uCoreZSpan;
            uniform vec2 uSeamLines[16];
            uniform vec3 uEdgeCol;
            uniform vec3 uMidCol;
            uniform vec3 uCoreCol;
            uniform float uRainbow;
            ${texDecl}`,
          )
          .replace(
            '#include <emissivemap_fragment>',
            `#include <emissivemap_fragment>
            if (uCoreLevel > 0.004 || uCoreFlash > 0.004) {
              float bestSeam = 0.0;
              float bestIdx = 0.0;
              float dzRef = vR99CorePos.z - uCoreZRef;
              for (int i = 0; i < 16; i++) {
                float sy = uSeamLines[i].x + uSeamLines[i].y * dzRef;
                float d = abs(vR99CorePos.y - sy);
                float sm = exp(-pow(d / 0.20, 2.0));
                if (sm > bestSeam) {
                  bestSeam = sm;
                  bestIdx = float(i);
                }
              }
              if (bestSeam > 0.02) {
                float seamWave = pow(0.5 + 0.5 * sin(uCoreTime * 2.6 - bestIdx * 0.44), 1.35);
                ${flowExpr}
                float zBand = sin(clamp((vR99CorePos.z - uCoreZMin) / uCoreZSpan, 0.0, 1.0) * 3.14159);
                float recess = 0.48 + 0.52 * pow(max(0.0, zBand), 0.75);
                float seamGlow = bestSeam * recess;
                float energy = min(1.75, (uCoreLevel * (0.34 + 1.18 * seamWave) + uCoreFlash * 0.85) * flow * seamGlow);
                vec3 col = mix(uEdgeCol * 0.72, uMidCol, clamp(flow * 0.60, 0.0, 1.0));
                col = mix(col, uCoreCol, clamp((flow - 1.0) * 0.65 + seamWave * 0.25 * uCoreLevel, 0.0, 0.65));
                if (uRainbow > 0.5) {
                  float ph = bestIdx * 0.135 + vR99CorePos.z * 0.12 - uCoreTime * 0.22 + flow * 0.16;
                  vec3 rb = 0.54 + 0.46 * cos(6.28318 * (ph + vec3(0.0, 0.33, 0.67)));
                  col = mix(rb, vec3(1.0), clamp((flow - 1.0) * 0.45, 0.0, 0.35));
                }
                totalEmissiveRadiance += col * energy * 1.75;
              }
            }`,
          );
      };
      cm.customProgramCacheKey = () => (energyTex ? 'r99-core-seam-tex-v5' : 'r99-core-seam-proc-v5');
      if (coreMesh.material && coreMesh.material.dispose) coreMesh.material.dispose();
      coreMesh.material = cm;
      coreMat = cm;
      coreUniforms = cu;
    }

    // 3) 贴近鳃片缝的极柔和蓝紫反光点光源（锚定在居中后的 coreZRef 高度，兼顾前后两段鳃片）
    const light = new THREE.PointLight(0x5c8eff, 0, 0.35, 2.0);
    light.position.set(0, 1.8, coreZRef);
    light.layers.set(1);
    root.add(light);

    // 4) 绵密流动雾带（左右各 2 层微错角连续曲面带，Shader 驱动双层外扩流雾，彻底取代圆点光斑；覆盖前后全部鳃片、开镜清晰可见）
    const mistUniforms = {
      uMistLevel: { value: 0 },
      uMistFlash: { value: 0 },
      uMistTime: { value: 0 },
      uMistTex: { value: (this.tierTextures && this.tierTextures[2]) || null },
      uMidCol: this._r99Uniforms.uMidCol,
      uCoreCol: this._r99Uniforms.uCoreCol,
      uRainbow: this._r99Uniforms.uRainbow,
    };
    const mistMats = [];
    const mistMeshes = [];
    const hasMistTex = !!mistUniforms.uMistTex.value;
    const mistVert = `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `;
    const mistFrag = `
      varying vec2 vUv;
      uniform float uMistLevel;
      uniform float uMistFlash;
      uniform float uMistTime;
      uniform vec3 uMidCol;
      uniform vec3 uCoreCol;
      uniform float uRainbow;
      ${hasMistTex ? 'uniform sampler2D uMistTex;' : ''}
      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }
      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }
      void main() {
        float amp = uMistLevel * 1.05 + uMistFlash * 0.55;
        if (amp <= 0.005) discard;
        // u: 0(紧贴鳃片缝) -> 1(向两侧外扩淡出)；v: 0(后部鳃片) -> 1(前部鳃片)
        float u = vUv.x;
        float v = vUv.y;
        float curl = sin(v * 10.0 - uTime_w(uMistTime) * 1.5) * 0.08;
        ${hasMistTex
          ? `float n1 = texture2D(uMistTex, vec2(v * 1.8 + curl, u * 1.15 - uMistTime * 0.62)).r;
             float n2 = texture2D(uMistTex, vec2(v * 3.4 - uMistTime * 0.14, u * 2.10 - uMistTime * 1.05)).g;
             float n3 = vnoise(vec2(v * 7.5 + uMistTime * 0.35, u * 4.2 - uMistTime * 1.45));
             float mist = clamp((n1 * 0.50 + n2 * 0.35 + n3 * 0.30) * 1.25 - 0.18, 0.0, 1.0);`
          : `float n1 = vnoise(vec2(v * 3.5 + curl, u * 2.2 - uMistTime * 0.85));
             float n2 = vnoise(vec2(v * 7.0 - uMistTime * 0.22, u * 4.4 - uMistTime * 1.35));
             float mist = clamp((n1 * 0.60 + n2 * 0.45) * 1.2 - 0.12, 0.0, 1.0);`
        }
        float wave = 0.72 + 0.32 * sin(uMistTime * 2.6 - v * 6.5);
        // 噪声扰动边缘 + 宽幅四边柔化淡出，彻底消除雾带矩形边界
        float edgeWobble = (n1 - 0.5) * 0.18;
        float outFade = smoothstep(0.0, 0.24, u) * smoothstep(1.0, 0.18, u + edgeWobble);
        float endFade = smoothstep(0.0, 0.22, v + edgeWobble * 0.65) * smoothstep(1.0, 0.78, v - edgeWobble * 0.65);
        float softMask = pow(max(0.0, outFade * endFade), 1.35);
        float alpha = mist * softMask * wave * min(0.54, amp * 0.48);
        if (alpha <= 0.003) discard;
        vec3 col = mix(uMidCol, uCoreCol, clamp(u * 0.85 + mist * 0.25, 0.0, 1.0));
        if (uRainbow > 0.5) {
          float ph = v * 1.55 - uMistTime * 0.22 + u * 0.38 + n1 * 0.28;
          vec3 rb1 = 0.54 + 0.46 * cos(6.28318 * (ph + vec3(0.0, 0.33, 0.67)));
          vec3 rb2 = 0.54 + 0.46 * cos(6.28318 * (ph + 0.18 + vec3(0.0, 0.33, 0.67)));
          col = mix(rb1, rb2, clamp(u * 0.75 + mist * 0.25, 0.0, 1.0));
        }
        gl_FragColor = vec4(col, alpha);
      }
    `.replace('uTime_w(uMistTime)', 'uMistTime');
    // 左右各 2 层连续雾带：从鳃片缝外缘(±1.38)向两侧水平延展 3.6 单位，纵向覆盖后部(-3.8)到前部(+11.2)全部鳃片
    const mistY0 = -3.8, mistY1 = 11.2, mistSpanX = 3.6;
    for (const side of [-1, 1]) {
      for (let layer = 0; layer < 2; layer++) {
        const segX = 8, segY = 18;
        const geo = new THREE.PlaneGeometry(1, 1, segX, segY);
        const pos = geo.attributes.position;
        const uv = geo.attributes.uv;
        const zTilt = layer === 0 ? -0.35 : 0.42;
        const zOff = layer === 0 ? -0.18 : 0.24;
        for (let i = 0; i < pos.count; i++) {
          const u = uv.getX(i); // 0..1 向外扩散
          const v = uv.getY(i); // 0..1 后->前鳃片
          const baseX = 1.18 + Math.min(1, v * 1.15) * 0.72;
          const x = side * (baseX + u * mistSpanX);
          const y = mistY0 + v * (mistY1 - mistY0);
          // 轻微贴合后段曲面的 Z 偏移 + 层间微错角形成立体绵密雾层
          const zCurve = v < 0.45 ? (1 - v / 0.45) * -0.25 : 0;
          const z = coreZRef + zOff + zCurve + u * zTilt;
          pos.setXYZ(i, x, y, z);
        }
        geo.computeBoundingBox();
        const mat = new THREE.ShaderMaterial({
          uniforms: mistUniforms,
          vertexShader: mistVert,
          fragmentShader: mistFrag,
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
          toneMapped: false,
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.name = `r99_mist_${side < 0 ? 'L' : 'R'}_${layer}`;
        mesh.layers.set(1);
        mesh.frustumCulled = false;
        mesh.visible = false;
        root.add(mesh);
        mistMats.push(mat);
        mistMeshes.push(mesh);
      }
    }
    root.userData.r99Fx = { light, wisps: [], mistUniforms, mistMeshes, flaps, coreMat, coreUniforms };
  }

  _updateR99ReactiveFx(dt) {
    const arTier = this.getWeaponTier('ar');
    const target = [0, 0.36, 0.70, 1.0][arTier] ?? 0;
    this._reactiveVis = damp(this._reactiveVis, target, 4.5, dt);
    if (this._reactiveFlash > 0) this._reactiveFlash = Math.max(0, this._reactiveFlash - dt * 1.05);
    this._reactiveTime = (this._reactiveTime || 0) + dt;
    if (this._r99Uniforms) {
      this._r99Uniforms.uReactiveLevel.value = this._reactiveVis;
      this._r99Uniforms.uReactiveFlash.value = this._reactiveFlash;
      this._r99Uniforms.uReactiveTime.value = this._reactiveTime;
      const skin = this.r99Skin || 'original';
      this._r99Uniforms.uRainbow.value = skin === 'rt02' ? 1 : 0;
      if (skin === 'rt01') {
        // 革命者：淡黄色流光与流雾
        this._r99Uniforms.uEdgeCol.value.setRGB(0.95, 0.78, 0.24);
        this._r99Uniforms.uMidCol.value.setRGB(1.00, 0.90, 0.48);
        this._r99Uniforms.uCoreCol.value.setRGB(1.00, 0.97, 0.78);
      } else if (skin === 'rt02') {
        // 神秘线圈：空间多色七彩同时并存缓慢流动（补光取柔和虹彩白紫，不闪烁）
        this._r99Uniforms.uEdgeCol.value.setRGB(0.82, 0.68, 1.00);
        this._r99Uniforms.uMidCol.value.setRGB(0.92, 0.88, 1.00);
        this._r99Uniforms.uCoreCol.value.setRGB(1.00, 0.98, 1.00);
      } else {
        // 刀刃：原版冰蓝/电蓝流光
        this._r99Uniforms.uEdgeCol.value.setRGB(0.16, 0.36, 0.96);
        this._r99Uniforms.uMidCol.value.setRGB(0.32, 0.66, 1.00);
        this._r99Uniforms.uCoreCol.value.setRGB(0.56, 0.84, 1.00);
      }
    }
    const r99 = this.models && this.models.ar;
    const fx = r99 && r99.userData && r99.userData.r99Fx;
    if (!fx) return;
    const pulse = 0.76 + 0.24 * Math.sin(this._reactiveTime * 2.6);
    if (fx.light) {
      if (this._r99Uniforms) fx.light.color.copy(this._r99Uniforms.uMidCol.value);
      // 限制近距点光源强度，避免 0→1 击杀时整个枪身突然跳亮
      fx.light.intensity = (this._reactiveVis * 0.025 + this._reactiveFlash * 0.035) * pulse;
    }
    // 内腔流动电蓝底板：按时间滚动能量流并叠加与鳃片同相的呼吸波，使微光从鼓起拉开的缝隙里流动透出
    if (fx.coreUniforms) {
      fx.coreUniforms.uCoreLevel.value = this._reactiveVis;
      fx.coreUniforms.uCoreFlash.value = this._reactiveFlash;
      fx.coreUniforms.uCoreTime.value = this._reactiveTime;
    }
    // 两侧 32 片黑色鳃片：上下两端(pin=0)始终连在枪体上，中段(pin=1)随呼吸周期不断形变向外隆起→拉开宽缝→平滑恢复
    if (fx.flaps && fx.flaps.length) {
      const lv = this._reactiveVis;
      const fl = this._reactiveFlash;
      const active = lv > 0.004 || fl > 0.004;
      for (const f of fx.flaps) {
        const posAttr = f.mesh.geometry && f.mesh.geometry.attributes && f.mesh.geometry.attributes.position;
        if (!posAttr) continue;
        const normAttr = f.mesh.geometry.attributes.normal;
        if (!active) {
          if (f.deformed) {
            posAttr.array.set(f.restPos);
            posAttr.needsUpdate = true;
            if (normAttr && f.restNorm) {
              normAttr.array.set(f.restNorm);
              normAttr.needsUpdate = true;
            }
            f.deformed = false;
          }
          continue;
        }
        // 呼吸波形：从近贴合(0.06)克制拱起隆起至适中峰值再平滑恢复，沿前后鳃片波浪传递
        const wave = Math.pow(0.5 + 0.5 * Math.sin(this._reactiveTime * 2.6 - f.index * 0.44), 1.35);
        const open = Math.max(0, lv * (0.06 + 0.92 * wave) + fl * 0.45);
        const bulge = open * (f.arch || 1);
        const outAmp = f.side * bulge * (f.isFront ? 0.28 : 0.23);
        const liftZ = -bulge * (f.isFront ? 0.06 : 0.045);
        const pinchAmp = Math.min(0.24, bulge * 0.20);
        const arr = posAttr.array;
        const rest = f.restPos;
        const pinArr = f.pinArr;
        const dyArr = f.dyArr;
        const rearArr = f.rearArr;
        for (let i = 0; i < f.count; i++) {
          const pin = pinArr[i];
          const j = i * 3;
          if (pin <= 1e-4) {
            arr[j] = rest[j];
            arr[j + 1] = rest[j + 1];
            arr[j + 2] = rest[j + 2];
            continue;
          }
          // 中段克制向外弧形隆起（后沿微翻），同时向斜中线轻收窄在片间拉出精致亮缝
          arr[j] = rest[j] + outAmp * pin * (1.0 + 0.18 * rearArr[i]);
          arr[j + 1] = rest[j + 1] - dyArr[i] * pin * pinchAmp;
          arr[j + 2] = rest[j + 2] + liftZ * pin;
        }
        posAttr.needsUpdate = true;
        // 同步微调中段法线，让黑色鳃片隆起/恢复时高光随曲面起伏流动
        if (normAttr && f.restNorm) {
          const nArr = normAttr.array;
          const rNorm = f.restNorm;
          const slopeArr = f.slopeArr;
          const nShift = bulge * 0.18;
          for (let i = 0; i < f.count; i++) {
            const j = i * 3;
            const nx = rNorm[j];
            const ny = rNorm[j + 1];
            const nz = rNorm[j + 2] - slopeArr[i] * nShift;
            const inv = 1 / (Math.hypot(nx, ny, nz) || 1);
            nArr[j] = nx * inv;
            nArr[j + 1] = ny * inv;
            nArr[j + 2] = nz * inv;
          }
          normAttr.needsUpdate = true;
        }
        f.deformed = true;
      }
    }
    // 前后两段所有鳃片缝向左右两侧绵密外扩的流动蓝雾带（Shader 连续流雾，无光斑圆点，开镜清晰可见）
    if (fx.mistUniforms && fx.mistMeshes) {
      fx.mistUniforms.uMistLevel.value = this._reactiveVis;
      fx.mistUniforms.uMistFlash.value = this._reactiveFlash;
      fx.mistUniforms.uMistTime.value = this._reactiveTime;
      const showMist = this._reactiveVis > 0.005 || this._reactiveFlash > 0.005;
      for (const mm of fx.mistMeshes) mm.visible = showMist;
    }
  }

  /** 猎兽枪尾椭圆框余弹屏（贴合原生电路凹槽法线；仅弹量/换弹状态变化时重绘 CanvasTexture） */
  _attachProwlerAmmoScreen(root) {
    if (!root || typeof document === 'undefined') return;
    const W = 0.78, H = 1.48, R = W * 0.5, hh = H * 0.5 - R;
    const shape = new THREE.Shape();
    shape.absarc(0, hh, R, 0, Math.PI, false);
    shape.absarc(0, -hh, R, Math.PI, Math.PI * 2, false);
    shape.closePath();
    const geo = new THREE.ShapeGeometry(shape, 20);
    const pa = geo.attributes.position;
    const uvs = new Float32Array(pa.count * 2);
    for (let i = 0; i < pa.count; i++) {
      uvs[i * 2] = (pa.getX(i) + W * 0.5) / W;
      uvs[i * 2 + 1] = (pa.getY(i) + H * 0.5) / H;
    }
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 256;
    const ctx = canvas.getContext('2d');
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
    mesh.name = 'prowler_ammo_screen';
    mesh.layers.set(1);
    mesh.frustumCulled = false;
    // 椭圆金属框内沿中心（cast 原始坐标减去模型居中量，沿屏幕法线外推 0.61 盖过原 PCB 防 Z-fighting）
    mesh.position.set(-0.0723, -1.5377, -2.6024);
    // 右手正交基：屏幕右 = -X，屏幕上 = (0,0.484,-0.875)，法线 = (0,-0.875,-0.484)
    mesh.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(
      new THREE.Vector3(-1, 0, 0),
      new THREE.Vector3(0, 0.484, -0.875),
      new THREE.Vector3(0, -0.875, -0.484),
    ));
    root.add(mesh);
    root.userData.prowlerScreen = { mesh, ctx, tex, lastKey: '' };
    this._updateProwlerAmmoScreen(root);
  }

  _updateProwlerAmmoScreen(targetRoot = null) {
    const r = targetRoot || (this.models && this.models.prowler);
    const scr = r && r.userData && r.userData.prowlerScreen;
    if (!scr || !scr.ctx) return;
    const maxMag = (this.getWeaponDef('prowler') && this.getWeaponDef('prowler').mag) || 35;
    const isCur = this.current === 'prowler';
    const mag = isCur ? this.mag : (this.ammoState?.prowler?.mag ?? maxMag);
    const reloading = isCur && this.reloading > 0;
    const autoMode = this.isProwlerAuto();
    const key = `${mag}|${maxMag}|${reloading ? 1 : 0}|${autoMode ? 1 : 0}`;
    if (key === scr.lastKey) return;
    scr.lastKey = key;
    const { ctx, tex } = scr;
    const W = 128, H = 256;
    const accent = reloading ? '#ff9d2e' : (mag <= 0 ? '#ff3855' : (mag <= 10 ? '#ffbe33' : '#45f5ff'));
    ctx.fillStyle = '#061018';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(70,230,255,0.05)';
    for (let y = 0; y < H; y += 6) ctx.fillRect(0, y, W, 2);
    ctx.strokeStyle = accent;
    ctx.globalAlpha = 0.4;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.roundRect(10, 10, W - 20, H - 20, 54);
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = accent;
    ctx.font = '700 17px ui-monospace, Consolas, monospace';
    ctx.fillText(reloading ? 'RELOAD' : (autoMode ? 'AUTO' : 'BURST'), W / 2, 54);
    const txt = reloading ? '--' : String(Math.max(0, Math.round(mag))).padStart(2, '0');
    ctx.save();
    ctx.shadowColor = accent;
    ctx.shadowBlur = 18;
    ctx.font = '900 72px ui-monospace, Consolas, monospace';
    ctx.fillText(txt, W / 2, 128);
    ctx.restore();
    // 底部 7 格：35 发 = 7 组五连发
    const segs = 7;
    const filled = reloading ? 0 : Math.ceil((Math.max(0, mag) / Math.max(1, maxMag)) * segs);
    for (let i = 0; i < segs; i++) {
      ctx.fillStyle = (segs - 1 - i) < filled ? accent : 'rgba(255,255,255,0.10)';
      ctx.fillRect(26, 172 + i * 9, 76, 6);
    }
    tex.needsUpdate = true;
  }

  /** R-99 梯形实时余弹屏：机瞄贴合原生刀刃后照门中央梯形槽，1×/2× 回退至枪尾梯形槽 */
  _attachR99AmmoTriangle(root) {
    if (!root || typeof document === 'undefined') return;
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 160;
    const ctx = canvas.getContext('2d');
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({
        map: tex,
        transparent: true,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
        toneMapped: false,
      })
    );
    mesh.name = 'r99_ammo_trapezoid';
    mesh.layers.set(1);
    mesh.frustumCulled = false;
    const makeBasisQ = (ny, nz) => {
      const eX = new THREE.Vector3(-1, 0, 0);
      const eZ = new THREE.Vector3(0, ny, nz).normalize();
      const eY = new THREE.Vector3().crossVectors(eZ, eX).normalize();
      return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(eX, eY, eZ));
    };
    const poses = {
      // 实测原生 sight_rear_1_LOD0_r99_react_v20_ascension_main 背面梯形面板（tri 180/181, n=(0,-0.90,-0.44)）
      iron: { pos: new THREE.Vector3(0, -3.977, -4.326), quat: makeBasisQ(-0.90, -0.44), w: 0.94, h: 0.50 },
      optic: { pos: new THREE.Vector3(0, -5.42, -4.02), quat: makeBasisQ(-0.96, -0.28), w: 1.28, h: 0.52 },
    };
    const active = this.getActiveOptic('ar') || DEFAULT_WEAPON_OPTIC.ar || 'iron';
    const p = poses.iron;
    mesh.position.copy(p.pos);
    mesh.quaternion.copy(p.quat);
    mesh.scale.set(p.w, p.h, 1);
    mesh.visible = (active === 'iron');
    root.add(mesh);
    root.userData.r99AmmoTriangle = { ctx, tex, mesh, poses, lastKey: '' };
    this._updateR99AmmoTriangle(root);
  }

  _updateR99AmmoTriangle(targetRoot = null) {
    const r99 = targetRoot || (this.models && this.models.ar);
    const scr = r99 && r99.userData && r99.userData.r99AmmoTriangle;
    if (!scr) return;
    const maxMag = (this.getWeaponDef('ar') && this.getWeaponDef('ar').mag) || 30;
    const isCur = this.current === 'ar';
    const mag = isCur ? this.mag : (this.ammoState?.ar?.mag ?? maxMag);
    const reloading = isCur && this.reloading > 0;
    const key = `${mag}|${maxMag}|${reloading ? 1 : 0}`;
    if (key === scr.lastKey) return;
    scr.lastKey = key;
    const { ctx, tex } = scr;
    const W = 256, H = 160;
    const txt = reloading ? '--' : String(Math.max(0, Math.round(mag)));
    const low = !reloading && mag <= Math.max(6, Math.round(maxMag * 0.32));
    const crit = !reloading && mag <= 5;
    const col = reloading ? '#ff9d2e' : (crit ? '#ff4d5e' : (low ? '#ffab4c' : '#7ae3ff'));
    const txtCol = reloading ? '#ffd28a' : (crit ? '#ff9aa4' : (low ? '#ffe1b0' : '#eef9ff'));
    ctx.clearRect(0, 0, W, H);
    ctx.save();
    // 中央原版梯形发光框（上窄下宽，严格对准原生后照门中央梯形凹槽）
    ctx.beginPath();
    ctx.moveTo(96, 18);
    ctx.lineTo(W - 96, 18);
    ctx.lineTo(W - 64, H - 18);
    ctx.lineTo(64, H - 18);
    ctx.closePath();
    ctx.fillStyle = 'rgba(12, 16, 22, 0.82)';
    ctx.fill();
    ctx.shadowColor = col;
    ctx.shadowBlur = 14;
    ctx.strokeStyle = col;
    ctx.lineWidth = 7;
    ctx.lineJoin = 'round';
    ctx.stroke();
    // 两侧斜向发光指示条（对齐原版刀刃机瞄两侧小槽）
    ctx.lineCap = 'round';
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.moveTo(52, 72);
    ctx.lineTo(42, H - 30);
    ctx.moveTo(W - 52, 72);
    ctx.lineTo(W - 42, H - 30);
    ctx.stroke();
    // 中央余弹数字
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = col;
    ctx.shadowBlur = 12;
    ctx.fillStyle = txtCol;
    ctx.font = '900 58px ui-monospace, Consolas, monospace';
    ctx.fillText(txt, W * 0.5, H * 0.54);
    ctx.restore();
    tex.needsUpdate = true;
  }

  /** 1×/2×/3× 瞄具分类切换 + 瞄具底部居中收缩蓝色余弹条 */
  _attachOpticAmmoBar(root, id) {
    if (!root) return;
    const opticMeshes = [];
    const groups = { iron: [], '1x': [], '2x': [], '3x': [] };
    const barTargets = [];
    root.traverse((o) => {
      if (!o.isMesh || !o.geometry) return;
      const nm = `${(o.material && o.material.name) || ''} ${o.name || ''}`;
      if (/sight_front|sight_rear|r99_iron|nemesis_iron/i.test(nm)) {
        if (id === 'ar' || id === 'prowler' || id === 'smg' || id === 'havoc') groups.iron.push(o);
        return;
      }
      if (/hcog_r1|sight_hcog_og_1/i.test(nm)) {
        groups['1x'].push(o);
        opticMeshes.push(o);
        barTargets.push({ mesh: o, kind: '1x' });
      } else if (/hcog_r2|sight_hcog_1_LOD/i.test(nm)) {
        groups['2x'].push(o);
        opticMeshes.push(o);
        barTargets.push({ mesh: o, kind: '2x' });
      } else if (/acgs_R5|sight_acgs/i.test(nm)) {
        groups['3x'].push(o);
        opticMeshes.push(o);
        barTargets.push({ mesh: o, kind: '3x' });
      } else if (/hcog|holo|sight_hcog|optic|reflex|scope_lens/i.test(nm)) {
        opticMeshes.push(o);
      }
    });
    root.userData.opticMeshes = opticMeshes;
    if (id === 'ar' || id === 'prowler' || id === 'smg' || id === 'havoc') {
      root.userData.sightGroups = groups;
    }
    const bars = [];
    const poseDef = WeaponSystem.POSE && WeaponSystem.POSE[id];
    const s0 = root.scale.x || 0.02;
    const eX = new THREE.Vector3(-1, 0, 0);
    const makeQ = (ny, nz) => {
      const eZ = new THREE.Vector3(0, ny, nz).normalize();
      const eY = new THREE.Vector3().crossVectors(eZ, eX).normalize();
      return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(eX, eY, eZ));
    };
    const q1x = makeQ(-1, 0);
    const q2x = makeQ(-0.95, -0.32);
    const q3x = makeQ(-0.88, -0.48);
    for (const { mesh: sightMesh, kind } of barTargets) {
      sightMesh.geometry.computeBoundingBox();
      const bb = sightMesh.geometry.boundingBox;
      if (!bb) continue;
      // 1× 沿用开镜准心对称中心；2× / 3× 按实测 GLB 凹槽三角面四顶点贴面嵌入
      const adsPose1x = kind === '1x' && ((poseDef && poseDef.adsByOptic && poseDef.adsByOptic['1x']) || (poseDef && poseDef.ads));
      const cx = kind === '3x'
        ? ((bb.min.x + bb.max.x) * 0.5 + 0.059)
        : (kind === '1x' && adsPose1x ? ((adsPose1x[1][0] / Math.max(0.01, adsPose1x[0])) + 0.20) / s0 : 0);
      const is2x = kind === '2x' || kind === '3x';
      const barW = kind === '2x' ? 1.28 : (kind === '3x' ? 0.806 : 1.04);
      const barH = kind === '2x' ? 0.105 : (kind === '3x' ? 0.106 : 0.11);
      const grp = new THREE.Group();
      grp.name = `optic_ammo_bar_${kind}`;
      grp.layers.set(1);
      if (kind === '2x') {
        // 2× HCOG Bruiser：实测灰色梯形斜槽（zFromBot=0.633..0.742, yFromMin=0.002..0.048, n=(0,-0.95,-0.32)）
        grp.position.set(cx, bb.min.y + 0.022, bb.max.z - 0.69);
        grp.quaternion.copy(q2x);
      } else if (kind === '3x') {
        // 3× HCOG Ranger：实测三颗螺丝上方内凹矩形双三角面（X=[-0.397,0.409], yFromMin=[0.062,0.114], zFromBot=[0.824,0.921], n=(0,-0.88,-0.48)）
        grp.position.set(cx, bb.min.y + 0.084, bb.max.z - 0.873);
        grp.quaternion.copy(q3x);
      } else {
        // 1× HCOG Classic：保持原本位置
        grp.position.set(cx, bb.max.y - 0.55, bb.min.z + 1.06);
        grp.quaternion.copy(q1x);
      }
      const track = new THREE.Mesh(
        new THREE.PlaneGeometry(barW, barH),
        new THREE.MeshBasicMaterial({
          color: 0x071426, transparent: true, opacity: 0.84, depthWrite: false,
          polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, toneMapped: false,
        }),
      );
      track.layers.set(1);
      track.frustumCulled = false;
      grp.add(track);
      const fillMat = new THREE.MeshBasicMaterial({
        color: 0x32ccff, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3, toneMapped: false,
      });
      const fill = new THREE.Mesh(new THREE.PlaneGeometry(barW - 0.06, barH - 0.025), fillMat);
      fill.position.z = 0.008;
      fill.layers.set(1);
      fill.frustumCulled = false;
      grp.add(fill);
      sightMesh.add(grp);
      bars.push({ grp, fill, fillMat, is2x, kind });
    }
    root.userData.opticAmmoBars = bars;
    root.userData.opticAmmoBar = bars[0] || null;
    this._syncOpticMesh(id, root);
  }

  _updateOpticAmmoBar() {
    const m = this.currentModel;
    const bars = (m && m.userData && m.userData.opticAmmoBars) || (m && m.userData && m.userData.opticAmmoBar ? [m.userData.opticAmmoBar] : null);
    if (!bars || !bars.length) return;
    const maxMag = Math.max(1, (this.def && this.def.mag) || 30);
    let frac = clamp((this.mag || 0) / maxMag, 0, 1);
    let hex = 0x32ccff;
    if (this.reloading > 0) {
      const t = 1 - this.reloading / Math.max(0.001, this.reloadTotal || 1);
      frac = clamp(t, 0, 1);
      hex = 0xffa438;
    } else if (frac <= 0.15) {
      hex = 0xff3b4d;
    } else if (frac <= 0.30) {
      hex = 0xffbe33;
    }
    for (const bar of bars) {
      bar.fillMat.color.setHex(hex);
      bar.fill.visible = frac > 0.002;
      bar.fill.scale.x = Math.max(0.0001, frac);
    }
  }

  /** 哈沃克（熔岩橙金）与复仇女神（电紫微光）精细分形闪电电弧（连贯带状网格 + 高斯柔光辉晕 Shader + 细小分叉，零 GC） */
  _attachLightningFx(root, id) {
    if (!root || root.userData.lightningFx) return;
    const isHavoc = id === 'havoc';
    const mainBolts = 5;
    const mainSegs = 16;   // 每条主电弧 16 细分段（中点分形位移，折线细腻真实）
    const branchBolts = 6;
    const branchSegs = 8;  // 6 条细小支叉电弧从主弧分出（2 的幂以匹配中点分形细分）
    const totalQuads = (mainBolts * mainSegs + branchBolts * branchSegs) * 2; // 正交十字双面片
    const totalVerts = totalQuads * 6;
    const arr = new Float32Array(totalVerts * 3);
    const uvArr = new Float32Array(totalVerts * 2);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2));
    // 颜色严格对齐各枪身自发光：哈沃克熔岩橙红/炽热金黄；复仇女神深电紫/炽亮淡紫
    const uniforms = {
      uArcOpacity: { value: 0 },
      uArcTime: { value: 0 },
      uOuterCol: { value: new THREE.Color(isHavoc ? 0xff5a12 : 0xaa36ff) },
      uCoreCol: { value: new THREE.Color(isHavoc ? 0xffe49e : 0xf5d6ff) },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms,
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        varying vec2 vUv;
        uniform float uArcOpacity;
        uniform float uArcTime;
        uniform vec3 uOuterCol;
        uniform vec3 uCoreCol;
        void main() {
          if (uArcOpacity <= 0.01) discard;
          // 沿宽向高斯柔光衰减：中心细锐亮丝 + 柔和等离子外晕，边缘平滑归零无硬矩形边
          float d = abs(vUv.x - 0.5) * 2.0;
          float core = exp(-pow(d / 0.18, 2.0));
          float halo = exp(-pow(d / 0.62, 2.0)) * 0.72;
          // 首尾自然尖细淡出 + 沿弧高速电流脉冲
          float tip = smoothstep(0.0, 0.14, vUv.y) * smoothstep(1.0, 0.86, vUv.y);
          float pulse = 0.78 + 0.22 * sin(vUv.y * 16.0 - uArcTime * 34.0);
          float alpha = (core + halo) * tip * pulse * uArcOpacity;
          if (alpha <= 0.008) discard;
          vec3 col = mix(uOuterCol, uCoreCol, clamp(core * 1.15, 0.0, 1.0));
          gl_FragColor = vec4(col, min(1.0, alpha));
        }
      `,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = `lightning_fx_${id}`;
    mesh.layers.set(1);
    mesh.frustumCulled = false;
    mesh.visible = false;
    root.add(mesh);
    // 预分配折线点缓冲避免 GC
    const ptsBuf = new Float32Array((mainSegs + 1) * 3);
    const brPtsBuf = new Float32Array((branchSegs + 1) * 3);
    const anchorPts = new Float32Array(branchBolts * 4); // (x, y, z, side)
    root.userData.lightningFx = {
      mainBolts, mainSegs, branchBolts, branchSegs,
      mesh, geo, mat, uniforms, arr, uvArr,
      ptsBuf, brPtsBuf, anchorPts, timer: 0, isHavoc,
    };
  }

  _updateLightningFx(id, dt, level) {
    const m = this.models && this.models[id];
    const fx = m && m.userData && m.userData.lightningFx;
    if (!fx) return;
    fx.uniforms.uArcTime.value = (this._reactiveTime || 0);
    if (level <= 0.03) {
      fx.mesh.visible = false;
      fx.uniforms.uArcOpacity.value = 0;
      return;
    }
    fx.mesh.visible = true;
    fx.uniforms.uArcOpacity.value = Math.min(0.95, level * 0.88);
    fx.timer -= dt;
    if (fx.timer > 0) return;
    fx.timer = 0.042; // ~24Hz 细腻电流跃动
    const {
      mainBolts, mainSegs, branchBolts, branchSegs,
      geo, arr, uvArr, ptsBuf, brPtsBuf, anchorPts, isHavoc,
    } = fx;
    const yMin = isHavoc ? -4.8 : -4.0;
    const yMax = isHavoc ? 15.0 : 14.5;
    const rX = isHavoc ? 2.18 : 2.48;
    const zMid = isHavoc ? -1.4 : -1.0;
    // 中点分形位移：先填首尾，再逐级细化，生成自然锐利的分形闪电折线
    const fillFractal = (buf, segs, x0, y0, z0, x1, y1, z1, amp) => {
      buf[0] = x0; buf[1] = y0; buf[2] = z0;
      buf[segs * 3] = x1; buf[segs * 3 + 1] = y1; buf[segs * 3 + 2] = z1;
      let step = segs;
      let a = amp;
      while (step > 1) {
        const half = step >> 1;
        for (let i = 0; i < segs; i += step) {
          const j = i + step;
          const k = i + half;
          const mx = (buf[i * 3] + buf[j * 3]) * 0.5 + (Math.random() - 0.5) * a;
          const my = (buf[i * 3 + 1] + buf[j * 3 + 1]) * 0.5 + (Math.random() - 0.5) * a * 0.25;
          const mz = (buf[i * 3 + 2] + buf[j * 3 + 2]) * 0.5 + (Math.random() - 0.5) * a;
          buf[k * 3] = mx; buf[k * 3 + 1] = my; buf[k * 3 + 2] = mz;
        }
        step = half;
        a *= 0.54;
      }
    };
    let vPtr = 0;
    let uPtr = 0;
    const emitStrip = (buf, segs, halfW) => {
      for (let s = 0; s < segs; s++) {
        const i0 = s * 3, i1 = (s + 1) * 3;
        const ax = buf[i0], ay = buf[i0 + 1], az = buf[i0 + 2];
        const bx = buf[i1], by = buf[i1 + 1], bz = buf[i1 + 2];
        const u0 = s / segs, u1 = (s + 1) / segs;
        const w0 = halfW * (0.45 + 0.55 * Math.sin(u0 * Math.PI));
        const w1 = halfW * (0.45 + 0.55 * Math.sin(u1 * Math.PI));
        // 连贯十字双带：相邻段共享 w0/w1 节点宽度，转角严密无断裂
        for (let plane = 0; plane < 2; plane++) {
          const sx0 = plane === 0 ? w0 : 0, sz0 = plane === 1 ? w0 : 0;
          const sx1 = plane === 0 ? w1 : 0, sz1 = plane === 1 ? w1 : 0;
          arr[vPtr]      = ax - sx0; arr[vPtr + 1]  = ay; arr[vPtr + 2]  = az - sz0;
          arr[vPtr + 3]  = ax + sx0; arr[vPtr + 4]  = ay; arr[vPtr + 5]  = az + sz0;
          arr[vPtr + 6]  = bx + sx1; arr[vPtr + 7]  = by; arr[vPtr + 8]  = bz + sz1;
          arr[vPtr + 9]  = ax - sx0; arr[vPtr + 10] = ay; arr[vPtr + 11] = az - sz0;
          arr[vPtr + 12] = bx + sx1; arr[vPtr + 13] = by; arr[vPtr + 14] = bz + sz1;
          arr[vPtr + 15] = bx - sx1; arr[vPtr + 16] = by; arr[vPtr + 17] = bz - sz1;
          uvArr[uPtr]     = 0; uvArr[uPtr + 1]  = u0;
          uvArr[uPtr + 2] = 1; uvArr[uPtr + 3]  = u0;
          uvArr[uPtr + 4] = 1; uvArr[uPtr + 5]  = u1;
          uvArr[uPtr + 6] = 0; uvArr[uPtr + 7]  = u0;
          uvArr[uPtr + 8] = 1; uvArr[uPtr + 9]  = u1;
          uvArr[uPtr + 10] = 0; uvArr[uPtr + 11] = u1;
          vPtr += 18;
          uPtr += 12;
        }
      }
    };
    const mainHalfW = 0.16 + level * 0.06; // 外晕宽 0.16~0.22，中心亮丝自动收窄至 ~0.04 精细电弧
    const branchHalfW = 0.09 + level * 0.03;
    const amp = 0.95 + level * 0.55;
    let brCount = 0;
    for (let b = 0; b < mainBolts; b++) {
      const side = b % 2 === 0 ? -1 : 1;
      const y0 = yMin + Math.random() * (yMax - yMin) * 0.42;
      const y1 = Math.min(yMax, y0 + 5.5 + Math.random() * 8.5);
      const x0 = side * (rX * (0.76 + Math.random() * 0.34));
      const x1 = side * (rX * (0.72 + Math.random() * 0.38));
      const z0 = zMid + (Math.random() - 0.5) * 2.6;
      const z1 = zMid + (Math.random() - 0.5) * 2.6;
      fillFractal(ptsBuf, mainSegs, x0, y0, z0, x1, y1, z1, amp);
      emitStrip(ptsBuf, mainSegs, mainHalfW);
      // 采样中段锚点供支叉闪电长出
      const take = b === 0 ? 2 : 1;
      for (let t = 0; t < take && brCount < branchBolts; t++) {
        const pick = 4 + Math.floor(Math.random() * (mainSegs - 8));
        anchorPts[brCount * 4]     = ptsBuf[pick * 3];
        anchorPts[brCount * 4 + 1] = ptsBuf[pick * 3 + 1];
        anchorPts[brCount * 4 + 2] = ptsBuf[pick * 3 + 2];
        anchorPts[brCount * 4 + 3] = side;
        brCount++;
      }
    }
    for (let k = 0; k < branchBolts; k++) {
      const ax = anchorPts[k * 4], ay = anchorPts[k * 4 + 1], az = anchorPts[k * 4 + 2], side = anchorPts[k * 4 + 3] || 1;
      const bx = ax + side * (0.7 + Math.random() * 1.4);
      const by = ay + (Math.random() - 0.25) * 3.2;
      const bz = az + (Math.random() - 0.5) * 1.9;
      fillFractal(brPtsBuf, branchSegs, ax, ay, az, bx, by, bz, amp * 0.55);
      emitStrip(brPtsBuf, branchSegs, branchHalfW);
    }
    geo.attributes.position.needsUpdate = true;
    geo.attributes.uv.needsUpdate = true;
  }
}
