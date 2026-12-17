import { useMemo } from 'react';
import { endOverlayCamera, sideOverlayCamera, type FrontCalib, type SideCalib, type TypeDraft } from '@vs/type-editor-core';
import type { VehicleType } from '@vs/vehicle-type';
import type { Guide } from './ImageCanvas';
import { projectSegments, rigEdges, viewSegments, type RigEdges } from './overlayEdges';

/**
 * The Check overlay: the rig's outline (creases plus the view's silhouettes, see overlayEdges)
 * projected with the orthographic overlay cameras into natural image pixels and drawn by
 * ImageCanvas as a `segments` guide.
 *
 * Why 2D and not a WebGL canvas on top: the projected segments go through the canvas's own view
 * transform, so they stay locked to the image under zoom, pan, resize and DPR changes with no
 * second transform to keep in sync, and there is no extra WebGL context next to Live3D. The
 * camera is still a real THREE.OrthographicCamera (`Vector3.project`), the one a WebGL render
 * would use.
 */

/** Rig edges of a type, memoised on the type; empty while there is no type or the build fails. */
export function useRigEdges(type: VehicleType | undefined): { edges?: RigEdges; error?: string } {
  return useMemo(() => {
    if (!type) return {};
    try {
      return { edges: rigEdges(type) };
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) };
    }
  }, [type]);
}

/** The overlay guide for one view, or undefined when that view has no image or calibration. */
export function useOverlayGuide(
  edges: RigEdges | undefined,
  draft: TypeDraft,
  view: 'side' | 'front' | 'rear',
  opacity: number,
  color = '#00e5ff',
): Guide | undefined {
  const image = draft.images[view];
  const calib = view === 'side' ? draft.sideCalib : view === 'front' ? draft.frontCalib : draft.rearCalib;
  const { length: L, width: W } = draft.known;
  const shown = draft.side.shownSide;
  const points = useMemo(() => {
    if (!edges || !image || !calib) return undefined;
    const cam = view === 'side' ? sideOverlayCamera(calib as SideCalib, L, image, shown) : endOverlayCamera(calib as FrontCalib, W, image, view);
    return projectSegments(viewSegments(edges, cam), cam, image);
  }, [edges, image, calib, view, L, W, shown]);
  return useMemo(
    () => (points ? { id: `overlay:${view}`, kind: 'segments', points, color, opacity, draggable: false } : undefined),
    [points, view, color, opacity],
  );
}
