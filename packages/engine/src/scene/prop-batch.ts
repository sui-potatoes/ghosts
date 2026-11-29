// Copyright (c) Sui Potatoes
// SPDX-License-Identifier: MIT

import * as T from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

/** Dev only: `?nopropbatch` draws every destructible prop from its own meshes, for A/B checks. */
export const noPropBatch =
  typeof location !== "undefined" &&
  new URLSearchParams(location.search).has("nopropbatch");

/** Attribute layout: a batch holds geometries with the same attributes only. */
function layout(geometry: T.BufferGeometry) {
  return Object.keys(geometry.attributes)
    .sort()
    .map((name) => {
      const a = geometry.getAttribute(name);
      return `${name}${a.itemSize}${a.normalized ? "n" : ""}${a.array.constructor.name}`;
    })
    .join(",");
}

/** Whether `mesh` draws the same from a merged, opaque batch as it does on its own. */
function batchable(
  mesh: T.Object3D,
): mesh is T.Mesh<T.BufferGeometry, T.Material> {
  if (
    !(mesh instanceof T.Mesh) ||
    !mesh.visible ||
    Array.isArray(mesh.material)
  )
    return false;
  if (mesh instanceof T.InstancedMesh || mesh instanceof T.SkinnedMesh)
    return false;
  const geometry = mesh.geometry as T.BufferGeometry;
  const position = geometry.getAttribute("position");
  if (
    !position ||
    (position as unknown as { isInterleavedBufferAttribute?: boolean })
      .isInterleavedBufferAttribute
  )
    return false;
  if (Object.keys(geometry.morphAttributes).length) return false;
  // Transparent parts are sorted per object, and a mirrored one flips its winding: both stay as they are.
  return (
    !(mesh.material as T.Material).transparent &&
    mesh.matrixWorld.determinant() > 0
  );
}

/** Dev only: `?propfadetest` fades every prop that can for the first second, then lets it stand again, for A/B shots. */
export const propFadeTest =
  typeof location !== "undefined" &&
  new URLSearchParams(location.search).has("propfadetest");

type Indices = Uint16Array | Uint32Array;
/** An owner's triangles in one batch: where they sit in its index, and the indices themselves, to put back. */
type Range = { geometry: T.BufferGeometry; start: number; saved: Indices };
type Entry = { meshes: T.Mesh[]; ranges: Range[]; out: boolean };
type Bucket<K> = {
  material: T.Material;
  cast: boolean;
  receive: boolean;
  parts: { owner: K; mesh: T.Mesh<T.BufferGeometry, T.Material> }[];
};

/**
 * Standing, untouched props drawn as one merged mesh per material and shadow
 * flags instead of one per prop and material, in the shadow pass too. Each
 * owner keeps its range of every batch it is in; `release` empties those
 * ranges and shows the owner's own meshes again, in the same call, so whatever
 * happens to a prop next (damage, a fade, falling apart) happens to the meshes
 * it always had. `restore` puts a released owner back (a fade that ended);
 * `forget` drops it for good (damage).
 *
 * Vertices are baked into the frame of `group`, with the materials the meshes
 * already use: the programs, the material patches and the shadow flags are the
 * ones the single meshes draw with.
 */
export class PropBatch<K> {
  readonly group = new T.Group();
  private readonly buckets = new Map<string, Bucket<K>>();
  private readonly entries = new Map<K, Entry>();

  constructor() {
    this.group.name = "Intact prop batches";
  }

  /** How many owners draw from the batches, and how many meshes do it for them. */
  get stats() {
    let owners = 0;
    for (const entry of this.entries.values()) if (!entry.out) owners++;
    return { owners, batches: this.group.children.length };
  }

  has(owner: K) {
    return this.entries.get(owner)?.out === false;
  }

  /** Queue `owner`'s meshes for `build`; ones that cannot join a batch are left alone. */
  add(owner: K, meshes: Iterable<T.Object3D>) {
    for (const mesh of meshes) {
      mesh.updateWorldMatrix(true, false);
      if (!batchable(mesh)) continue;
      const key = `${mesh.material.uuid}|${mesh.castShadow}|${mesh.receiveShadow}|${layout(mesh.geometry)}`;
      const bucket = this.buckets.get(key) ?? {
        material: mesh.material,
        cast: mesh.castShadow,
        receive: mesh.receiveShadow,
        parts: [],
      };
      bucket.parts.push({ owner, mesh });
      this.buckets.set(key, bucket);
    }
  }

  /** Merge what was queued. `group` must already sit where it will be drawn from. */
  build() {
    this.group.updateWorldMatrix(true, false);
    const inverse = this.group.matrixWorld.clone().invert(),
      matrix = new T.Matrix4();
    for (const { material, cast, receive, parts } of this.buckets.values()) {
      // A lone mesh gains nothing from a batch of its own.
      if (parts.length < 2) continue;
      const geometries = parts.map(({ mesh }) => {
        const geometry = mesh.geometry
          .clone()
          .applyMatrix4(matrix.multiplyMatrices(inverse, mesh.matrixWorld));
        if (!geometry.index)
          geometry.setIndex([
            ...Array(geometry.getAttribute("position").count).keys(),
          ]);
        geometry.clearGroups();
        return geometry;
      });
      const merged = mergeGeometries(geometries, false);
      for (const geometry of geometries) geometry.dispose();
      if (!merged?.index) continue;
      const batch = new T.Mesh(merged, material);
      batch.name = "Intact prop batch";
      batch.castShadow = cast;
      batch.receiveShadow = receive;
      batch.matrixAutoUpdate = false;
      this.group.add(batch);
      let start = 0;
      for (const [i, { owner, mesh }] of parts.entries()) {
        const count = geometries[i].index!.count;
        const entry = this.entries.get(owner) ?? {
          meshes: [],
          ranges: [],
          out: false,
        };
        entry.meshes.push(mesh);
        const saved = (merged.index.array as Indices).slice(
          start,
          start + count,
        );
        entry.ranges.push({ geometry: merged, start, saved });
        this.entries.set(owner, entry);
        mesh.visible = false;
        start += count;
      }
    }
    this.buckets.clear();
  }

  /** Hand `owner` back to its own meshes; false when it was not in a batch. */
  release(owner: K) {
    const entry = this.entries.get(owner);
    if (!entry || entry.out) return false;
    entry.out = true;
    for (const mesh of entry.meshes) mesh.visible = true;
    for (const { geometry, start, saved } of entry.ranges) {
      // Every triangle of the range collapses onto one vertex: nothing is drawn, nothing else moves.
      const index = geometry.index!;
      (index.array as Indices).fill(0, start, start + saved.length);
      index.needsUpdate = true;
    }
    return true;
  }

  /** Draw a released `owner` from the batches again; false when it is not one that was released. */
  restore(owner: K) {
    const entry = this.entries.get(owner);
    if (!entry?.out) return false;
    entry.out = false;
    for (const mesh of entry.meshes) mesh.visible = false;
    for (const { geometry, start, saved } of entry.ranges) {
      const index = geometry.index!;
      (index.array as Indices).set(saved, start);
      index.needsUpdate = true;
    }
    return true;
  }

  /** `owner` never draws from the batches again: released if it has to be, and its ranges dropped. */
  forget(owner: K) {
    this.release(owner);
    this.entries.delete(owner);
  }

  /** Empty the batches; meshes still drawn from them go back to drawing themselves. */
  clear() {
    for (const entry of this.entries.values())
      for (const mesh of entry.meshes) mesh.visible = true;
    this.entries.clear();
    this.buckets.clear();
    for (const batch of this.group.children)
      (batch as T.Mesh).geometry.dispose();
    this.group.clear();
  }
}
