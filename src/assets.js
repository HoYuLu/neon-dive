import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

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
        tex.anisotropy = 8;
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
 * 应用解包资产。返回已应用的清单（用于 HUD 显示）。
 */
export async function applyUnpackedAssets({ manifest, world, weapons, audio, onStatus }) {
  const applied = { textures: 0, models: 0, audio: 0, failed: [] };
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

  // ---- 枪模 / 角色模型 ----
  if (manifest.models) {
    for (const [key, p] of Object.entries(manifest.models)) {
      onStatus?.(`载入解包模型 ${key}…`);
      const gltf = await loadGLTF(gltfLoader, url(p));
      if (!gltf) { applied.failed.push(p); continue; }
      // 单个模型出问题不能拖垮整条清单：以前一次 ReferenceError 会让
      // 后面的枪（含传家宝刀）永远等不到模型，表现成“isUnpacked 永远 false”
      try {
        if (key.startsWith('weapon_')) {
          const id = key.replace('weapon_', '');
          if (weapons.applyUnpackedModel(id, gltf)) applied.models++;
          else applied.failed.push(p);
        } else {
          // 角色模型交给 enemy 外观覆盖钩子（当前 demo 使用程序化人形，保留接口）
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
