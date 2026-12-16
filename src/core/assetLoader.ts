/**
 * Shared Three.js GLTF + offline Draco WASM loader pool (`./draco/`).
 */
import type * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { assetUrl } from './assetBase';

let _sharedDracoLoader: DRACOLoader | null = null;

function getSharedDracoLoader(): DRACOLoader {
  if (!_sharedDracoLoader) {
    _sharedDracoLoader = new DRACOLoader();
    _sharedDracoLoader.setDecoderPath(assetUrl('draco/'));
    _sharedDracoLoader.preload();
  }
  return _sharedDracoLoader;
}

/**
 * Create a GLTFLoader wired to the shared offline Draco decoder (`./draco/`).
 */
export function createSharedGltfLoader(loadingManager?: THREE.LoadingManager): GLTFLoader {
  const loader = new GLTFLoader(loadingManager);
  loader.setDRACOLoader(getSharedDracoLoader());
  return loader;
}

/**
 * Release the shared Draco worker pool on full teardown.
 */
export function disposeSharedDracoLoader(): void {
  if (_sharedDracoLoader) {
    _sharedDracoLoader.dispose();
    _sharedDracoLoader = null;
  }
}

export default {
  createSharedGltfLoader,
  disposeSharedDracoLoader,
};
