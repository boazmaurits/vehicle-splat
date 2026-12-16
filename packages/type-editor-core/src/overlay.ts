import * as THREE from 'three';
import { endFrame, sideFrame } from './calibrate';
import type { FrontCalib, ImageRef, Px, SideCalib } from './draft';

/** Camera distance from the image-centre point along the view axis (m); far enough for any vehicle. */
const DIST = 1000;

/**
 * An orthographic camera whose projection maps vehicle space onto natural image pixels:
 * NDC x = 2u/W - 1, NDC y = 1 - 2v/H.
 *
 * `centre` is the vehicle point under the image centre, `right` and `up` the unit world
 * directions of image +u and image -v (from the calibration frame, so the tilt becomes a camera
 * roll), `s` the scale in m/px and `look` the view direction. When `look` and the calibration
 * disagree on handedness (for example a side image whose front end sits on the side that
 * `shownSide` does not predict), the frustum is mirrored, so the calibration always wins.
 */
function imageCamera(centre: THREE.Vector3, right: THREE.Vector3, up: THREE.Vector3, s: number, image: ImageRef, look: THREE.Vector3): THREE.OrthographicCamera {
  const zc = look.clone().negate().normalize();
  // Up orthogonal to the view axis (it already is for these frames; keep it exact).
  const yc = up.clone().sub(zc.clone().multiplyScalar(up.dot(zc))).normalize();
  const xc = new THREE.Vector3().crossVectors(yc, zc);
  const mirror = xc.dot(right) < 0;
  const hw = (image.width * s) / 2;
  const hh = (image.height * s) / 2;
  const cam = new THREE.OrthographicCamera(mirror ? hw : -hw, mirror ? -hw : hw, hh, -hh, DIST / 10, DIST * 2);
  cam.position.copy(centre).addScaledVector(look.clone().normalize(), -DIST);
  cam.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(xc, yc, zc));
  cam.updateProjectionMatrix();
  cam.updateMatrixWorld(true);
  return cam;
}

/**
 * Side image: the camera looks along -Z for shownSide 'R' (+Z for 'L'). Where +X appears on the
 * image comes from the calibration (the front click's side), not from shownSide.
 */
export function sideOverlayCamera(calib: SideCalib, length: number, image: ImageRef, shownSide: 'L' | 'R'): THREE.OrthographicCamera {
  const f = sideFrame(calib, length);
  const at = (u: number, v: number) => {
    const p = f.toVehicle([u, v]);
    return new THREE.Vector3(p.x, p.y, 0);
  };
  const cu = image.width / 2;
  const cv = image.height / 2;
  const c = at(cu, cv);
  const right = at(cu + 1, cv).sub(c).normalize();
  const up = c.clone().sub(at(cu, cv + 1)).normalize();
  return imageCamera(c, right, up, f.s, image, new THREE.Vector3(0, 0, shownSide === 'R' ? -1 : 1));
}

/** Front (rear) image: the camera looks along -X (+X); vehicle right appears on the image's left (right). */
export function endOverlayCamera(calib: FrontCalib, width: number, image: ImageRef, view: 'front' | 'rear'): THREE.OrthographicCamera {
  const f = endFrame(calib, width, view);
  const at = (u: number, v: number) => {
    const p = f.toVehicle([u, v]);
    return new THREE.Vector3(0, p.y, p.z);
  };
  const cu = image.width / 2;
  const cv = image.height / 2;
  const c = at(cu, cv);
  const right = at(cu + 1, cv).sub(c).normalize();
  const up = c.clone().sub(at(cu, cv + 1)).normalize();
  return imageCamera(c, right, up, f.s, image, new THREE.Vector3(view === 'front' ? -1 : 1, 0, 0));
}

/** A vehicle-space point projected with an overlay camera, in natural image pixels. */
export function projectToPx(cam: THREE.Camera, image: ImageRef, p: [number, number, number] | THREE.Vector3): Px {
  const v = Array.isArray(p) ? new THREE.Vector3(p[0], p[1], p[2]) : p.clone();
  v.project(cam);
  return [((v.x + 1) / 2) * image.width, ((1 - v.y) / 2) * image.height];
}
