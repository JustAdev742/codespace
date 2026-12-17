import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { detailMapsOf, releaseAfterUpload } from './gltf';

/** A texture over a stand-in picture (three only reads its size once uploaded). */
function textureOf(width: number, height: number): THREE.Texture {
  const t = new THREE.Texture();
  t.source.data = { width, height, pixels: new Uint8Array(width * height * 4) };
  return t;
}

/** What three does once a texture is on the graphics card. */
function upload(t: THREE.Texture): void {
  t.onUpdate?.(t);
}

describe('model pictures are let go once uploaded', () => {
  it('keeps only the size of a picture used by one texture, after its upload', () => {
    const map = textureOf(1024, 512);
    const orm = textureOf(256, 256);
    // glTF gives one texture to both roughness and metalness: still one user of the picture.
    const mat = new THREE.MeshStandardMaterial({ map, roughnessMap: orm, metalnessMap: orm });
    const root = new THREE.Group().add(new THREE.Mesh(new THREE.BoxGeometry(), mat));
    expect(releaseAfterUpload(root)).toBe(2);
    // Nothing is let go before the upload.
    expect((map.source.data as { pixels?: unknown }).pixels).toBeDefined();
    upload(map);
    upload(orm);
    expect(map.source.data).toEqual({ width: 1024, height: 512 });
    expect(orm.source.data).toEqual({ width: 256, height: 256 });
    // The texture's own upload callback is given back.
    expect(map.onUpdate).toBeNull();
  });

  it('keeps a picture two textures share, since three may upload it only once', () => {
    const base = textureOf(512, 512);
    const twin = base.clone();
    const root = new THREE.Group().add(
      new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ map: base })),
      new THREE.Mesh(new THREE.BoxGeometry(), [new THREE.MeshStandardMaterial({ emissiveMap: twin })]),
    );
    expect(releaseAfterUpload(root)).toBe(0);
    upload(base);
    expect((base.source.data as { pixels?: unknown }).pixels).toBeDefined();
  });

  it('calls the upload callback a texture already had, and marks a texture once', () => {
    const map = textureOf(64, 64);
    let called = 0;
    map.onUpdate = () => void called++;
    const root = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial({ map }));
    expect(releaseAfterUpload(root)).toBe(1);
    // A model loaded twice from cache, or released twice, is not wrapped twice.
    expect(releaseAfterUpload(root)).toBe(0);
    upload(map);
    expect(called).toBe(1);
    expect(map.source.data).toEqual({ width: 64, height: 64 });
    upload(map);
    expect(called).toBe(2);
  });
});

describe('detail maps drawn smaller on phones', () => {
  it('picks the textures that only serve detail slots', () => {
    const map = textureOf(1024, 1024);
    const normal = textureOf(1024, 1024);
    const orm = textureOf(1024, 1024);
    const both = textureOf(1024, 1024);
    const shared = textureOf(1024, 1024);
    const twin = shared.clone();
    const root = new THREE.Group().add(
      new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ map, normalMap: normal, roughnessMap: orm, metalnessMap: orm })),
      // A picture that is a colour somewhere keeps its size everywhere.
      new THREE.Mesh(new THREE.BoxGeometry(), [new THREE.MeshStandardMaterial({ emissiveMap: both, aoMap: both, normalMap: shared }), new THREE.MeshStandardMaterial({ normalMap: twin })]),
    );
    const picked = detailMapsOf(root);
    expect(picked).toContain(normal);
    expect(picked).toContain(orm);
    expect(picked).not.toContain(map);
    expect(picked).not.toContain(both);
    expect(picked).not.toContain(shared);
    expect(picked).not.toContain(twin);
    expect(picked).toHaveLength(2);
  });
});
