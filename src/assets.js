import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const TEX_KEYS = [
  'map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap',
  'emissiveMap', 'alphaMap', 'bumpMap', 'specularMap', 'envMap',
];

/** 递归释放任意 Object3D 的几何体、材质与贴图（供竞态丢弃的 GLTF 或卸载武器复用） */
export function disposeObject3D(root, skipTextures = null) {
  if (!root) return;
  const mats = new Set();
  const texs = new Set();
  root.traverse((o) => {
    if (o.geometry && typeof o.geometry.dispose === 'function') o.geometry.dispose();
    if (o.material) {
      if (Array.isArray(o.material)) o.material.forEach((m) => m && mats.add(m));
      else mats.add(o.material);
    }
  });
  for (const m of mats) {
    for (const k of TEX_KEYS) {
      const t = m[k];
      if (t && typeof t.dispose === 'function' && (!skipTextures || !skipTextures.has(t))) {
        texs.add(t);
      }
    }
    if (typeof m.dispose === 'function') m.dispose();
  }
  for (const t of texs) t.dispose();
}

/**
 * 解包资源接入层。
 * 约定：assets/manifest.json 存在且格式正确时，真实（解包）资产接管程序化资产；
 *       不存在时 demo 使用全程序化资源，完全不依赖外部文件。
 */
export async function loadAssetManifest(base = './assets/') {
  try {
    const res = await fetch(base + 'manifest.json', { cache: 'no-store' });
    if (!res.ok) return null;
    const json = await res.json();
    if (!json || typeof json !== 'object') return null;
    return { base, ...json };
  } catch {
    return null;
  }
}

function loadTexture(loader, url) {
  return new Promise((resolve) => {
    loader.load(
      url,
      (tex) => {
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
        tex.anisotropy = 4;
        resolve(tex);
      },
      undefined,
      () => resolve(null)
    );
  });
}

function loadGLTF(loader, url) {
  return new Promise((resolve) => {
    loader.load(url, (gltf) => resolve(gltf), undefined, () => resolve(null));
  });
}

/**
 * 应用解包资产。
 * 当传入 activeWeaponIds（例如当前携带的 2 主枪 + 1 近战）时，只按需加载这几把武器，
 * 避免随武器库扩充而启动全量预载撑爆内存/显存；未传时保持加载全部（向后兼容）。
 */
export async function applyUnpackedAssets({ manifest, world, weapons, audio, activeWeaponIds = null, onStatus }) {
  const applied = { textures: 0, models: 0, audio: 0, failed: [], skippedWeapons: 0 };
  if (!manifest) return applied;
  const base = manifest.base || './assets/';
  const url = (p) => (p.startsWith('http') || p.startsWith('./') || p.startsWith('/') ? p : base + p);

  const texLoader = new THREE.TextureLoader();
  const gltfLoader = new GLTFLoader();

  // ---- 贴图 ----
  if (manifest.textures) {
    const loaded = {};
    const entries = Object.entries(manifest.textures);
    for (const [key, p] of entries) {
      onStatus?.(`载入解包贴图 ${key}…`);
      const tex = await loadTexture(texLoader, url(p));
      if (tex) { loaded[key] = tex; applied.textures++; }
      else applied.failed.push(p);
    }
    if (Object.keys(loaded).length) world.applyUnpackedTextures(loaded);
  }

  // ---- 枪模 / 角色模型（按 activeWeaponIds 过滤，只并行加载当前携带的武器） ----
  if (manifest.models) {
    const wantSet = Array.isArray(activeWeaponIds) && activeWeaponIds.length
      ? new Set(activeWeaponIds)
      : null;
    const entries = [];
    for (const [key, p] of Object.entries(manifest.models)) {
      if (wantSet && key.startsWith('weapon_')) {
        const id = key.slice('weapon_'.length);
        if (!wantSet.has(id)) {
          applied.skippedWeapons++;
          continue;
        }
      }
      entries.push([key, p]);
    }
    if (entries.length) {
      onStatus?.(`按需载入 ${entries.length} 个解包模型…`);
      const loaded = await Promise.all(
        entries.map(async ([key, p]) => [key, p, await loadGLTF(gltfLoader, url(p))])
      );
      for (const [key, p, gltf] of loaded) {
        if (!gltf) { applied.failed.push(p); continue; }
        try {
          if (key.startsWith('weapon_')) {
            const id = key.slice('weapon_'.length);
            if (weapons.applyUnpackedModel(id, gltf)) applied.models++;
            else applied.failed.push(p);
          } else {
            applied.models++;
            window.__unpackedCharacters = window.__unpackedCharacters || {};
            window.__unpackedCharacters[key] = gltf;
          }
        } catch (err) {
          applied.failed.push(p);
          console.error('[assets] 模型接管失败', key, err && (err.stack || err.message));
        }
      }
    }
  }

  // ---- 音频 ----
  if (manifest.audio && audio) {
    applied.audio = Object.keys(manifest.audio).length;
  }

  onStatus?.(
    `解包资产：贴图 ${applied.textures} · 模型 ${applied.models} · 音频 ${applied.audio}` +
    (applied.failed.length ? ` · 失败 ${applied.failed.length}` : '')
  );
  return applied;
}

/**
 * 武器按需懒加载 + 自动卸载管理器：
 * - 运行时内存中只保留当前携带的武器（通常 2 主枪 + 1 近战），切配枪/传家宝时异步加载新枪；
 * - 卸载不再携带的旧枪并彻底 dispose 几何体/材质/贴图与 AnimationMixer；
 * - 防竞态：快速连点换枪时，过期加载结果返回后直接 dispose 丢弃，不误挂载。
 */
export function createWeaponAssetManager({ manifest, weapons, onStatus, onModelReady, loader } = {}) {
  const base = (manifest && manifest.base) || './assets/';
  const resolveUrl = (p) => (p.startsWith('http') || p.startsWith('./') || p.startsWith('/') ? p : base + p);
  const gltfLoader = loader || new GLTFLoader();
  let desiredSet = new Set();
  const inFlight = new Map();
  let syncSeq = 0;

  function loadOne(id, forceKeep = false) {
    if (!manifest || !manifest.models) return Promise.resolve(false);
    if (weapons.models && weapons.models[id] && weapons.models[id].userData?.isUnpacked) {
      return Promise.resolve(true);
    }
    const rel = manifest.models[`weapon_${id}`];
    if (!rel) return Promise.resolve(false);
    if (inFlight.has(id)) return inFlight.get(id);

    const p = loadGLTF(gltfLoader, resolveUrl(rel)).then((gltf) => {
      inFlight.delete(id);
      if (!gltf || !gltf.scene) return false;
      // 竞态防护：下载期间玩家已切走这把枪，直接释放刚解析的 GLTF，不挂载到场景
      if (!forceKeep && !desiredSet.has(id)) {
        disposeObject3D(gltf.scene);
        return false;
      }
      try {
        const ok = weapons.applyUnpackedModel(id, gltf);
        if (ok) onModelReady?.(id);
        return ok;
      } catch (err) {
        console.error('[assets] 懒加载模型接管失败', id, err && (err.stack || err.message));
        disposeObject3D(gltf.scene);
        return false;
      }
    });
    inFlight.set(id, p);
    return p;
  }

  function unloadUnused() {
    if (!weapons || !weapons.models || typeof weapons.unloadWeaponModel !== 'function') return 0;
    let unloaded = 0;
    for (const id of Object.keys(weapons.models)) {
      if (desiredSet.has(id)) continue;
      if (id === weapons.current) continue;
      if (weapons.models[id]?.userData?.isUnpacked) {
        if (weapons.unloadWeaponModel(id)) unloaded++;
      }
    }
    return unloaded;
  }

  async function sync(weaponIds) {
    if (!manifest || !manifest.models || !weapons) return { loaded: [], unloaded: 0 };
    const seq = ++syncSeq;
    desiredSet = new Set((weaponIds || []).filter(Boolean));
    const missing = [...desiredSet].filter(
      (id) => manifest.models[`weapon_${id}`] && !weapons.models?.[id]?.userData?.isUnpacked
    );
    if (missing.length) {
      onStatus?.(`正在载入武器 ${missing.join(' / ')}…`);
    }
    const results = await Promise.all(missing.map(async (id) => [id, await loadOne(id, false)]));
    // 只有最新一次 sync 负责收尾卸载与清提示，防止旧 sync 误清状态
    if (seq !== syncSeq) return { loaded: [], unloaded: 0 };
    const unloaded = unloadUnused();
    if (missing.length) onStatus?.('');
    return {
      loaded: results.filter(([, ok]) => ok).map(([id]) => id),
      unloaded,
    };
  }

  async function ensureLoaded(id) {
    if (!id) return false;
    desiredSet.add(id);
    return loadOne(id, true);
  }

  return {
    sync,
    ensureLoaded,
    getDesired: () => [...desiredSet],
    getInFlight: () => [...inFlight.keys()],
  };
}
