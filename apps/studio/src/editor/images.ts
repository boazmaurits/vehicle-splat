import { useEffect, useState } from 'react';
import type { ImageRef } from '@vs/type-editor-core';
import { getImage, putImage } from '../storage';

function decode(blob: Blob): Promise<{ img: HTMLImageElement; url: string }> {
  const url = URL.createObjectURL(blob);
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res({ img, url });
    img.onerror = () => {
      URL.revokeObjectURL(url);
      rej(new Error('The file is not an image the browser can read.'));
    };
    img.src = url;
  });
}

/** Store an uploaded image in this browser (IndexedDB only) under a fresh key; returns its ref. */
export async function storeImageFile(file: File): Promise<ImageRef> {
  const { img, url } = await decode(file);
  URL.revokeObjectURL(url);
  const key = crypto.randomUUID();
  await putImage(key, file);
  return { key, width: img.naturalWidth, height: img.naturalHeight, name: file.name };
}

/** The stored image for a ref, decoded; null while loading or when missing. */
export function useStoredImage(ref: ImageRef | undefined): { img: HTMLImageElement | null; error: string | null } {
  const [state, setState] = useState<{ key?: string; img: HTMLImageElement | null; error: string | null }>({ img: null, error: null });
  const key = ref?.key;
  useEffect(() => {
    if (!key) {
      setState({ img: null, error: null });
      return;
    }
    let live = true;
    let url: string | undefined;
    getImage(key)
      .then((blob) => {
        if (!blob) throw new Error('The image is missing from this browser; upload it again.');
        return decode(blob);
      })
      .then(
        (r) => {
          url = r.url;
          if (live) setState({ key, img: r.img, error: null });
          else URL.revokeObjectURL(r.url);
        },
        (e) => live && setState({ key, img: null, error: e instanceof Error ? e.message : String(e) }),
      );
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [key]);
  return state.key === key ? { img: state.img, error: state.error } : { img: null, error: null };
}
