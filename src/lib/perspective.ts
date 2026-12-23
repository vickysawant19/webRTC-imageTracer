import type { PerspectiveCorners } from "./protocol";

export const IDENTITY_PERSPECTIVE: PerspectiveCorners = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
];

export function isPerspectiveModified(corners?: PerspectiveCorners): boolean {
  if (!corners || corners.length !== 4) return false;
  const eps = 0.001;
  return corners.some(
    (c, i) =>
      Math.abs(c.x - IDENTITY_PERSPECTIVE[i].x) > eps ||
      Math.abs(c.y - IDENTITY_PERSPECTIVE[i].y) > eps
  );
}

/**
 * Ensures the 4 corner points form a strictly convex clockwise quadrilateral
 * so the projective homography never folds or becomes singular.
 */
export function isConvexQuad(corners: PerspectiveCorners): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = corners[i];
    const b = corners[(i + 1) % 4];
    const c = corners[(i + 2) % 4];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(cross) < 1e-4) return false;
    if (sign === 0) {
      sign = cross > 0 ? 1 : -1;
    } else if ((cross > 0 ? 1 : -1) !== sign) {
      return false;
    }
  }
  return true;
}

/** Solves an 8x8 linear system Ax = b via Gaussian elimination with partial pivoting */
function solve8x8(A: number[][], b: number[]): number[] | null {
  const n = 8;
  const M = A.map((row, i) => [...row, b[i]]);

  for (let col = 0; col < n; col++) {
    let pivot = col;
    let maxVal = Math.abs(M[col][col]);
    for (let row = col + 1; row < n; row++) {
      const v = Math.abs(M[row][col]);
      if (v > maxVal) {
        maxVal = v;
        pivot = row;
      }
    }
    if (maxVal < 1e-10) return null;
    if (pivot !== col) {
      const tmp = M[col];
      M[col] = M[pivot];
      M[pivot] = tmp;
    }

    const diag = M[col][col];
    for (let j = col; j <= n; j++) {
      M[col][j] /= diag;
    }

    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const factor = M[row][col];
      if (factor === 0) continue;
      for (let j = col; j <= n; j++) {
        M[row][j] -= factor * M[col][j];
      }
    }
  }

  return M.map((row) => row[n]);
}

/**
 * Computes a CSS `matrix3d(...)` string mapping the rectangle (0,0)-(w,h)
 * onto the 4 normalized destination corners (TL, TR, BR, BL) with transform-origin: 0 0.
 */
export function computePerspectiveMatrix3d(
  width: number,
  height: number,
  corners?: PerspectiveCorners
): string | null {
  if (!corners || width <= 0 || height <= 0 || !isPerspectiveModified(corners)) {
    return null;
  }

  const src: [number, number][] = [
    [0, 0],
    [width, 0],
    [width, height],
    [0, height],
  ];
  const dst: [number, number][] = corners.map((c) => [c.x * width, c.y * height]);

  const A: number[][] = [];
  const b: number[] = [];

  for (let i = 0; i < 4; i++) {
    const [sx, sy] = src[i];
    const [dx, dy] = dst[i];
    A.push([sx, sy, 1, 0, 0, 0, -dx * sx, -dx * sy]);
    b.push(dx);
    A.push([0, 0, 0, sx, sy, 1, -dy * sx, -dy * sy]);
    b.push(dy);
  }

  const h = solve8x8(A, b);
  if (!h) return null;

  const [h0, h1, h2, h3, h4, h5, h6, h7] = h;
  // Column-major 4x4 projective matrix for CSS matrix3d()
  const mat = [
    h0, h3, 0, h6,
    h1, h4, 0, h7,
    0,  0,  1, 0,
    h2, h5, 0, 1,
  ];

  if (mat.some((v) => !Number.isFinite(v))) return null;
  return `matrix3d(${mat.map((v) => v.toFixed(8)).join(",")})`;
}
