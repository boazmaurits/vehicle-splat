import * as THREE from 'three';

/**
 * Deforms one bellows mesh between two bodies.
 *
 * At construction every vertex's rest position is expressed in body A's local frame (pA)
 * and in body B's local frame (pB). On each update the vertex becomes
 *   p = lerp(A.matrix * pA, B.matrix * pB, blend)
 * in vehicle-root space. A plain lerp (not a slerp) is used: for the small relative
 * rotations between neighbouring bodies it is indistinguishable and far cheaper.
 */
export class BellowsDeformer {
  private readonly pA: Float32Array;
  private readonly pB: Float32Array;
  private readonly blend: Float32Array;
  private readonly position: THREE.BufferAttribute;

  constructor(
    readonly mesh: THREE.Mesh,
    private readonly bodyA: THREE.Object3D,
    private readonly bodyB: THREE.Object3D,
  ) {
    const geo = mesh.geometry;
    this.position = geo.getAttribute('position') as THREE.BufferAttribute;
    const bl = geo.getAttribute('_blend');
    if (!bl) throw new Error(`${mesh.name}: missing _blend attribute`);
    const n = this.position.count;
    this.blend = new Float32Array(n);
    for (let i = 0; i < n; i++) this.blend[i] = bl.getX(i);
    this.pA = new Float32Array(n * 3);
    this.pB = new Float32Array(n * 3);

    bodyA.updateMatrix();
    bodyB.updateMatrix();
    const invA = bodyA.matrix.clone().invert();
    const invB = bodyB.matrix.clone().invert();
    const v = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      v.fromBufferAttribute(this.position, i).applyMatrix4(invA).toArray(this.pA, i * 3);
      v.fromBufferAttribute(this.position, i).applyMatrix4(invB).toArray(this.pB, i * 3);
    }
    // The mesh is a child of the vehicle root and its vertices are in root space.
    mesh.frustumCulled = false;
  }

  update(): void {
    const a = new THREE.Vector3(), b = new THREE.Vector3();
    const ma = this.bodyA.matrix, mb = this.bodyB.matrix;
    for (let i = 0; i < this.position.count; i++) {
      a.fromArray(this.pA, i * 3).applyMatrix4(ma);
      b.fromArray(this.pB, i * 3).applyMatrix4(mb);
      a.lerp(b, this.blend[i]);
      this.position.setXYZ(i, a.x, a.y, a.z);
    }
    this.position.needsUpdate = true;
    this.mesh.geometry.computeVertexNormals();
  }
}
