import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

/**
 * 公开仓库现成资产（Kenney CC0）加载器。
 * 来源：
 *   Kenney Starter-Kit-City-Builder  → 建筑 / 路面 / 树 / 喷泉
 *   Kenney Starter-Kit-3D-Platformer → 角色（带 idle/walk/jump 动画）
 *   Kenney Starter-Kit-FPS           → 平台 / 矮墙 / 飞行敌人
 * 全部 CC0，可直接分发。
 */
// 仅加载运行时实际使用的角色模型（优先 Soldier.glb，失败时才回落 character.glb），
// 避免启动时把 16 个未使用的 Kenney 场景 GLB 全部读入内存与显存。
let cachePromise = null;

export function loadKit(base = './assets/kit/') {
  if (cachePromise) return cachePromise;
  const loader = new GLTFLoader();
  const loadOne = (name) => new Promise((resolve) => {
    loader.load(
      `${base}${name}.glb`,
      (gltf) => resolve(gltf),
      undefined,
      () => resolve(null)
    );
  });
  cachePromise = loadOne('Soldier').then(async (soldier) => {
    const kit = { Soldier: soldier };
    if (!soldier) kit.character = await loadOne('character');
    return kit;
  }).catch(() => ({}));
  return cachePromise;
}

/** 克隆一个 kit 模型（静态模型直接 clone；带骨骼的用 SkeletonUtils 由调用方处理） */
export function cloneNoneSkeletal(gltf) {
  return gltf && gltf.scene ? gltf.scene.clone(true) : null;
}

/**
 * 把模型按目标包围尺寸缩放并底部对齐到 (x,y,z)
 */
export function fitTo(model, x, y, z, w, h, d, rotY = 0) {
  if (!model) return null;
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  const s = Math.min(
    w / Math.max(size.x, 0.001),
    h / Math.max(size.y, 0.001),
    d / Math.max(size.z, 0.001)
  );
  model.scale.setScalar(s);
  const b2 = new THREE.Box3().setFromObject(model);
  const c = b2.getCenter(new THREE.Vector3());
  model.position.set(x - c.x, y - b2.min.y, z - c.z);
  model.rotation.y = rotY;
  model.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
      if (o.material) o.material.envMapIntensity = 0.6;
    }
  });
  return model;
}
