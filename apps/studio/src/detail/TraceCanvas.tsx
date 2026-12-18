import { useMemo, useRef } from 'react';
import type { DetailPhoto, Px, SolveResult } from '@vs/type-editor-core';
import type { VehicleType } from '@vs/vehicle-type';
import { ImageCanvas, type Guide } from '../editor/ImageCanvas';
import { useStoredImage } from '../editor/images';
import { useRigEdges } from '../editor/Overlay';
import { useSkeletonOverlay } from './CalibratePhoto';
import { pressResolver, type CurveGuide } from './stageView';

const ACTIVE_COLOR = '#ffd54a';
const OTHER_COLOR = '#ff8a65';
const SUGGEST_COLOR = '#ce93d8';

/**
 * One photo while a stage is traced: the rig of `overlayType` (the stage being traced included) drawn with the
 * photo's own camera, the traced curves (this photo's clicks solid, other photos' points reprojected dashed; only the
 * active curve can be dragged) and a suggested outline (dashed). Plan 2 gestures: a click places (when `placing`), a
 * drag moves a point of the active curve; dragging a dashed point adds this photo's click to it.
 */
export function TraceCanvas({ photo, result, overlayType, curves, activeId, editable, suggestion, placing, hint, onPlace, onMovePoint }: {
  photo: DetailPhoto;
  result: SolveResult | undefined;
  overlayType: VehicleType;
  curves: CurveGuide[];
  activeId: string | null;
  editable: boolean;
  suggestion: Px[] | null;
  placing: boolean;
  hint?: string;
  onPlace: (px: Px) => void;
  /** Point `k` of curve `curveId` dragged to px on this photo. */
  onMovePoint: (curveId: string, k: number, px: Px) => void;
}) {
  const image = useStoredImage(photo.image);
  const { edges, error: rigError } = useRigEdges(overlayType);
  const overlay = useSkeletonOverlay(edges, result?.ok ? result.camera : undefined);

  const guides = useMemo(() => {
    const out: Guide[] = overlay ? [overlay] : [];
    for (const c of curves) {
      const active = c.curveId === activeId;
      out.push({
        ...c,
        color: active ? ACTIVE_COLOR : OTHER_COLOR,
        opacity: active ? 1 : 0.7,
        draggable: active && editable,
        label: active && !c.dashed ? c.curveId : undefined,
      });
    }
    if (suggestion) {
      out.push({ id: 'suggestion', kind: 'polyline', points: [...suggestion, suggestion[0]], color: SUGGEST_COLOR, dashed: true, draggable: false });
    }
    return out;
  }, [overlay, curves, activeId, editable, suggestion]);

  // One curve point per press, whatever the guides do while it is dragged.
  const press = useRef(pressResolver()).current;

  return (
    <div className="ed-trace" onPointerDownCapture={() => press.reset()}>
      {image.error && <div className="ed-error">{image.error}</div>}
      {rigError && <div className="ed-error">No overlay: the rig could not be built ({rigError}).</div>}
      <ImageCanvas
        image={image.img}
        guides={guides}
        mode={placing ? 'place' : 'pan'}
        hint={hint}
        onPlace={onPlace}
        onMove={(id, px, vertex) => {
          if (vertex === undefined || !editable) return;
          const hit = press.resolve(curves, id, vertex);
          if (hit && hit.curveId === activeId) onMovePoint(hit.curveId, hit.k, px);
        }}
      />
    </div>
  );
}
