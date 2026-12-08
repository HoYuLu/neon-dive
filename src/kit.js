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
const FILES = [
  'building-small-a', 'building-small-b', 'building-small-c', 'building-small-d', 'building-garage',
  'road-straight', 'road-straight-lightposts', 'road-intersection', 'road-corner',
  'pavement', 'pavement-fountain', 'grass-trees', 'grass-trees-tall',
  'character', 'enemy-flying', 'platform-large', 'wall-low', 'Soldier',
];

let cachePromise = null;

export function loadKit(base = './assets/kit/') {
  if (cachePromise) return cachePromise;
  const loader = new GLTFLoader();
  cachePromise = Promise.all(
    FILES.map((name) => new Promise((resolve) => {
      loader.load(
        `${base}${name}.glb`,
        (gltf) => resolve([name, gltf]),
        undefined,
        () => resolve([name, null])
      );
    }))
  ).then((pairs) => {
    const kit = {};
    for (const [name, gltf] of pairs) kit[name] = gltf;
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
