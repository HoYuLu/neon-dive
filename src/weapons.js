import * as THREE from 'three';
import { WEAPONS, MOVE, MELEE } from './config.js';
import { BAT_COLORS } from './settings.js';
import {
  RECOIL_PATTERNS, recoilDeltaAt, DEG_PER_UNIT, springAt,
} from './data/recoil-patterns.js';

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
function emitShot(origin, dir, wpnId) {
  if (!SHOT_HOOK) return;
  try {
    SHOT_HOOK(
      [origin.x, origin.y, origin.z],
      [dir.x, dir.y, dir.z],
      String(wpnId || 'ar'),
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
      hip: [ 0.90, [ -0.038, -0.25, -0.439 ], [ -90, 180, 0 ] ],
      ads: [ 1.45, [ -0.291, -0.376, -0.635 ], [ -88.8, -180, 0 ] ],
    },
    smg: {
      // Nemesis 构图（2026-12-08 用户 tune.html 标定）
      hip: [ 0.90, [ -0.038, -0.25, -0.526 ], [ -90, 180, 0 ] ],
      ads: [ 1.32, [ -0.264, -0.312, -0.541 ], [ -98.4, -180, 0 ] ],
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
    this.current = 'ar';
    this.def = WEAPONS.ar;
    this.meleeChoice = 'knife';
    this.batColor = 'original';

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
    this.projectileGeo = new THREE.CylinderGeometry(0.023, 0.011, 1, 5, 1, true);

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
    this.ammoState = {
      ar:  { mag: WEAPONS.ar.mag, magOut: false },
      smg: { mag: WEAPONS.smg.mag, magOut: false },
      shotgun: { mag: WEAPONS.shotgun.mag, magOut: false },
      sniper: { mag: WEAPONS.sniper.mag, magOut: false },
      laser: { mag: WEAPONS.laser.mag, magOut: false },
    };
    this.holsterTimer = { ar: 0, smg: 0, shotgun: 0, sniper: 0, laser: 0 };     // 未使用时自动装填计时
    this.loadout = ['ar', 'smg'];
    this.reactiveTier = 0;
    this.killStreak = 0;
    this.emissiveMats = [];
    // 击杀反应贴图（Apex reactivity：main → rt01 → rt02 越杀越亮）
    const texLoader = new THREE.TextureLoader();
    this.tierTextures = [0, 1, 2].map((i) => {
      const t = texLoader.load(`./assets/tex/r99_ilm_${i}.png`);
      t.colorSpace = THREE.SRGBColorSpace;
      return t;
    });
    this.models = {
      ar: buildViewModel('rifle'),
      smg: buildViewModel('smg'),
      shotgun: buildViewModel('shotgun'),
      sniper: buildViewModel('rifle'),   // 解包模型未就位时的占位（CS 式开镜会隐藏视图模型）
      laser: buildViewModel('rifle'),    // 激光枪占位
    };
    this.viewModelRoot.scale.setScalar(0.62);
    this.viewModelRoot.add(this.models.ar, this.models.smg, this.models.shotgun, this.models.sniper, this.models.laser);
    // 枪模独占 layer 1：场景霓虹灯（layer 0）不会照亮它，避免近景过曝
    this.viewModelRoot.traverse((o) => o.layers.set(1));
    this.camera.layers.enable(1);
    this.models.smg.visible = false;
    this.models.shotgun.visible = false;
    this.models.sniper.visible = false;
    this.models.laser.visible = false;
    this.currentModel = this.models.ar;

    // 枪模专属三点光：主光 / 品红轮廓光 / 底部补光
    const keyLight = new THREE.DirectionalLight(0xf2f7ff, 54);
    keyLight.position.set(0.7, 1.0, 0.8);
    const rimLight = new THREE.DirectionalLight(0x8f9dff, 2.2);
    rimLight.position.set(-0.9, 0.15, -0.5);
    const bounceLight = new THREE.DirectionalLight(0x21e6ff, 13);
    bounceLight.position.set(0.3, -1.0, -0.3);
    const vmAmbient = new THREE.AmbientLight(0x9aa7bd, 0.5);
    this.vmScene.add(keyLight, rimLight, bounceLight, vmAmbient);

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

  /** 设置携带枪械：最多两把，自动去重；当前枪不在新配置里时切到第一把 */
  setLoadout(list) {
    const ids = Array.isArray(list)
      ? list.filter((id) => ALL_WEAPONS[id] && ALL_WEAPONS[id].kind !== 'melee' && this.models[id])
      : [];
    const uniq = [];
    for (const id of ids) {
      if (!uniq.includes(id)) uniq.push(id);
      if (uniq.length >= 2) break;
    }
    this.loadout = uniq.length ? uniq : ['ar'];
    if (this.def && this.def.kind !== 'melee' && !this.loadout.includes(this.current)) {
      this.equip(this.loadout[0]);
    }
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
    this.def = ALL_WEAPONS[id];
    const saved = this.ammoState[id] || { mag: this.def.mag, magOut: false };
    this.mag = this.def.kind === 'melee' ? 0 : saved.mag;
    this.magOut = this.def.kind !== 'melee' && this.segmentedReload ? !!saved.magOut : false;
    this.reloadMode = 'full';
    this.reserve = Infinity;
    // 切走时立刻收掉激光束和蓄力音
    this._laserCycle = false;
    this._laserOn = false;
    this._laserCharge = 0;
    this._laserFlash = 0;
    if (this.laserBeam) this.laserBeam.visible = false;
    this.audio.stopLaser?.();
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
    this.killStreak = 0;
    this.burstActive = false;
    this.burstLeft = 0;
    this.burstTimer = 0;
    this.burstLock = false;
    this._applyReactive(0);
    for (const k in this.models) this.models[k].visible = k === id;
    this.currentModel = this.models[id];
    // 只显示当前武器（模型加载时按当时的 current 设过 visible，切枪后要重设）
    for (const k of Object.keys(this.models)) {
      if (this.models[k]) this.models[k].visible = (k === this.current);
    }
    if (this.player) this.player.speedScale = (this.def.kind === 'melee') ? 1.16 : 1.0;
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

  resetReactive() {
    this.killStreak = 0;
    this.burstActive = false;
    this.burstLeft = 0;
    this.burstTimer = 0;
    this.burstLock = false;
    this._applyReactive(0);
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
    this.killStreak = Math.min(2, this.killStreak + 1);
    this._applyReactive(this.killStreak);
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
    const base = lerp(d.hipSpread, adsSpreadNow, this.adsT);
    this.bloom = Math.max(0, this.bloom - d.spreadRecover * dt);
    // PEACEKEEPER 开镜：扩散只随开镜收束变化，移动/跳跃/滑铲/连射都不把圈撑大
    if (d.kind === 'shotgun' && this.adsT > 0.01) {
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

  /** 主更新 */
  update(dt, input) {
    // 数字键切枪：main.js 把键位映射成 slotRequest，这里真正执行
    if (input && input.slotRequest) {
      const want = input.slotRequest;
      input.slotRequest = null;
      if (this.models && this.models[want]) {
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
      this.equip(want);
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
    // 关镜后保留上一次倍率，再次开镜/开火不自动回到第一段
    if (d.kind === 'shotgun' && this.adsInput && this.adsT > 0.5) {
      this.adsConverge = clamp(this.adsConverge + dt / Math.max(0.05, d.adsConvergeTime || 1), 0, 1);
    } else {
      this.adsConverge = 0;
    }
    const adsEase = this.adsT * this.adsT * (3 - 2 * this.adsT);
    // 开镜移速倍率（R99 0.9 / Nemesis 0.7 / Peacekeeper 0.8 / Kraber & Chargerifle 0.6）
    if (this.player) {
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
      this._updateLaser(dt, input);
    } else if (d.burst) {
      // 复仇女神：一次按下打满 N 连发
      // 按住 = 持续点按：打完一组自动接下一组（组间由 fireTimer 拉开节奏）
      if (input.fireHeld && canFire && !this.burstActive) {
        this.burstActive = true;
        this.burstLeft = d.burst;
        this.burstTimer = 0;
      }
      if (this.burstActive) {
        this.burstTimer -= dt;
        while (this.burstTimer <= 0 && this.burstLeft > 0 && this.mag > 0) {
          this._fire();
          this.burstLeft--;
          this.burstTimer += d.burstDelay;
        }
        if (this.burstLeft <= 0 || this.mag <= 0) { this.burstActive = false; this.burstTimer = 0; this.fireTimer = Math.max(this.fireTimer, d.burst ? 0.16 : 0); }
      }
    } else if (d.semi) {
      if (input.firePressed && canFire) this._fire();
    } else if (input.fireHeld && canFire) {
      this._fire();
    }
    if (!input.fireHeld) {
      this.burst = Math.max(0, this.burst - dt * 7);
    }

    // 未持有的枪：3 秒后自动补满。
    // 分段换弹只影响“当前枪”的拔匣/插匣节奏；切到别的武器后，
    // 后备自动装填照常生效，并清掉拔匣标记，避免弹匣一直空着。
    for (const id of ['ar', 'smg', 'shotgun', 'sniper', 'laser']) {
      if (id === this.current) { this.holsterTimer[id] = 0; continue; }
      this.holsterTimer[id] += dt;
      const st = this.ammoState[id];
      const max = ALL_WEAPONS[id].mag || 0;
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
      this.hud.setCrosshair(this.current, adsEase > 0.5);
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
    }
  }

  _fire() {
    if (this.def.kind === 'melee') { this.stopInspect(); this._meleeAttack(); return; }
    const d = this.def;
    // 先刷新相机矩阵：腰射曳光要把 vmScene（相机空间）坐标转到世界
    this.camera.updateMatrixWorld(true);
    const sightOrigin = this.adsT > 0.5 ? this._sightWorld() : this._opticWorld();
    if (this.current === 'shotgun') {
      // 每次开火绕本地 rx 负方向转一整圈；开镜开火会强制先回腰射，转完若仍按住 ADS 再自动开镜
      this.shotgunSpin = { t: 0, dur: 0.38 };
      if (this.adsT > 0.5) {
        this.adsT = 0;
        this.adsInput = false;
      }
    }
    this.fireTimer = d.burst ? d.burstDelay : 60 / (d.rpm || 600);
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

    // ---- 后坐力 ----
    this.burst = Math.min(this.burst + 1, 14);
    const burstScale = 1 + Math.min(this.burst, 8) * 0.055;
    const adsScale = lerp(1, d.adsRecoilScale, this.adsT);
    // ms.top 原生逐发图案：按 recoilPattern 取每发固定偏移，弹道可复现
    const pat = RECOIL_PATTERNS[d.recoilPattern || ''];
    let adsBoostNow = 1;
    if (pat) {
      const idx = Math.max(0, this._recoilIndex - 1);
      const step = recoilDeltaAt(pat, idx);
      // 开镜后坐力增益：默认 +45%，可按枪覆盖（d.adsRecoilGain）。
      // （按比值的话腰射弹簧很软的枪会被放大过头：Nemesis 40→115 是 2.9 倍，
      //   实测 20 发腰射 24.7°/开镜 71°，明显不符合「只大一点」。）
      // 目前 R-99 / Nemesis 均未覆盖，走默认 0.45；开镜抖动由 springAds 收敛。
      const ADS_RECOIL_GAIN = d.adsRecoilGain ?? 0.45;
      adsBoostNow = 1 + ADS_RECOIL_GAIN * this.adsT;
      const vMul = Math.abs(pat.multiplier) * adsBoostNow;
      const yMul = pat.multiplier * adsBoostNow;
      this.recoilPitch += Math.abs(step.dy) * DEG_PER_UNIT * vMul * DEG;
      this.recoilYaw += step.dx * DEG_PER_UNIT * yMul * DEG;
    } else {
      const v = d.recoilVert * burstScale * adsScale * (0.82 + Math.random() * 0.36);
      const h = d.recoilHoriz * adsScale * (Math.random() * 2 - 1);
      this.recoilPitch += v * DEG;
      this.recoilYaw += h * DEG;
    }
    this.kickVel -= 0;   // 枪身不抖
    // 后坐力 = 视角上抬（Apex 式：准心上跳，枪模不动）
    // 有原生图案时与图案走同一套倍率，不再对开镜打折（原生 viewkick_scale 两套都是 1）。
    const pitchUp = window.__norecoil ? 0
      : (pat ? Math.abs(pat.multiplier) * adsBoostNow : (d.recoilVert || 1.0) * (this.adsT > 0.5 ? 0.55 : 1.0)) * 0.0125;
    this.player.pitch += pitchUp;
    this.bloom = Math.min(d.spreadMax, this.bloom + d.spreadPerShot);

    // ---- 弹道 ----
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

    emitShot(origin, dir, this.current);   // 联机：交给服务端做完整弹丸模拟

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
      if (res) this.magDamage += res.dmg;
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
    this.glowPanels = model.userData.glowPanels || [];
    this.glowLight = model.userData.glowLight || null;
    if (!this.glowPanels.length) {
      const bodyMesh = (() => {
        let found = null;
        model.traverse((o) => {
          if (!found && o.isMesh) {
            const nm = (o.material && o.material.name) || '';
            if (/body_/i.test(nm)) found = o;
          }
        });
        return found;
      })();
      const bb = bodyMesh ? new THREE.Box3().setFromObject(bodyMesh) : new THREE.Box3().setFromObject(model);
      const sz = bb.getSize(new THREE.Vector3());
      const c = bb.getCenter(new THREE.Vector3());
      for (const side of [-1, 1]) {
        const panel = new THREE.Mesh(
          new THREE.PlaneGeometry(sz.z * 0.46, sz.y * 0.5),
          new THREE.MeshBasicMaterial({
            color: 0x6fd8ff, transparent: true, opacity: 0,
            blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
            depthWrite: false, depthTest: false,
          })
        );
        panel.position.set(c.x + side * sz.x * 0.5, c.y, c.z);
        panel.rotation.y = side * Math.PI / 2;
        panel.visible = false;
        model.add(panel);
        this.glowPanels.push(panel);
      }
      const glow = new THREE.PointLight(0x4fc8ff, 0, 0.001, 2);   // 0 距离 = 不可见
      glow.position.set(c.x, c.y, c.z);
      model.add(glow);
      this.glowLight = glow;
      model.userData.glowPanels = this.glowPanels;
      model.userData.glowLight = this.glowLight;
    }

    this.sightRoots[id] = this.adsSightRoot;
    this.sightRoots[id + '_mats'] = this.emissiveMats;
    this._applyReactive(this.reactiveTier);
    model.rotation.copy(savedRot);
    model.position.z = savedZ;
    // 恢复 root 姿态
    this.viewModelRoot.position.copy(rootPos);
    this.viewModelRoot.rotation.copy(rootRot);
    this.viewModelRoot.scale.copy(rootScale);
    this.viewModelRoot.updateMatrixWorld(true);
    model.updateMatrixWorld(true);
  }

  /** 击杀反应：切换自发光贴图 + 亮度 */
  _applyReactive(tier) {
    this.reactiveTier = tier = Math.max(0, Math.min(2, tier));
    // 传家宝不吃 R-99 的反应皮肤（会把刀身/球棒染成一片白）
    if (this.def && this.def.kind === 'melee') return;
    if (!this.tierTextures || !this.emissiveMats.length) return;
    const boost = [1.0, 2.6, 4.2][tier];
    for (const m of this.emissiveMats) {
      m.emissiveMap = this.tierTextures[tier];
      m.emissive = new THREE.Color(0x5fd8ff);
      m.emissiveIntensity = boost;
      m.needsUpdate = true;
    }
    // 侧壳张开 + 蓝光
    const k = [0, 0.55, 1][tier];
    if (this.glowPanels) {
      this.glowPanels.forEach((panel, i) => {
        const side = i === 0 ? -1 : 1;
        panel.visible = false;   // 侧壳发光板停用（会漂在模型外）
        panel.material.opacity = k * 0.95;
        panel.position.x += 0;                       // 位置在构建时已定
        panel.rotation.z = 0;
        // 向外张开：沿 x 方向偏移 + 轻微倾斜
        const base = panel.userData.baseX ?? (panel.userData.baseX = panel.position.x);
        panel.position.x = base + side * k * 0.06;
        panel.rotation.y = (side * Math.PI) / 2 - side * k * 0.35;
      });
    }
    if (this.glowLight) this.glowLight.intensity = k * 5.0;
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

  /** 设置里选传家宝：切换近战槽的模型；正在持刀时立即换 */
  setMeleeChoice(id) {
    if (!ALL_WEAPONS[id] || ALL_WEAPONS[id].kind !== 'melee') return;
    this.meleeChoice = id;
    if (this.def && this.def.kind === 'melee' && this.current !== id && this.models[id]) {
      this.equip(id);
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
    const radius = 0.008 * (energy ? 1.6 : 1.0);
    slot.geo = new THREE.TubeGeometry(path, 20, radius, 4, false);
    slot.mesh.geometry = slot.geo;
    slot.mesh.position.set(0, 0, 0);
    slot.mesh.quaternion.identity();
    slot.mesh.scale.set(1, 1, 1);
    slot.mesh.visible = true;
    slot.mesh.material.color.setHex(energy ? 0x9b7bff : 0xffd982);
    slot.mesh.material.opacity = energy ? 0.8 : 0.75;
    slot.a = a.clone();
    slot.mid = mid.clone();
    slot.b = b.clone();
    slot.total = energy ? 0.14 : 0.11;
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
      color: color ?? d.tracerColor ?? 0xffd982,
      transparent: true, opacity: 0.9,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    const mesh = new THREE.Mesh(this.projectileGeo, mat);
    mesh.frustumCulled = false;
    this.scene.add(mesh);
    const p = {
      pos: origin.clone(), prev: origin.clone(), vel: dir.clone().multiplyScalar(speed),
      targetDist: dist, traveled: 0, gravity, speed, def: d,
      visualOnly, group, mesh, life: 2.4,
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
    const len = 2.0;
    p.mesh.position.copy(p.pos).addScaledVector(dir, -len * 0.5);
    p.mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    p.mesh.scale.set(1, len, 1);
    p.mesh.material.opacity = p.visualOnly ? 0.9 : 0.82;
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
        p.pos.add(step);
        p.traveled += dist;
        this._updateProjectileMesh(p);
        if (p.traveled >= p.targetDist) this._removeProjectile(i);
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
    this._applyProjectileDamage(enemy, dmg, head, point);
  }

  _applyProjectileDamage(enemy, dmg, head, point) {
    const res = enemy.takeDamage(dmg, head, point);
    if (!res) return;
    this.magDamage += res.dmg;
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

    // 换弹动作
    let reloadRot = 0, reloadY = 0, reloadZ = 0;
    if (this.reloading > 0) {
      const t = 1 - this.reloading / this.reloadTotal;
      const curve = Math.sin(Math.min(1, t * 1.05) * Math.PI);
      reloadRot = 0;
      reloadY = (this.reloadMode === 'insert' ? -0.02 : -0.035) * curve;
      reloadZ = 0;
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
    const ADS_SCALE = POSE.ads[0];
    const ADS_POS   = POSE.ads[1];
    const ADS_ROT   = [ POSE.ads[2][0] * D, POSE.ads[2][1] * D, POSE.ads[2][2] * D ];
    const T = this._tune;
    const TH = this._tuneHip;
    const hipScale = TH ? TH.scale : HIP_SCALE;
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
        // 腰射：优先用调参的 hip 旋转
        if (TH && TH.rot) m.rotation.set(TH.rot[0], TH.rot[1], TH.rot[2]);
        else m.rotation.set(HIP_ROT[0], HIP_ROT[1], HIP_ROT[2]);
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

    // FOV：基础(含速度) → ADS（狙击枪第二段镜更窄）
    const zoom2 = this.def.adsFov2 != null && this.scopeZoom === 1;
    const adsFov = zoom2 ? (this.def.adsFov2 ?? 10) : this.def.adsFov;
    const fov = lerp(this.player.fov, adsFov, adsEase);
    this.camera.fov = fov;
    this.camera.updateProjectionMatrix();
    if (this.vmCamera) {
      this.vmCamera.fov = lerp(72, 68, adsEase);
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
    this[cache] = new THREE.MeshStandardMaterial({
      map: col,
      normalMap: nml,
      normalScale: new THREE.Vector2(1, -1),
      // Apex 的 ILM 贴图不是标准发光遮罩：整张偏青蓝（knife_ilm 平均 RGB 9,45,63），
      // 当 emissiveMap + 纯白 emissive + 0.9 强度用会整刀泛白。
      // 传家宝不需要自发光，这里彻底关掉，也不再加载 ilm。
      emissive: new THREE.Color(0x000000),
      emissiveIntensity: 0,
      color: 0xffffff,
      // 金属度/环境反射别调高：col 贴图是暗红棕 (46,41,39)，
      // metalness 0.45 + envMap 会大量反射蓝天，把刀染成青绿色。
      roughness: 0.62,
      metalness: 0.25,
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
      metalness: 0.62,
      side: THREE.FrontSide,
      envMapIntensity: 0.36,
    });
    return this._opticMat;
  }

  /** PEACEKEEPER：把枪身/顶轨按瞄具前方切成前后两段，换弹时前半段绕 rx 负方向转 90° */
  _splitShotgunBody(root) {
    if (!root) return;
    let body = null;
    let rearSight = null;
    let hcog = null;
    root.traverse((o) => {
      if (!o.isMesh || o.isSkinnedMesh) return;
      const nm = `${o.name || ''} ${(o.material && o.material.name) || ''}`;
      if (!body && /body_0/i.test(nm) && !/sight|clip/i.test(nm)) body = o;
      if (!rearSight && /sight_rear/i.test(nm)) rearSight = o;
      if (!hcog && /sight_hcog_og_1/i.test(nm)) hcog = o;
    });
    const sources = [body, rearSight].filter(Boolean);
    if (!sources.length) return;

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
        const cy = (pos.getY(a) + pos.getY(b) + pos.getY(c)) / 3;
        // 枪身以侧面圆环为界；顶轨以 HCOG 前方为界
        (cy > cutY ? frontIdx : rearIdx).push(a, b, c);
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
          } else if (/sight_(?:hcog|front|rear)|hcog|holo|acog|reflex|optic/i.test(nm) && id !== 'sniper') {
            o.material = this._opticMaterial();
            if (src && src.dispose) src.dispose();
          } else {
            const mat = new THREE.MeshStandardMaterial({
              map: src && src.map ? src.map : null,
              color: (id === 'shotgun' || id === 'sniper') ? 0xffffff : 0x5b6678,
              roughness: 0.52,
              metalness: 0.55,
              side: THREE.FrontSide,
              envMapIntensity: 0.26,
            });
            if (mat.map) mat.map.colorSpace = THREE.SRGBColorSpace;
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
    root.scale.setScalar(1);
    root.updateMatrixWorld(true);
    const boxN = new THREE.Box3().setFromObject(root);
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
    const box2 = new THREE.Box3().setFromObject(root);
    const centerWorld = box2.getCenter(new THREE.Vector3());          // 含 scale 的父空间坐标
    const centerLocal = centerWorld.clone().divideScalar(root.scale.x || 1);  // 模型自身尺度下的中心
    model.traverse((o) => {
      if (o.isMesh && o.geometry) {
        // 刀刃边缘消失：蒙皮/大模型的包围球不可信，关掉视锥剔除
        o.frustumCulled = false;
        // SkinnedMesh 的顶点被骨骼矩阵驱动，平移 geometry 会破坏绑定 → 只居中非蒙皮网格
        if (!o.isSkinnedMesh) {
          o.geometry.translate(-centerLocal.x, -centerLocal.y, -centerLocal.z);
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

    if (id === 'shotgun') {
      try {
        this._splitShotgunBody(root);
      } catch (err) {
        console.error('[shotgun-split]', err && (err.stack || err.message));
      }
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
      old.traverse((o) => {
        if (o.isMesh) {
          o.geometry?.dispose?.();
          o.material?.dispose?.();
        }
      });
    }
    this.muzzleOffset = new THREE.Vector3(0.19, -0.17, -0.95);
    this.models[id] = root;
    this._unpackedMode = true;
    if (id === this.current) {
      this.currentModel = root;
      this.viewModelRoot.visible = !this._scopeHidden;   // 解包模型就位，显示视图模型（开镜中保持隐藏）
      // 如果切刀时模型还没加载完，等它就位再补播切刀动作（否则会直接弹出）
      if (this.def && this.def.kind === 'melee' && !this.meleeDraw && !this.meleeMove) {
        this._startMeleeDraw();
      }
    }
    return true;
  }
}
