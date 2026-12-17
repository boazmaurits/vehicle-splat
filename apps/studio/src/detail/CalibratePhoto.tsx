import { useMemo, useState, type ReactNode } from 'react';
import { skeletonPoints, type DetailAction, type DetailPhoto, type ImageCamera, type SolveResult } from '@vs/type-editor-core';
import type { Vec3, VehicleType } from '@vs/vehicle-type';
import { ImageCanvas, type Guide } from '../editor/ImageCanvas';
import { useStoredImage } from '../editor/images';
import { useRigEdges } from '../editor/Overlay';
import { projectSegments, viewSegments, type RigEdges } from '../editor/overlayEdges';
import { StepLayout } from '../editor/steps/shared';
import { calibMessage } from './calibText';

const OVERLAY_OPACITY = 0.8;
const SUSPECT_COLOR = '#ff7043';

/** The skeleton overlay of a solved camera, as a segments guide. */
function useSkeletonOverlay(edges: RigEdges | undefined, camera: ImageCamera | undefined): Guide | undefined {
  return useMemo(() => {
    if (!edges || !camera) return undefined;
    const points = projectSegments(viewSegments(edges, camera.three()), camera);
    return { id: 'overlay:skeleton', kind: 'segments', points, color: '#00e5ff', opacity: OVERLAY_OPACITY, draggable: false };
  }, [edges, camera]);
}

/**
 * Calibrate one photo against the read-only skeleton: pick a skeleton point in the list, then
 * click it on the photo (a drag moves a placed point). From 6 points on the camera is solved;
 * the skeleton is drawn over the photo only when the solve is ok. Plan 2 photos are calibrated
 * in the Type editor and only shown here.
 */
export function CalibratePhoto({ photo, result, type, dispatch, header }: {
  photo: DetailPhoto;
  result: SolveResult | undefined;
  type: VehicleType;
  dispatch: (a: DetailAction) => void;
  /** Controls shown above the calibration (the photo strip). */
  header: ReactNode;
}) {
  const [armed, setArmed] = useState<string | null>(null);
  const image = useStoredImage(photo.image);
  const { edges, error: rigError } = useRigEdges(type);
  const camera = result?.ok ? result.camera : undefined;
  const overlay = useSkeletonOverlay(edges, camera);

  // The same points `photoCameras` solves with (nose corners once the silhouette is frozen into the type).
  const points = useMemo(() => skeletonPoints(type, !!type.detail?.silhouette), [type]);
  const known = useMemo(() => new Map(points.map((s) => [s.id, s])), [points]);
  const labels = useMemo(() => new Map(points.map((s) => [s.id, s.label])), [points]);
  const pairs = photo.calib.kind === 'pairs' ? photo.calib.pairs : [];
  const placed = useMemo(() => new Map(pairs.map((q) => [q.pointId, q.px])), [pairs]);
  const errs = useMemo(() => new Map((result && 'perPoint' in result ? result.perPoint ?? [] : []).map((e) => [e.pointId, e.errPx])), [result]);
  const suspect = result && !result.ok ? result.suspect : undefined;

  const guides = useMemo(() => {
    const out: Guide[] = overlay ? [overlay] : [];
    for (const q of pairs) {
      if (!known.has(q.pointId)) continue;
      out.push({ id: q.pointId, kind: 'point', points: [q.px], label: known.get(q.pointId)!.label, color: q.pointId === suspect ? SUSPECT_COLOR : undefined });
    }
    return out;
  }, [overlay, pairs, known, suspect]);

  let status: ReactNode;
  if (photo.calib.kind === 'plan2') {
    status = result?.ok
      ? <p className="ed-note">Calibrated in the Type editor ({photo.calib.view} image). Change it there.</p>
      : <div className="ed-error">Not calibrated in the Type editor ({photo.calib.view} image). Calibrate it there first.</div>;
  } else if (result) {
    const used = pairs.flatMap((q) => {
      const s = known.get(q.pointId);
      return s ? [{ pointId: q.pointId, p: s.p as Vec3 }] : [];
    });
    const msg = calibMessage(result, used, labels);
    status = msg ? <div className="ed-error" data-testid="calib-error">{msg}</div> : <div className="ed-ok">Calibrated · RMS {result.ok ? result.rms.toFixed(1) : ''} px</div>;
  }

  const armedLabel = armed ? labels.get(armed) : undefined;
  const hint =
    photo.calib.kind === 'plan2' ? undefined
    : armedLabel ? `Click the photo at: ${armedLabel}`
    : 'Pick a point in the list, then click it on the photo. Drag a placed point to move it.';

  return (
    <StepLayout
      controls={
        <>
          {header}
          <h2>Calibrate {photo.image.name}</h2>
          {status}
          {rigError && <div className="ed-error">No overlay: the rig could not be built ({rigError}).</div>}
          {photo.calib.kind === 'pairs' && (
            <>
              <p className="ed-note">Place at least 6 skeleton points; points off one plane (roof edge, far rail, other side) fix the camera best.</p>
              <ul className="ed-list" data-testid="calib-points">
                {points.map((s) => {
                  const err = errs.get(s.id);
                  return (
                    <li key={s.id} className={s.id === armed ? 'active' : ''}>
                      <span>
                        <button className="link" onClick={() => setArmed(armed === s.id ? null : s.id)} data-testid={`calib-point-${s.id}`}>
                          {s.label}
                        </button>
                      </span>
                      {placed.has(s.id) && (
                        <>
                          <span className={s.id === suspect ? 'ed-badge warn' : 'ed-badge'}>{err === undefined ? 'placed' : `${err.toFixed(1)} px`}</span>
                          <button className="x" title="Remove this point" onClick={() => dispatch({ type: 'setCalibPair', key: photo.image.key, pointId: s.id, px: null })}>×</button>
                        </>
                      )}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </>
      }
    >
      {image.error && <div className="ed-error">{image.error}</div>}
      <ImageCanvas
        image={image.img}
        guides={guides}
        mode={armed && photo.calib.kind === 'pairs' ? 'place' : 'pan'}
        hint={hint}
        onPlace={(px) => {
          if (!armed) return;
          dispatch({ type: 'setCalibPair', key: photo.image.key, pointId: armed, px });
          setArmed(null);
        }}
        onMove={(id, px) => {
          if (photo.calib.kind === 'pairs' && known.has(id)) dispatch({ type: 'setCalibPair', key: photo.image.key, pointId: id, px });
        }}
      />
    </StepLayout>
  );
}
