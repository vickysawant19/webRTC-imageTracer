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
}

interface UseTouchGesturesOptions {
  disabled?: boolean;
  allowRotate?: boolean;
  onGesture: (delta: GestureDelta) => void;
  onGestureStart?: () => void;
  onGestureEnd?: () => void;
}

interface Point {
  x: number;
  y: number;
}

function dist(a: Point, b: Point): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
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
}: UseTouchGesturesOptions) {
  const pointersRef = useRef<Map<number, Point>>(new Map());
  const prevSingleRef = useRef<Point | null>(null);
  const prevPinchRef = useRef<{ dist: number; angle: number; mid: Point } | null>(
    null
  );

  const onPointerDown = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      if (disabled) return;
      // Ignore right click
      if (e.pointerType === "mouse" && e.button !== 0) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (pointersRef.current.size === 1) {
        prevSingleRef.current = { x: e.clientX, y: e.clientY };
        prevPinchRef.current = null;
        onGestureStart?.();
      } else if (pointersRef.current.size === 2) {
        const [a, b] = [...pointersRef.current.values()];
        prevPinchRef.current = {
          dist: Math.max(1, dist(a, b)),
          angle: angleDeg(a, b),
          mid: midpoint(a, b),
        };
        prevSingleRef.current = null;
      }
    },
    [disabled, onGestureStart]
  );

  const onPointerMove = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      if (disabled || !pointersRef.current.has(e.pointerId)) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const width = Math.max(1, rect.width);
      const height = Math.max(1, rect.height);

      pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (pointersRef.current.size === 1) {
        const current = { x: e.clientX, y: e.clientY };
        const prev = prevSingleRef.current;
        if (prev) {
          onGesture({
            dx: current.x - prev.x,
            dy: current.y - prev.y,
            scaleFactor: 1,
            dRotationDeg: 0,
            width,
            height,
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
      if (pointersRef.current.size === 1) {
        const [remaining] = [...pointersRef.current.values()];
        prevSingleRef.current = remaining;
        prevPinchRef.current = null;
      } else if (pointersRef.current.size === 0) {
        prevSingleRef.current = null;
        prevPinchRef.current = null;
        onGestureEnd?.();
      }
    },
    [onGestureEnd]
  );

  const onWheel = useCallback(
    (e: React.WheelEvent<HTMLElement>) => {
      if (disabled) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const scaleFactor = e.deltaY < 0 ? 1.07 : 1 / 1.07;
      onGesture({
        dx: 0,
        dy: 0,
        scaleFactor,
        dRotationDeg: 0,
        width: Math.max(1, rect.width),
        height: Math.max(1, rect.height),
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
