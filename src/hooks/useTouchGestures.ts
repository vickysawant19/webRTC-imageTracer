"use client";

import type React from "react";
import { useCallback, useRef } from "react";

export interface GestureDelta {
  dx: number;
  dy: number;
  scaleFactor: number;
  dRotationDeg: number;
  /** Container width/height at the time of the gesture */
  width: number;
  height: number;
  /** Focal point relative to container center in px (for cursor/pinch-anchored zoom) */
  focalX: number;
  focalY: number;
}

interface UseTouchGesturesOptions {
  disabled?: boolean;
  allowRotate?: boolean;
  onGesture: (delta: GestureDelta) => void;
  onGestureStart?: () => void;
  onGestureEnd?: () => void;
  onDoubleTap?: (point: { focalX: number; focalY: number; width: number; height: number }) => void;
}

interface Point {
  x: number;
  y: number;
}

function dist(a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  return Math.sqrt(dx * dx + dy * dy);
}

function angleDeg(a: Point, b: Point): number {
  return (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
}

function midpoint(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

export function useTouchGestures({
  disabled = false,
  allowRotate = true,
  onGesture,
  onGestureStart,
  onGestureEnd,
  onDoubleTap,
}: UseTouchGesturesOptions) {
  const pointersRef = useRef<Map<number, Point>>(new Map());
  const prevSingleRef = useRef<Point | null>(null);
  const prevPinchRef = useRef<{ dist: number; angle: number; mid: Point } | null>(
    null
  );
  // Cached rect per gesture session to avoid getBoundingClientRect() layout thrashing on 120Hz pointermove
  const rectRef = useRef<{ left: number; top: number; width: number; height: number } | null>(
    null
  );
  const downOriginRef = useRef<{ x: number; y: number; ts: number; moved: boolean } | null>(
    null
  );
  const lastTapRef = useRef<{ x: number; y: number; ts: number } | null>(null);

  const captureRect = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    rectRef.current = {
      left: r.left,
      top: r.top,
      width: Math.max(1, r.width),
      height: Math.max(1, r.height),
    };
    return rectRef.current;
  };

  const onPointerDown = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      if (disabled) return;
      if (e.pointerType === "mouse" && e.button !== 0) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      captureRect(e.currentTarget);
      pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (pointersRef.current.size === 1) {
        prevSingleRef.current = { x: e.clientX, y: e.clientY };
        prevPinchRef.current = null;
        downOriginRef.current = {
          x: e.clientX,
          y: e.clientY,
          ts: performance.now(),
          moved: false,
        };
        onGestureStart?.();
      } else if (pointersRef.current.size === 2) {
        const [a, b] = [...pointersRef.current.values()];
        prevPinchRef.current = {
          dist: Math.max(1, dist(a, b)),
          angle: angleDeg(a, b),
          mid: midpoint(a, b),
        };
        prevSingleRef.current = null;
        downOriginRef.current = null;
      }
    },
    [disabled, onGestureStart]
  );

  const onPointerMove = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      if (disabled || !pointersRef.current.has(e.pointerId)) return;
      const rect = rectRef.current ?? captureRect(e.currentTarget);
      const { left, top, width, height } = rect;
      const centerX = left + width / 2;
      const centerY = top + height / 2;

      pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (pointersRef.current.size === 1) {
        const current = { x: e.clientX, y: e.clientY };
        if (downOriginRef.current && !downOriginRef.current.moved) {
          if (dist(downOriginRef.current, current) > 10) {
            downOriginRef.current.moved = true;
          }
        }
        const prev = prevSingleRef.current;
        if (prev) {
          onGesture({
            dx: current.x - prev.x,
            dy: current.y - prev.y,
            scaleFactor: 1,
            dRotationDeg: 0,
            width,
            height,
            focalX: current.x - centerX,
            focalY: current.y - centerY,
          });
        }
        prevSingleRef.current = current;
      } else if (pointersRef.current.size >= 2) {
        const [a, b] = [...pointersRef.current.values()];
        const currentDist = Math.max(1, dist(a, b));
        const currentAngle = angleDeg(a, b);
        const currentMid = midpoint(a, b);
        const prev = prevPinchRef.current;

        if (prev) {
          let dAngle = currentAngle - prev.angle;
          if (dAngle > 180) dAngle -= 360;
          if (dAngle < -180) dAngle += 360;

          onGesture({
            dx: currentMid.x - prev.mid.x,
            dy: currentMid.y - prev.mid.y,
            scaleFactor: currentDist / prev.dist,
            dRotationDeg: allowRotate ? dAngle : 0,
            width,
            height,
            focalX: currentMid.x - centerX,
            focalY: currentMid.y - centerY,
          });
        }

        prevPinchRef.current = {
          dist: currentDist,
          angle: currentAngle,
          mid: currentMid,
        };
      }
    },
    [allowRotate, disabled, onGesture]
  );

  const releasePointer = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      if (!pointersRef.current.has(e.pointerId)) return;
      pointersRef.current.delete(e.pointerId);

      // Detect clean double-tap when lifting single pointer without drag
      if (
        pointersRef.current.size === 0 &&
        onDoubleTap &&
        downOriginRef.current &&
        !downOriginRef.current.moved
      ) {
        const now = performance.now();
        const prevTap = lastTapRef.current;
        const rect = rectRef.current ?? captureRect(e.currentTarget);
        if (
          prevTap &&
          now - prevTap.ts < 300 &&
          dist(prevTap, { x: e.clientX, y: e.clientY }) < 36
        ) {
          lastTapRef.current = null;
          onDoubleTap({
            focalX: e.clientX - (rect.left + rect.width / 2),
            focalY: e.clientY - (rect.top + rect.height / 2),
            width: rect.width,
            height: rect.height,
          });
        } else {
          lastTapRef.current = { x: e.clientX, y: e.clientY, ts: now };
        }
      }

      if (pointersRef.current.size === 1) {
        const [remaining] = [...pointersRef.current.values()];
        prevSingleRef.current = remaining;
        prevPinchRef.current = null;
      } else if (pointersRef.current.size === 0) {
        prevSingleRef.current = null;
        prevPinchRef.current = null;
        downOriginRef.current = null;
        rectRef.current = null;
        onGestureEnd?.();
      }
    },
    [onDoubleTap, onGestureEnd]
  );

  const onWheel = useCallback(
    (e: React.WheelEvent<HTMLElement>) => {
      if (disabled) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const width = Math.max(1, rect.width);
      const height = Math.max(1, rect.height);
      const scaleFactor = e.deltaY < 0 ? 1.07 : 1 / 1.07;
      onGesture({
        dx: 0,
        dy: 0,
        scaleFactor,
        dRotationDeg: 0,
        width,
        height,
        focalX: e.clientX - (rect.left + width / 2),
        focalY: e.clientY - (rect.top + height / 2),
      });
    },
    [disabled, onGesture]
  );

  return {
    onPointerDown,
    onPointerMove,
    onPointerUp: releasePointer,
    onPointerCancel: releasePointer,
    onWheel,
  };
}

