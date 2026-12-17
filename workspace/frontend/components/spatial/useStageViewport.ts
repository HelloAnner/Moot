'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

export interface StageViewportBounds {
  minX: number;
  minY: number;
  contentW: number;
  contentH: number;
  padX?: number;
  padTop?: number;
  padBottom?: number;
  minScale?: number;
  maxScale?: number;
}

/**
 * Shared viewport controller for fixed-chrome spatial pages:
 * - Always opens at optimal auto-fitted centered framing.
 * - Uses native `{ passive: false }` wheel + Safari gesture listeners so Mac trackpad
 *   pinch-to-zoom zooms ONLY the inner component stage around the cursor — NEVER zooming
 *   the browser page, bottom Moot dock, or top-bar buttons!
 * - Leaves normal 2-finger trackpad horizontal swipes untouched for native browser Back/Forward.
 * - Supports click-and-drag pan strictly on the inner component stage.
 */
export function useStageViewport(
  containerRef: React.RefObject<HTMLDivElement | null>,
  getBounds: () => StageViewportBounds | null,
  fitDeps: any[],
  onResetSignal?: number,
  onTransformChange?: (isModified: boolean) => void
) {
  const [zoom, setZoom] = useState(0.92);
  const [pan, setPan] = useState({ x: 80, y: 110 });
  const [dragging, setDragging] = useState(false);
  const [isModified, setIsModified] = useState(false);

  const zoomRef = useRef(zoom);
  const panRef = useRef(pan);
  const draggingRef = useRef(false);
  const dragStartRef = useRef({ x: 0, y: 0, panX: 0, panY: 0 });
  const getBoundsRef = useRef(getBounds);
  getBoundsRef.current = getBounds;
  const onTransformChangeRef = useRef(onTransformChange);
  onTransformChangeRef.current = onTransformChange;

  const setViewport = useCallback((nextZoom: number, nextPan: { x: number; y: number }, modified: boolean) => {
    zoomRef.current = nextZoom;
    panRef.current = nextPan;
    setZoom(nextZoom);
    setPan(nextPan);
    setIsModified(modified);
    onTransformChangeRef.current?.(modified);
  }, []);

  const fitToOptimal = useCallback(() => {
    const el = containerRef.current;
    const bounds = getBoundsRef.current();
    if (!el || !bounds) return;
    const vw = el.clientWidth;
    const vh = el.clientHeight;
    if (vw <= 0 || vh <= 0) return;

    const padX = bounds.padX ?? 88;
    const padTop = bounds.padTop ?? 72;
    const padBottom = bounds.padBottom ?? 168;
    const minScale = bounds.minScale ?? 0.46;
    const maxScale = bounds.maxScale ?? 1.04;

    const availW = Math.max(vw - padX, 520);
    const availH = Math.max(vh - padTop - padBottom, 300);
    const rawScale = Math.min(availW / bounds.contentW, availH / bounds.contentH, maxScale);
    const clamped = Math.max(minScale, Number(rawScale.toFixed(3)));
    const offsetX = Math.round((vw - bounds.contentW * clamped) / 2 - bounds.minX * clamped);
    const offsetY = Math.round(padTop + (availH - bounds.contentH * clamped) / 2 - bounds.minY * clamped);

    setViewport(clamped, { x: offsetX, y: offsetY }, false);
  }, [containerRef, setViewport]);

  // Auto-fit on mount, content layout changes, window resize, and explicit reset signal
  useEffect(() => {
    fitToOptimal();
    const el = containerRef.current;
    const onResize = () => fitToOptimal();
    window.addEventListener('resize', onResize);
    const ro = el && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(onResize) : null;
    if (el && ro) ro.observe(el);
    return () => {
      window.removeEventListener('resize', onResize);
      ro?.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitToOptimal, onResetSignal, ...fitDeps]);

  // Native non-passive pinch-to-zoom listener:
  // Blocks browser page zoom everywhere on this view & zooms ONLY the inner stage around the cursor!
  useEffect(() => {
    const handleNativeWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      // ALWAYS prevent browser native page zoom so bottom dock & top chrome NEVER scale!
      e.preventDefault();

      const el = containerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      // Only zoom the inner stage when pointer is inside the viewport
      const cursorX = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
      const cursorY = Math.max(0, Math.min(rect.height, e.clientY - rect.top));

      const prevZoom = zoomRef.current;
      const prevPan = panRef.current;
      const delta = Math.max(-40, Math.min(40, -e.deltaY));
      const factor = Math.exp(delta * 0.01);
      const nextZoom = Math.max(0.34, Math.min(2.0, Number((prevZoom * factor).toFixed(4))));

      const worldX = (cursorX - prevPan.x) / prevZoom;
      const worldY = (cursorY - prevPan.y) / prevZoom;
      const nextPan = {
        x: Math.round(cursorX - worldX * nextZoom),
        y: Math.round(cursorY - worldY * nextZoom),
      };

      setViewport(nextZoom, nextPan, true);
    };

    // Safari native trackpad pinch gesture guard + smooth inner-stage zoom
    let safariBaseZoom = zoomRef.current;
    const handleSafariGestureStart = (e: any) => {
      e.preventDefault();
      safariBaseZoom = zoomRef.current;
    };
    const handleSafariGestureChange = (e: any) => {
      e.preventDefault();
      const el = containerRef.current;
      if (!el || typeof e.scale !== 'number') return;
      const rect = el.getBoundingClientRect();
      const cursorX = typeof e.clientX === 'number' ? Math.max(0, Math.min(rect.width, e.clientX - rect.left)) : rect.width / 2;
      const cursorY = typeof e.clientY === 'number' ? Math.max(0, Math.min(rect.height, e.clientY - rect.top)) : rect.height / 2;
      const prevZoom = zoomRef.current;
      const prevPan = panRef.current;
      const nextZoom = Math.max(0.34, Math.min(2.0, Number((safariBaseZoom * e.scale).toFixed(4))));
      const worldX = (cursorX - prevPan.x) / prevZoom;
      const worldY = (cursorY - prevPan.y) / prevZoom;
      setViewport(
        nextZoom,
        {
          x: Math.round(cursorX - worldX * nextZoom),
          y: Math.round(cursorY - worldY * nextZoom),
        },
        true
      );
    };
    const handleSafariGestureEnd = (e: Event) => {
      e.preventDefault();
    };

    window.addEventListener('wheel', handleNativeWheel, { passive: false });
    window.addEventListener('gesturestart', handleSafariGestureStart, { passive: false } as any);
    window.addEventListener('gesturechange', handleSafariGestureChange, { passive: false } as any);
    window.addEventListener('gestureend', handleSafariGestureEnd, { passive: false } as any);
    return () => {
      window.removeEventListener('wheel', handleNativeWheel);
      window.removeEventListener('gesturestart', handleSafariGestureStart);
      window.removeEventListener('gesturechange', handleSafariGestureChange);
      window.removeEventListener('gestureend', handleSafariGestureEnd);
    };
  }, [containerRef, setViewport]);

  const handleStageMouseDown = useCallback(
    (e: React.MouseEvent<HTMLDivElement>, onClearSelection?: () => void) => {
      if (e.button !== 0) return;
      if ((e.target as HTMLElement).closest('[data-spatial-interactive="true"]')) return;
      onClearSelection?.();
      draggingRef.current = true;
      setDragging(true);
      dragStartRef.current = {
        x: e.clientX,
        y: e.clientY,
        panX: panRef.current.x,
        panY: panRef.current.y,
      };
    },
    []
  );

  const handleStageMouseMove = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (!draggingRef.current) return;
      const dx = e.clientX - dragStartRef.current.x;
      const dy = e.clientY - dragStartRef.current.y;
      if (Math.abs(dx) < 2 && Math.abs(dy) < 2) return;
      setViewport(
        zoomRef.current,
        {
          x: Math.round(dragStartRef.current.panX + dx),
          y: Math.round(dragStartRef.current.panY + dy),
        },
        true
      );
    },
    [setViewport]
  );

  const handleStageMouseUp = useCallback(() => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    setDragging(false);
  }, []);

  const zoomTo = useCallback(
    (targetZoom: number, focusWorldPoint?: { x: number; y: number }) => {
      const el = containerRef.current;
      if (!el) return;
      const vw = el.clientWidth;
      const vh = el.clientHeight;
      if (vw <= 0 || vh <= 0) return;

      const clamped = Math.max(0.34, Math.min(2.0, Number(targetZoom.toFixed(4))));
      const prevZoom = zoomRef.current;
      const prevPan = panRef.current;
      const worldX = focusWorldPoint ? focusWorldPoint.x : (vw / 2 - prevPan.x) / prevZoom;
      const worldY = focusWorldPoint ? focusWorldPoint.y : (vh / 2 - prevPan.y) / prevZoom;

      setViewport(
        clamped,
        {
          x: Math.round(vw / 2 - worldX * clamped),
          y: Math.round(vh / 2 - worldY * clamped),
        },
        true
      );
    },
    [containerRef, setViewport]
  );

  return {
    zoom,
    pan,
    dragging,
    isModified,
    fitToOptimal,
    zoomTo,
    handleStageMouseDown,
    handleStageMouseMove,
    handleStageMouseUp,
  };
}
