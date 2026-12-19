declare module 'bezier-js' {
  export interface BezierPoint {
    x: number;
    y: number;
    t?: number;
    d?: number;
  }

  export interface BezierRange {
    min: number;
    mid: number;
    max: number;
    size: number;
  }

  export interface BezierBBox {
    x: BezierRange;
    y: BezierRange;
  }

  export interface BezierSplitPair {
    left: Bezier;
    right: Bezier;
    span: BezierPoint[];
  }

  export class Bezier {
    points: BezierPoint[];
    order: number;

    constructor(
      p0: { x: number; y: number },
      p1: { x: number; y: number },
      p2: { x: number; y: number },
      p3?: { x: number; y: number },
    );
    constructor(points: Array<{ x: number; y: number }>);
    constructor(...coords: number[]);

    length(): number;
    get(t: number): BezierPoint;
    compute(t: number): BezierPoint;
    derivative(t: number): BezierPoint;
    normal(t: number): BezierPoint;
    getLUT(steps?: number): BezierPoint[];
    bbox(): BezierBBox;
    project(point: { x: number; y: number }): BezierPoint;
    split(t: number): BezierSplitPair;
    split(t1: number, t2: number): Bezier;
  }
}
