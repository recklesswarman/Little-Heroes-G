import { ignoreExpectedError } from '../services/telemetryService.js';

/**
 * Returns the device pixel ratio capped at 2 so offscreen canvases stay crisp
 * on retina tablets without unbounded backing-store memory growth.
 */
export function getCappedDpr() {
  const raw = typeof window !== 'undefined' ? Number(window.devicePixelRatio) : 1;
  if (!Number.isFinite(raw) || raw <= 0) return 1;
  return Math.min(raw, 2);
}

/**
 * Creates a DPR-scaled offscreen canvas and invokes `drawFn(ctx, logicalWidth, logicalHeight)`.
 * Returns `null` cleanly if offscreen canvas creation or 2D context acquisition is unavailable.
 */
export function createOffscreenCanvas(logicalWidth, logicalHeight, dpr, drawFn) {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return null;
  }
  const safeW = Math.max(1, Number(logicalWidth) || 1);
  const safeH = Math.max(1, Number(logicalHeight) || 1);
  const safeDpr = Math.max(1, Math.min(Number(dpr) || 1, 2));

  try {
    const canvas = document.createElement('canvas');
    if (!canvas || typeof canvas.getContext !== 'function') {
      return null;
    }
    canvas.width = Math.max(1, Math.round(safeW * safeDpr));
    canvas.height = Math.max(1, Math.round(safeH * safeDpr));
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return null;
    }
    if (typeof ctx.setTransform === 'function') {
      ctx.setTransform(safeDpr, 0, 0, safeDpr, 0, 0);
    } else if (typeof ctx.scale === 'function') {
      ctx.scale(safeDpr, safeDpr);
    }
    if (typeof drawFn === 'function') {
      drawFn(ctx, safeW, safeH);
    }
    return {
      canvas,
      width: safeW,
      height: safeH,
      anchorX: safeW * 0.5,
      anchorY: safeH * 0.5,
      dpr: safeDpr
    };
  } catch (err) {
    ignoreExpectedError('offscreen canvas unavailable in constrained environment', err);
    return null;
  }
}

/**
 * Blits a pre-baked offscreen sprite centered on `(x, y)` in logical canvas coordinates.
 */
export function drawSpriteCentered(ctx, sprite, x, y, scaleX = 1, scaleY = scaleX) {
  if (!ctx || !sprite || !sprite.canvas) return false;
  const drawW = sprite.width * scaleX;
  const drawH = sprite.height * scaleY;
  ctx.drawImage(
    sprite.canvas,
    x - sprite.anchorX * scaleX,
    y - sprite.anchorY * scaleY,
    drawW,
    drawH
  );
  return true;
}
