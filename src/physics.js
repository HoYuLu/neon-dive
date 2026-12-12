// AABB 物理世界：碰撞盒、射线、侧面贴墙探测（跑墙用）
import * as THREE from 'three';
import { acceleratedRaycast, computeBoundsTree } from '../vendor/three-mesh-bvh.module.js';

// 网格射线加速：没有 boundsTree 的模型自动回退到原始 raycast
THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
THREE.Mesh.prototype.raycast = acceleratedRaycast;

const GRID_CELL = 12;
const INV_GRID_CELL = 1 / GRID_CELL;
const GRID_OFF = 4096;
const GRID_STRIDE = 8192;

export class PhysicsWorld {
  constructor() {
    /** @type {Array<{min:number[],max:number[],tag:string,material?:string}>} */
    this.boxes = [];
    /** @type {THREE.Mesh[]} */
    this.meshColliders = [];
    /** @type {null|{x0:number,z0:number,cell:number,nx:number,nz:number,data:number[]}} */
    this.heightfield = null;
    this.legacy = false;   // 地图二（原自制 AABB 地图）关闭新平整碰撞/推挤
    this.stepUp = 0.42;
    this.layerSwitchY = 0.8;   // 高层/低层切换阈值（桥面/桥下），不要复用 stepUp
    this.wrap = null;
    this._raycaster = new THREE.Raycaster();
    this._raycaster.firstHitOnly = true;
    this._rayOrigin = new THREE.Vector3();
    this._rayDir = new THREE.Vector3();
    this._hitNormal = new THREE.Vector3();
    this._normalMatrix = new THREE.Matrix3();
    this._boxVersion = 0;
    this._nonMapBoxes = [];
    this._nonMapVersion = -1;
    // 2D XZ 均匀空间网格索引：将 300~600 盒的 O(N) 线性扫描降至 O(局部邻近盒)
    this._grid = new Map();
    this._largeBoxes = [];
    this._gridVersion = -1;
    this._qStamp = 0;
    this._tmpQuery = [];
  }

  _ensureGrid() {
    if (this._gridVersion === this._boxVersion) return;
    this._gridVersion = this._boxVersion;
    this._grid.clear();
    this._largeBoxes.length = 0;
    for (let i = 0; i < this.boxes.length; i++) {
      const b = this.boxes[i];
      const cx0 = Math.floor(b.min[0] * INV_GRID_CELL);
      const cx1 = Math.floor(b.max[0] * INV_GRID_CELL);
      const cz0 = Math.floor(b.min[2] * INV_GRID_CELL);
      const cz1 = Math.floor(b.max[2] * INV_GRID_CELL);
      if ((cx1 - cx0 + 1) * (cz1 - cz0 + 1) > 16) {
        this._largeBoxes.push(b);
      } else {
        for (let cx = cx0; cx <= cx1; cx++) {
          const row = (cx + GRID_OFF) * GRID_STRIDE + GRID_OFF;
          for (let cz = cz0; cz <= cz1; cz++) {
            const k = row + cz;
            let cell = this._grid.get(k);
            if (!cell) { cell = []; this._grid.set(k, cell); }
            cell.push(b);
          }
        }
      }
    }
  }

  /** 按 XZ 包围矩形查询候选碰撞盒（零临时 Set 分配，结果等价全表过滤） */
  queryXZ(minX, minZ, maxX, maxZ, out = []) {
    this._ensureGrid();
    out.length = 0;
    const stamp = ++this._qStamp;
    const large = this._largeBoxes;
    for (let i = 0; i < large.length; i++) {
      const b = large[i];
      if (maxX >= b.min[0] && minX <= b.max[0] && maxZ >= b.min[2] && minZ <= b.max[2]) {
        b._qStamp = stamp;
        out.push(b);
      }
    }
    const cx0 = Math.floor(minX * INV_GRID_CELL);
    const cx1 = Math.floor(maxX * INV_GRID_CELL);
    const cz0 = Math.floor(minZ * INV_GRID_CELL);
    const cz1 = Math.floor(maxZ * INV_GRID_CELL);
    const grid = this._grid;
    for (let cx = cx0; cx <= cx1; cx++) {
      const row = (cx + GRID_OFF) * GRID_STRIDE + GRID_OFF;
      for (let cz = cz0; cz <= cz1; cz++) {
        const cell = grid.get(row + cz);
        if (!cell) continue;
        for (let i = 0; i < cell.length; i++) {
          const b = cell[i];
          if (b._qStamp === stamp) continue;
          b._qStamp = stamp;
          if (maxX >= b.min[0] && minX <= b.max[0] && maxZ >= b.min[2] && minZ <= b.max[2]) {
            out.push(b);
          }
        }
      }
    }
    return out;
  }

  /** 以中心+尺寸添加碰撞盒 */
  addBox(cx, cy, cz, sx, sy, sz, tag = 'solid', material = 'concrete') {
    const b = {
      min: [cx - sx / 2, cy - sy / 2, cz - sz / 2],
      max: [cx + sx / 2, cy + sy / 2, cz + sz / 2],
      tag,
      material,
    };
    this.boxes.push(b);
    this._boxVersion++;
    return b;
  }

  addBoxMinMax(min, max, tag = 'solid', material = 'concrete') {
    const b = { min: min.slice(), max: max.slice(), tag, material };
    this.boxes.push(b);
    this._boxVersion++;
    return b;
  }

  /** 注册静态地图网格：射线直接打三角面，避免 AABB 空气墙 */
  addMeshCollider(mesh) {
    if (!mesh || !mesh.isMesh) return;
    if (!mesh.geometry.boundsTree) mesh.geometry.computeBoundsTree();
    if (!this.meshColliders.includes(mesh)) this.meshColliders.push(mesh);
  }

  setHeightfield(hf) {
    this.heightfield = hf || null;
  }

  /**
   * 地图可行走高度；返回 null 表示该处没有地面数据。
   * 有 lowData（桥下/下沉层）时按当前脚高 fromY 选层：
   * 脚在高层附近 → 高层（桥面/坡道）；脚明显在高层下方 → 低层（桥下）。
   * 不传 fromY 时返回最高层，供出生点/高度场采样使用。
   */
  groundHeightAt(x, z, fromY = Infinity) {
    const hf = this.heightfield;
    if (!hf) return null;
    const sample = (data) => {
      if (!data) return null;
      const fx = (x - hf.x0) / hf.cell - 0.5;
      const fz = (z - hf.z0) / hf.cell - 0.5;
      if (fx < -1 || fz < -1 || fx > hf.nx || fz > hf.nz) return null;
      const ix = Math.floor(fx);
      const iz = Math.floor(fz);
      const tx = fx - ix;
      const tz = fz - iz;
      let sum = 0;
      let wsum = 0;
      for (let dz = 0; dz <= 1; dz++) {
        for (let dx = 0; dx <= 1; dx++) {
          const gx = ix + dx;
          const gz = iz + dz;
          if (gx < 0 || gz < 0 || gx >= hf.nx || gz >= hf.nz) continue;
          const v = data[gz * hf.nx + gx];
          if (v <= -900) continue;
          const w = (dx ? tx : 1 - tx) * (dz ? tz : 1 - tz);
          sum += v * w;
          wsum += w;
        }
      }
      if (wsum > 0.08) return sum / wsum;
      // 边缘/斜角：退化为最近格
      const nx = Math.max(0, Math.min(hf.nx - 1, Math.round(fx)));
      const nz = Math.max(0, Math.min(hf.nz - 1, Math.round(fz)));
      const nv = data[nz * hf.nx + nx];
      return nv > -900 ? nv : null;
    };
    const high = sample(hf.data);
    if (high == null) return null;
    if (!hf.lowData) return high;
    const low = sample(hf.lowData);
    if (low == null || low <= -900) return high;
    const layerSwitch = this.layerSwitchY ?? 0.8;
    const chosen = (fromY === Infinity || fromY >= high - layerSwitch) ? high : low;
    return this._validateGroundLayer(x, z, chosen, low);
  }

  /**
   * 用可见网格验证所选地面层真的存在，防止高度场在桥下/坑洞/缺失地块
   * 把玩家吸在半空。从所选层上方 1.2m 向下打射线；真实地面低 0.9m
   * 以上就返回真实高度，桥面/屋顶有真实网格时仍保留原层。
   */
  _validateGroundLayer(x, z, chosen, low) {
    if (!this.meshColliders || !this.meshColliders.length) return chosen;
    const from = chosen + 1.2;
    const bottom = (low != null && low > -900) ? Math.min(low, chosen) : chosen - 8;
    const to = bottom - 1.5;
    const maxDist = from - to;
    if (maxDist < 0.5) return chosen;
    const hit = this.raycast([x, from, z], [0, -1, 0], maxDist, 'map');
    if (!hit || !hit.mesh) return chosen;
    if (!hit.normal || hit.normal[1] < 0.45) return chosen;   // 墙/斜边不算地面
    const gy = from - hit.t;
    if (Math.abs(gy - chosen) <= 0.9) return chosen;
    if (gy < chosen - 0.9) return gy;   // 真实地面更低：踩真实地面，别悬空
    return chosen;                      // 命中头顶/悬挂物：忽略
  }

  /** 环形地图：越过边界后把位置折回另一侧（世界本身按周期平铺） */
  wrapPosition(pos) {
    const w = this.wrap;
    if (!w || !pos) return false;
    let wrapped = false;
    while (pos.x >= w.maxX) { pos.x -= w.sizeX; wrapped = true; }
    while (pos.x < w.minX) { pos.x += w.sizeX; wrapped = true; }
    while (pos.z >= w.maxZ) { pos.z -= w.sizeZ; wrapped = true; }
    while (pos.z < w.minZ) { pos.z += w.sizeZ; wrapped = true; }
    return wrapped;
  }

  /** 环形地图上的最短平面距离（跨越边界时取另一侧更近） */
  periodicDistance(ax, az, bx, bz) {
    let dx = Math.abs(ax - bx);
    let dz = Math.abs(az - bz);
    const w = this.wrap;
    if (w) {
      dx = Math.min(dx, w.sizeX - dx);
      dz = Math.min(dz, w.sizeZ - dz);
    }
    return Math.hypot(dx, dz);
  }

  static overlaps(min, max, b) {
    return (
      min[0] < b.max[0] && max[0] > b.min[0] &&
      min[1] < b.max[1] && max[1] > b.min[1] &&
      min[2] < b.max[2] && max[2] > b.min[2]
    );
  }

  query(min, max, out = []) {
    this._ensureGrid();
    out.length = 0;
    const stamp = ++this._qStamp;
    const large = this._largeBoxes;
    for (let i = 0; i < large.length; i++) {
      const b = large[i];
      b._qStamp = stamp;
      if (PhysicsWorld.overlaps(min, max, b)) out.push(b);
    }
    const cx0 = Math.floor(min[0] * INV_GRID_CELL);
    const cx1 = Math.floor(max[0] * INV_GRID_CELL);
    const cz0 = Math.floor(min[2] * INV_GRID_CELL);
    const cz1 = Math.floor(max[2] * INV_GRID_CELL);
    const grid = this._grid;
    for (let cx = cx0; cx <= cx1; cx++) {
      const row = (cx + GRID_OFF) * GRID_STRIDE + GRID_OFF;
      for (let cz = cz0; cz <= cz1; cz++) {
        const cell = grid.get(row + cz);
        if (!cell) continue;
        for (let i = 0; i < cell.length; i++) {
          const b = cell[i];
          if (b._qStamp === stamp) continue;
          b._qStamp = stamp;
          if (PhysicsWorld.overlaps(min, max, b)) out.push(b);
        }
      }
    }
    return out;
  }

  /**
   * 射线 vs 世界。有地图网格时，地图部分直接打三角面（tag='map' 的 AABB 不参与），
   * 纯 AABB 场景走 2D XZ 网格 DDA 步进（零中间数组分配，与全表扫描结果完全等价）。
   * @returns {{t:number, normal:number[], box:any, mesh?:THREE.Mesh}|null}
   */
  raycast(origin, dir, maxDist = 100, skipTag = null) {
    let ox, oy, oz, dx0, dy0, dz0;
    if (Array.isArray(origin)) { ox = origin[0]; oy = origin[1]; oz = origin[2]; }
    else if (origin) { ox = origin.x; oy = origin.y; oz = origin.z; }
    else { ox = oy = oz = 0; }
    if (Array.isArray(dir)) { dx0 = dir[0]; dy0 = dir[1]; dz0 = dir[2]; }
    else if (dir) { dx0 = dir.x; dy0 = dir.y; dz0 = dir.z; }
    else { dx0 = dy0 = dz0 = 0; }
    const dl = Math.hypot(dx0, dy0, dz0) || 1;
    const dx = dx0 / dl, dy = dy0 / dl, dz = dz0 / dl;
    const invX = Math.abs(dx) < 1e-9 ? 0 : 1 / dx;
    const invY = Math.abs(dy) < 1e-9 ? 0 : 1 / dy;
    const invZ = Math.abs(dz) < 1e-9 ? 0 : 1 / dz;
    const parX = invX === 0, parY = invY === 0, parZ = invZ === 0;

    let bestT = maxDist;
    let bestBox = null;
    let bestAxis = -1;
    let bestSign = 0;

    const testBox = (b) => {
      if (skipTag && b.tag === skipTag) return;
      const mn = b.min, mx = b.max;
      let tmin = 0, tmax = bestT, axis = -1, sign = 0;
      if (parX) { if (ox < mn[0] || ox > mx[0]) return; }
      else {
        let t1 = (mn[0] - ox) * invX, t2 = (mx[0] - ox) * invX, s = -1;
        if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; s = 1; }
        if (t1 > tmin) { tmin = t1; axis = 0; sign = s; }
        if (t2 < tmax) tmax = t2;
        if (tmin > tmax) return;
      }
      if (parY) { if (oy < mn[1] || oy > mx[1]) return; }
      else {
        let t1 = (mn[1] - oy) * invY, t2 = (mx[1] - oy) * invY, s = -1;
        if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; s = 1; }
        if (t1 > tmin) { tmin = t1; axis = 1; sign = s; }
        if (t2 < tmax) tmax = t2;
        if (tmin > tmax) return;
      }
      if (parZ) { if (oz < mn[2] || oz > mx[2]) return; }
      else {
        let t1 = (mn[2] - oz) * invZ, t2 = (mx[2] - oz) * invZ, s = -1;
        if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; s = 1; }
        if (t1 > tmin) { tmin = t1; axis = 2; sign = s; }
        if (t2 < tmax) tmax = t2;
        if (tmin > tmax) return;
      }
      if (axis >= 0 && tmin < bestT) {
        bestT = tmin;
        bestBox = b;
        bestAxis = axis;
        bestSign = sign;
      }
    };

    const skipMapBoxes = this.meshColliders.length > 0;
    if (skipMapBoxes) {
      if (this._nonMapVersion !== this._boxVersion) {
        this._nonMapBoxes = this.boxes.filter((b) => b.tag !== 'map');
        this._nonMapVersion = this._boxVersion;
      }
      const list = this._nonMapBoxes;
      for (let i = 0; i < list.length; i++) testBox(list[i]);
    } else {
      this._ensureGrid();
      const large = this._largeBoxes;
      for (let i = 0; i < large.length; i++) testBox(large[i]);
      const stamp = ++this._qStamp;
      let cx = Math.floor(ox * INV_GRID_CELL);
      let cz = Math.floor(oz * INV_GRID_CELL);
      const stepX = parX ? 0 : (dx > 0 ? 1 : -1);
      const stepZ = parZ ? 0 : (dz > 0 ? 1 : -1);
      const tDeltaX = stepX !== 0 ? Math.abs(GRID_CELL * invX) : Infinity;
      const tDeltaZ = stepZ !== 0 ? Math.abs(GRID_CELL * invZ) : Infinity;
      let tMaxX = stepX > 0 ? ((cx + 1) * GRID_CELL - ox) * invX
        : stepX < 0 ? (cx * GRID_CELL - ox) * invX : Infinity;
      let tMaxZ = stepZ > 0 ? ((cz + 1) * GRID_CELL - oz) * invZ
        : stepZ < 0 ? (cz * GRID_CELL - oz) * invZ : Infinity;
      const grid = this._grid;
      let tEnter = 0;
      while (tEnter <= bestT + 1e-6) {
        const cell = grid.get((cx + GRID_OFF) * GRID_STRIDE + GRID_OFF + cz);
        if (cell) {
          for (let i = 0; i < cell.length; i++) {
            const b = cell[i];
            if (b._qStamp === stamp) continue;
            b._qStamp = stamp;
            testBox(b);
          }
        }
        if (tMaxX < tMaxZ) {
          tEnter = tMaxX;
          tMaxX += tDeltaX;
          cx += stepX;
        } else {
          tEnter = tMaxZ;
          tMaxZ += tDeltaZ;
          cz += stepZ;
        }
      }
    }

    let best = null;
    if (bestBox) {
      const normal = [0, 0, 0];
      normal[bestAxis] = bestSign;
      best = { t: bestT, normal, box: bestBox };
    }

    if (this.meshColliders.length) {
      this._raycaster.set(
        this._rayOrigin.set(ox, oy, oz),
        this._rayDir.set(dx, dy, dz),
      );
      this._raycaster.near = 0;
      this._raycaster.far = bestT;
      const hits = this._raycaster.intersectObjects(this.meshColliders, false);
      if (hits.length) {
        const h = hits[0];
        if (h.distance < bestT) {
          let normal = [0, 1, 0];
          if (h.face) {
            this._normalMatrix.getNormalMatrix(h.object.matrixWorld);
            this._hitNormal.copy(h.face.normal).applyNormalMatrix(this._normalMatrix).normalize();
            normal = [this._hitNormal.x, this._hitNormal.y, this._hitNormal.z];
          }
          best = {
            t: h.distance,
            normal,
            box: null,
            mesh: h.object,
          };
        }
      }
    }
    return best;
  }

  /**
   * 侧面贴墙探测：返回 reach 内最近的竖直墙面。
   *
   * 优先打可见网格，而不是高度场生成的体素碰撞盒：
   * 斜墙/建筑边缘的 0.5m 体素盒会向墙外凸出 0.5~1.5m，贴到盒面会让跑墙
   * 看起来悬空，严重时盒面在可见墙内侧，镜头会卡进建筑。网格射线直接用
   * 可见墙面，斜墙用 16 个方向保证能在 reach 内命中。
   *
   * meshExtra：允许网格墙比 AABB reach 更远（玩家被凸出的体素盒挡在外面时，
   * 仍然能吸附到真正的墙面）。AABB 兜底仍只用 reach，避免隔空吸栏杆。
   *
   * @returns {null|{normal:number[], side:number, box:any, mesh?:any, dist:number}}
   */
  wallProbe(pos, height, radius, reach, meshExtra = 0) {
    const p = toVec(pos);
    let best = null;

    // 地图二（原自制 AABB 地图）：使用早期的纯 AABB 贴墙探测，不限制墙高上限。
    // 这样两侧 12m 玻璃幕墙走廊和楼体都能跑墙，且不触发地图一的平整推挤。
    // 跳过 floor / stair，并要求墙顶至少高出脚底胸肩高度，避免上楼梯起跳把前方台阶当墙弹飞。
    if (this.legacy) {
      const yMin = p[1] + Math.max(1.35, height * 0.78);
      const yMax = p[1] + height - 0.25;
      const span = radius + reach + 0.05;
      const nearby = this.queryXZ(p[0] - span, p[2] - span, p[0] + span, p[2] + span, this._tmpQuery);
      for (let i = 0; i < nearby.length; i++) {
        const b = nearby[i];
        if (b.max[1] < yMin || b.min[1] > yMax) continue;
        if (b.tag === 'floor' || b.tag === 'stair') continue;
        const inZ = p[2] + radius > b.min[2] && p[2] - radius < b.max[2];
        const inX = p[0] + radius > b.min[0] && p[0] - radius < b.max[0];
        if (inZ) {
          const dR = b.min[0] - (p[0] + radius);
          if (dR >= -0.02 && dR <= reach && (!best || dR < best.dist)) {
            best = { normal: [-1, 0, 0], side: 1, box: b, dist: dR };
          }
          const dL = (p[0] - radius) - b.max[0];
          if (dL >= -0.02 && dL <= reach && (!best || dL < best.dist)) {
            best = { normal: [1, 0, 0], side: -1, box: b, dist: dL };
          }
        }
        if (inX) {
          const dF = b.min[2] - (p[2] + radius);
          if (dF >= -0.02 && dF <= reach && (!best || dF < best.dist)) {
            best = { normal: [0, 0, -1], side: 1, box: b, dist: dF };
          }
          const dB = (p[2] - radius) - b.max[2];
          if (dB >= -0.02 && dB <= reach && (!best || dB < best.dist)) {
            best = { normal: [0, 0, 1], side: -1, box: b, dist: dB };
          }
        }
      }
      return best;
    }

    const y = p[1] + Math.min(1.0, Math.max(0.3, height * 0.55));
    const meshMax = reach + radius + Math.max(0, meshExtra);
    const RAYS = 16;
    for (let i = 0; i < RAYS; i++) {
      const a = (i / RAYS) * Math.PI * 2;
      const dx = Math.cos(a);
      const dz = Math.sin(a);
      const hit = this.raycast([p[0], y, p[2]], [dx, 0, dz], meshMax);
      if (!hit || !hit.mesh) continue;
      const hn = hit.normal;
      if (!hn || Math.abs(hn[1]) > 0.55) continue;   // 屋顶/斜坡/地面不算墙
      let nx = hn[0];
      let nz = hn[2];
      const len = Math.hypot(nx, nz);
      if (len < 0.15) continue;
      nx /= len;
      nz /= len;
      // 法线必须朝向玩家（与射线方向相反）
      let facing = nx * dx + nz * dz;
      if (facing > 0) { nx = -nx; nz = -nz; facing = -facing; }
      if (facing > -0.02) continue;
      // 斜着打中时，射线距离要换算成到墙平面的垂直距离
      const dist = Math.max(0.01, hit.t * -facing);
      if (dist > meshMax) continue;
      // side 用墙面法线判断（与旧 AABB 约定一致），不要用射线方向：
      // 斜墙上多条射线垂直距离相同，用射线会让镜头 roll 每帧乱翻。
      const comp = Math.abs(nx) >= Math.abs(nz) ? nx : nz;
      const side = comp < 0 ? 1 : -1;
      if (!best || dist < best.dist) {
        best = { normal: [nx, 0, nz], side, dist, mesh: hit.mesh, box: null };
      }
    }
    if (best) return best;

    // 兜底：只给足够高的矮墙/围栏用 AABB，跳过楼梯、低台阶与建筑内部大填充盒。
    const yMin = p[1] + Math.max(1.35, height * 0.78);
    const yMax = p[1] + height - 0.25;
    for (const b of this.boxes) {
      if (b.max[1] < yMin || b.min[1] > yMax) continue;
      if (b.tag === 'floor' || b.tag === 'stair') continue;
      if (b.max[1] - b.min[1] > 4) continue;
      const inZ = p[2] + radius > b.min[2] && p[2] - radius < b.max[2];
      const inX = p[0] + radius > b.min[0] && p[0] - radius < b.max[0];
      // +X 方向的墙
      if (inZ) {
        const dR = b.min[0] - (p[0] + radius);
        if (dR >= -0.02 && dR <= reach && (!best || dR < best.dist)) {
          best = { normal: [-1, 0, 0], side: 1, box: b, dist: dR };
        }
        const dL = (p[0] - radius) - b.max[0];
        if (dL >= -0.02 && dL <= reach && (!best || dL < best.dist)) {
          best = { normal: [1, 0, 0], side: -1, box: b, dist: dL };
        }
      }
      if (inX) {
        const dF = b.min[2] - (p[2] + radius);
        if (dF >= -0.02 && dF <= reach && (!best || dF < best.dist)) {
          best = { normal: [0, 0, -1], side: 1, box: b, dist: dF };
        }
        const dB = (p[2] - radius) - b.max[2];
        if (dB >= -0.02 && dB <= reach && (!best || dB < best.dist)) {
          best = { normal: [0, 0, 1], side: -1, box: b, dist: dB };
        }
      }
    }
    return best;
  }

  /**
   * 建筑外墙平整化碰撞：只在身体中段探测最近的一面可见墙，
   * 把玩家推回 radius 外；不做多高度/多面细节碰撞，墙统一按平面处理。
   * 底部穿行通道在身体高度没有墙面，因此不会被推挤封住。
   */
  meshWallPush(pos, radius, height) {
    if (!this.meshColliders || !this.meshColliders.length) return false;
    const probe = this.wallProbe(pos, height, radius, radius + 0.08, 0);
    if (!probe || !probe.mesh) return false;
    if (probe.dist >= radius) return false;
    const push = radius - probe.dist + 0.005;
    pos.x += probe.normal[0] * push;
    pos.z += probe.normal[2] * push;
    return true;
  }

  /**
   * 把玩家水平推出实心碰撞盒（只处理顶面高于脚底 minTopAbove 的盒子）。
   * 用于跑墙结束时离开体素凸出区，以及防止嵌入建筑填充盒后被
   * _moveAxis('y') 瞬移到盒顶（楼顶）。
   */
  pushOutOfBoxes(pos, radius, height, minTopAbove = 0, iterations = 4, prefer = null) {
    let moved = false;
    let chosen = null;   // 固定退出方向，避免相邻盒接缝处来回震荡
    for (let it = 0; it < iterations; it++) {
      const y0 = pos.y + 0.05;
      const y1 = pos.y + height - 0.05;
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      let any = false;
      const nearby = this.queryXZ(pos.x - radius, pos.z - radius, pos.x + radius, pos.z + radius, this._tmpQuery);
      for (let i = 0; i < nearby.length; i++) {
        const b = nearby[i];
        if (b.max[1] <= y0 || b.min[1] >= y1) continue;
        if (b.max[1] - pos.y < minTopAbove) continue;
        if (pos.x + radius <= b.min[0] + 1e-3 || pos.x - radius >= b.max[0] - 1e-3 ||
            pos.z + radius <= b.min[2] + 1e-3 || pos.z - radius >= b.max[2] - 1e-3) continue;
        any = true;
        if (b.min[0] < minX) minX = b.min[0];
        if (b.max[0] > maxX) maxX = b.max[0];
        if (b.min[2] < minZ) minZ = b.min[2];
        if (b.max[2] > maxZ) maxZ = b.max[2];
      }
      if (!any) break;
      // 用重叠盒的并集边界计算出口，避免两个相邻盒的接缝处来回震荡
      const opts = [
        { d: (minX - radius) - pos.x, ax: 0, sign: -1 },
        { d: (maxX + radius) - pos.x, ax: 0, sign: 1 },
        { d: (minZ - radius) - pos.z, ax: 2, sign: -1 },
        { d: (maxZ + radius) - pos.z, ax: 2, sign: 1 },
      ];
      if (!chosen) {
        let pick = null;
        if (prefer) {
          // 跑墙结束：优先沿墙面外法线方向退出，绝不往建筑内部推
          const preferAxis = Math.abs(prefer[0]) >= Math.abs(prefer[2]) ? 0 : 2;
          const wantSign = Math.sign(preferAxis === 0 ? prefer[0] : prefer[2]);
          for (const o of opts) {
            if (o.ax !== preferAxis || o.sign !== wantSign) continue;
            if (!pick || Math.abs(o.d) < Math.abs(pick.d)) pick = o;
          }
        }
        if (!pick) {
          pick = opts[0];
          for (const o of opts) if (Math.abs(o.d) < Math.abs(pick.d)) pick = o;
        }
        if (Math.abs(pick.d) < 0.001) break;
        chosen = { ax: pick.ax, sign: pick.sign };
      }
      const pick = opts.find((o) => o.ax === chosen.ax && o.sign === chosen.sign);
      if (!pick || Math.abs(pick.d) < 0.001) break;
      // 单次最多推 0.45m：把体素盒边缘的推出分摊到多帧，避免看起来像传送
      const step = Math.max(-0.45, Math.min(0.45, pick.d + Math.sign(pick.d) * 0.002));
      if (pick.ax === 0) pos.x += step;
      else pos.z += step;
      moved = true;
    }
    return moved;
  }

  /** 头顶空间检测（起身用） */
  hasHeadroom(pos, height, radius) {
    const p = toVec(pos);
    const min = [p[0] - radius, p[1] + 0.02, p[2] - radius];
    const max = [p[0] + radius, p[1] + height - 0.02, p[2] + radius];
    const nearby = this.queryXZ(min[0], min[2], max[0], max[2], this._tmpQuery);
    for (let i = 0; i < nearby.length; i++) if (PhysicsWorld.overlaps(min, max, nearby[i])) return false;
    return true;
  }
}

/** 数组 / Vector3 → [x,y,z] */
export function toVec(v) {
  if (Array.isArray(v)) return v;
  if (v && typeof v.x === 'number') return [v.x, v.y, v.z];
  return [0, 0, 0];
}

export function rayBox(origin, dir, min, max, maxT = Infinity) {
  const o = toVec(origin);
  const d = toVec(dir);
  const mn = toVec(min);
  const mx = toVec(max);
  let tmin = 0;
  let tmax = maxT;
  let axis = -1;
  let sign = 0;
  for (let i = 0; i < 3; i++) {
    const di = d[i];
    const oi = o[i];
    if (Math.abs(di) < 1e-9) {
      if (oi < mn[i] || oi > mx[i]) return null;
      continue;
    }
    const inv = 1 / di;
    let t1 = (mn[i] - oi) * inv;
    let t2 = (mx[i] - oi) * inv;
    let s = -1;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; s = 1; }
    if (t1 > tmin) { tmin = t1; axis = i; sign = s; }
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return null;
  }
  if (axis < 0) return null;
  const normal = [0, 0, 0];
  normal[axis] = sign;
  return { t: tmin, normal };
}

/**
 * 竖直圆柱射线检测（用于人物头部命中框）：底面中心 (cx,cz)，半径 radius，
 * y 范围 [yMin,yMax]。返回最近命中距离 t（起点在内部时为 0），未命中为 null。
 */
export function rayCylinderY(origin, dir, cx, cz, radius, yMin, yMax, maxT = Infinity) {
  const o = toVec(origin);
  const d0 = toVec(dir);
  const dl = Math.hypot(d0[0], d0[1], d0[2]) || 1;
  const dx = d0[0] / dl, dy = d0[1] / dl, dz = d0[2] / dl;
  const ox = o[0] - cx, oz = o[2] - cz;
  const a = dx * dx + dz * dz;
  let t0 = -Infinity, t1 = Infinity;
  if (a < 1e-9) {
    if (ox * ox + oz * oz > radius * radius) return null;
  } else {
    const b = 2 * (ox * dx + oz * dz);
    const c = ox * ox + oz * oz - radius * radius;
    const disc = b * b - 4 * a * c;
    if (disc < 0) return null;
    const sq = Math.sqrt(disc);
    t0 = (-b - sq) / (2 * a);
    t1 = (-b + sq) / (2 * a);
  }
  if (Math.abs(dy) < 1e-9) {
    if (o[1] < yMin || o[1] > yMax) return null;
  } else {
    let ty0 = (yMin - o[1]) / dy;
    let ty1 = (yMax - o[1]) / dy;
    if (ty0 > ty1) { const tmp = ty0; ty0 = ty1; ty1 = tmp; }
    t0 = Math.max(t0, ty0);
    t1 = Math.min(t1, ty1);
  }
  if (t0 > t1 || t1 < 0 || t0 > maxT) return null;
  return { t: Math.max(0, t0) };
}
