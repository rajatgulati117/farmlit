/**
 * Turns boxes drawn on a photo into positions on the balcony floor. The model
 * is good at saying where things are in a picture and poor at judging depth, so
 * it only marks the picture. The floor's four corners give the perspective.
 */

/** Pixels scaled to 0..1000 in both directions, y downwards. */
export interface Point { x: number; y: number }
export interface Box { left: number; top: number; right: number; bottom: number }

/** Where the camera stood. */
export const VIEWS = ['facing_railing', 'railing_on_right', 'railing_on_left'] as const;
export type View = (typeof VIEWS)[number];

/** `side` is any wall or railing. Which one is read from the picture, because the model often names the wrong one. */
export type Anchor = 'floor' | 'side' | 'ceiling';

export interface FloorCorners { nearLeft: Point; nearRight: Point; farRight: Point; farLeft: Point }
/** A typical view, for when the marked corners make no sense. */
const TYPICAL: FloorCorners = { nearLeft: { x: 0, y: 1000 }, nearRight: { x: 1000, y: 1000 }, farRight: { x: 650, y: 550 }, farLeft: { x: 350, y: 550 } };

/** Fractions of the balcony: x from the left end and z from the house wall, as in the contract. */
export interface FloorRect { x: number; z: number; width: number; depth: number }

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

function isUsable({ nearLeft: a, nearRight: b, farRight: c, farLeft: d }: FloorCorners): boolean {
  const corners = [a, b, c, d];
  if (!corners.every((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y))) return false;
  const turns = corners.map((p, i) => {
    const q = corners[(i + 1) % 4], r = corners[(i + 2) % 4];
    return (q.x - p.x) * (r.y - q.y) - (q.y - p.y) * (r.x - q.x);
  });
  return turns.every((turn) => turn < -1000); // convex, the right way round, and not a sliver
}

/**
 * Picture point to floor point, as a homography. `across` is 0 at the picture's
 * left edge of the floor; `away` is 0 at the near edge and 1 at the far edge.
 */
function floorMapper({ nearLeft: a, nearRight: b, farRight: c, farLeft: d }: FloorCorners) {
  // Heckbert's unit square to quadrilateral matrix, then its adjugate for the way back.
  const sx = a.x - b.x + c.x - d.x, sy = a.y - b.y + c.y - d.y;
  const dx1 = b.x - c.x, dx2 = d.x - c.x, dy1 = b.y - c.y, dy2 = d.y - c.y;
  const det = dx1 * dy2 - dx2 * dy1;
  const g = (sx * dy2 - dx2 * sy) / det, h = (dx1 * sy - sx * dy1) / det;
  const m = [b.x - a.x + g * b.x, d.x - a.x + h * d.x, a.x, b.y - a.y + g * b.y, d.y - a.y + h * d.y, a.y, g, h, 1];
  return ({ x, y }: Point) => {
    const u = (m[4] * m[8] - m[5] * m[7]) * x + (m[2] * m[7] - m[1] * m[8]) * y + (m[1] * m[5] - m[2] * m[4]);
    const v = (m[5] * m[6] - m[3] * m[8]) * x + (m[0] * m[8] - m[2] * m[6]) * y + (m[2] * m[3] - m[0] * m[5]);
    const w = (m[3] * m[7] - m[4] * m[6]) * x + (m[1] * m[6] - m[0] * m[7]) * y + (m[0] * m[4] - m[1] * m[3]);
    return { across: u / w, away: v / w };
  };
}

export interface Marked {
  box: Box;
  anchor: Anchor;
  /** How far it sticks out from what it is fixed to, or its depth if it stands on the floor. In feet. */
  reachFt: number;
  /** How long it is, side to side along whatever it is fixed to. In feet. */
  lengthFt: number;
  /** Lies along the floor's edge without hanging over it, such as a door or a kerb. */
  flat?: boolean;
}

/** `sizeFt` is the balcony's length (along the railing) and width (house wall to railing). */
export function placeOnFloor(
  { box, anchor, reachFt, lengthFt, flat }: Marked,
  view: View,
  corners: FloorCorners,
  sizeFt: { length: number; width: number },
): FloorRect {
  const quad = isUsable(corners) ? corners : TYPICAL;
  const locate = floorMapper(quad);
  const facing = view === 'facing_railing';
  const acrossFt = facing ? sizeFt.length : sizeFt.width;
  const awayFt = facing ? sizeFt.width : sizeFt.length;

  let across: [number, number];
  let away: [number, number];
  const middle = (box.left + box.right) / 2;
  const onLeft = middle < quad.farLeft.x;
  if (anchor === 'side' && (onLeft || middle > quad.farRight.x)) {
    // Drop the side of the box nearest the wall straight down to where the wall meets the floor: that is the near end.
    // The other side of the box only marks the far end of flat things. For the rest it is the outer edge, in mid-air,
    // so use the item's length instead.
    const reach = Math.min(1, reachFt / acrossFt);
    const [near, far] = onLeft ? [quad.nearLeft, quad.farLeft] : [quad.nearRight, quad.farRight];
    const awayAt = (x: number) => {
      const t = clamp01((x - near.x) / (far.x - near.x || 1));
      return locate({ x: near.x + t * (far.x - near.x), y: near.y + t * (far.y - near.y) }).away;
    };
    const [wallSide, outerSide] = onLeft ? [box.left, box.right] : [box.right, box.left];
    const start = awayAt(wallSide);
    away = [start, flat ? awayAt(outerSide) : start + lengthFt / awayFt];
    across = onLeft ? [0, reach] : [1 - reach, 1];
  } else if (anchor === 'floor') {
    const left = locate({ x: box.left, y: box.bottom }), right = locate({ x: box.right, y: box.bottom });
    across = [left.across, right.across];
    away = [left.away, left.away + reachFt / awayFt];
    // Something against the far wall can look as if it starts beyond it.
    if (away[1] > 1) away = [1 - reachFt / awayFt, 1];
  } else {
    // Read left to right along the far end of the floor.
    const at = (x: number) => (x - quad.farLeft.x) / (quad.farRight.x - quad.farLeft.x);
    across = [at(box.left), at(box.right)];
    away = [1 - reachFt / awayFt, 1];
    if (anchor === 'ceiling' && !facing) {
      // A beam seen while looking along the balcony is taken to run its whole length, down the side it is nearer to.
      const reach = reachFt / acrossFt;
      across = at(middle) < 0.5 ? [0, reach] : [1 - reach, 1];
      away = [0, 1];
    }
  }

  const [a0, a1] = across.map(clamp01).sort((p, q) => p - q);
  const [w0, w1] = away.map(clamp01).sort((p, q) => p - q);
  if (facing) return { x: a0, z: w0, width: a1 - a0, depth: w1 - w0 };
  // Turning to face a railing on your right puts the far end on your left.
  return view === 'railing_on_right'
    ? { x: 1 - w1, z: a0, width: w1 - w0, depth: a1 - a0 }
    : { x: w0, z: 1 - a1, width: w1 - w0, depth: a1 - a0 };
}
