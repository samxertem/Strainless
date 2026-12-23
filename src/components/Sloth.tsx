// The sloth: a calm companion for empty pages, the first start, Ask and finished tasks.
// Drawn in code, so it is sharp at any size and needs no image files.

import type { ReactNode } from 'react';

export type SlothPose = 'wave' | 'hang' | 'nap' | 'read' | 'happy';

const FUR = '#a9c0ae';
const FUR_DARK = '#8fab97';
const FACE = '#f6efe1';
const PATCH = '#7f9b88';
const INK = '#3f4f46';
const BLUSH = '#eec7b4';
const WOOD = '#b99b7c';
const CUSHION = '#dccbb2';
const LEAF = '#7fae8c';
const CLAW = '#e9dfc9';

type Eyes = 'open' | 'closed' | 'happy' | 'down';

/** The head, centred on 0,0; about 84 wide. */
function Head({ eyes, x, y, turn = 0 }: { eyes: Eyes; x: number; y: number; turn?: number }) {
  const eye = (side: -1 | 1) => {
    const cx = 15 * side;
    if (eyes === 'open') return <g><circle cx={cx} cy={-1} r={4.6} fill={INK} /><circle cx={cx + 1.6} cy={-2.8} r={1.5} fill="#fff" /></g>;
    if (eyes === 'down') return <g><circle cx={cx} cy={2} r={4.2} fill={INK} /><circle cx={cx + 0.5} cy={3.4} r={1.3} fill="#fff" /><path d={`M${cx - 6} -1.5 q6 -3 12 0`} fill="none" stroke={INK} strokeWidth={2.2} strokeLinecap="round" /></g>;
    const d = eyes === 'happy' ? `M${cx - 5} 1 q5 -7 10 0` : `M${cx - 5} -1 q5 5 10 0`;
    return <path d={d} fill="none" stroke={INK} strokeWidth={2.6} strokeLinecap="round" />;
  };
  return (
    <g transform={`translate(${x} ${y}) rotate(${turn})`}>
      <ellipse cx={0} cy={0} rx={43} ry={37} fill={FUR} />
      <path d="M-9 -35 q3 -9 9 -6 q2 -6 8 -1 q-1 6 -7 8 z" fill={FUR} />
      <path d="M0 -25 C16 -31 35 -20 35 0 C35 19 18 29 0 29 C-18 29 -35 19 -35 0 C-35 -20 -16 -31 0 -25 Z" fill={FACE} />
      <ellipse cx={-18} cy={1} rx={13.5} ry={8.8} transform="rotate(-24 -18 1)" fill={PATCH} opacity={0.62} />
      <ellipse cx={18} cy={1} rx={13.5} ry={8.8} transform="rotate(24 18 1)" fill={PATCH} opacity={0.62} />
      {eye(-1)}{eye(1)}
      <ellipse cx={-24} cy={14} rx={5} ry={3.2} fill={BLUSH} opacity={0.75} />
      <ellipse cx={24} cy={14} rx={5} ry={3.2} fill={BLUSH} opacity={0.75} />
      <ellipse cx={0} cy={8} rx={6} ry={4.3} fill={INK} />
      <path d={eyes === 'happy' ? 'M-9 15 q9 10 18 0' : 'M-8 15.5 q8 6 16 0'} fill="none" stroke={INK} strokeWidth={2.3} strokeLinecap="round" />
    </g>
  );
}

/** An arm or leg: a thick rounded line that ends in three claws. */
function Limb({ d, end, angle, dark }: { d: string; end: [number, number]; angle: number; dark?: boolean }) {
  return (
    <g>
      <g transform={`translate(${end[0]} ${end[1]}) rotate(${angle})`} stroke={CLAW} strokeWidth={4} strokeLinecap="round" fill="none">
        <path d="M-6 4 q-1 9 2 12" /><path d="M0 5 q0 9 2 13" /><path d="M6 4 q2 8 2 11" />
      </g>
      <path d={d} fill="none" stroke={dark ? FUR_DARK : FUR} strokeWidth={21} strokeLinecap="round" strokeLinejoin="round" />
    </g>
  );
}

const Belly = ({ cx, cy, rx, ry }: { cx: number; cy: number; rx: number; ry: number }) => <ellipse cx={cx} cy={cy} rx={rx} ry={ry} fill={FACE} opacity={0.6} />;
const Leaf = ({ x, y, turn }: { x: number; y: number; turn: number }) => (
  <path d="M0 0 q9 -11 22 -3 q-9 11 -22 3" transform={`translate(${x} ${y}) rotate(${turn})`} fill={LEAF} />
);

/** Holds the branch up: it comes down from the top edge of the picture. */
const Vine = ({ x }: { x: number }) => (
  <g>
    <path d={`M${x} -40 q-7 18 0 36 t0 36`} fill="none" stroke={LEAF} strokeWidth={4} strokeLinecap="round" />
    <Leaf x={x - 1} y={-18} turn={20} /><Leaf x={x} y={6} turn={188} />
  </g>
);

const POSES: Record<SlothPose, ReactNode> = {
  wave: (
    <>
      <ellipse cx={100} cy={184} rx={58} ry={6} fill={INK} opacity={0.08} />
      <Limb d="M78 160 Q62 176 52 172" end={[50, 171]} angle={62} dark />
      <Limb d="M122 160 Q138 176 148 172" end={[150, 171]} angle={-62} dark />
      <ellipse cx={100} cy={138} rx={42} ry={44} fill={FUR} />
      <Belly cx={100} cy={146} rx={25} ry={28} />
      <Limb d="M68 122 Q52 140 66 156" end={[67, 156]} angle={-28} />
      <Limb d="M134 120 Q164 108 160 74" end={[160, 72]} angle={184} />
      <Head eyes="open" x={98} y={72} turn={-5} />
    </>
  ),
  hang: (
    <>
      <Vine x={28} /><Vine x={176} />
      <path d="M4 36 Q60 24 104 33 T196 28" fill="none" stroke={WOOD} strokeWidth={11} strokeLinecap="round" />
      <Leaf x={172} y={26} turn={-32} /><Leaf x={18} y={33} turn={196} /><Leaf x={180} y={36} turn={38} />
      <ellipse cx={112} cy={98} rx={54} ry={33} transform="rotate(-6 112 98)" fill={FUR} />
      <Belly cx={116} cy={86} rx={36} ry={17} />
      <Limb d="M150 88 Q160 60 152 34" end={[152, 32]} angle={182} dark />
      <Limb d="M134 80 Q138 56 130 36" end={[130, 34]} angle={176} />
      <Limb d="M78 84 Q70 58 80 36" end={[80, 34]} angle={184} />
      <Limb d="M60 92 Q42 64 48 36" end={[48, 34]} angle={180} dark />
      <Head eyes="open" x={62} y={124} turn={8} />
    </>
  ),
  nap: (
    <>
      <ellipse cx={104} cy={182} rx={82} ry={6} fill={INK} opacity={0.08} />
      <path d="M34 140 Q104 132 174 140 C196 142 196 180 174 180 Q104 184 34 180 C12 180 12 142 34 140 Z" fill={CUSHION} />
      <path d="M36 171 Q104 176 172 171" fill="none" stroke={WOOD} strokeWidth={2.5} strokeLinecap="round" opacity={0.5} />
      <path d="M62 146 C58 92 100 78 134 92 C164 104 168 132 162 146 Z" fill={FUR} />
      <Limb d="M136 140 Q152 146 166 145" end={[168, 145]} angle={-84} dark />
      <Limb d="M112 140 Q98 152 82 151" end={[80, 151]} angle={84} />
      <Head eyes="closed" x={66} y={116} turn={-9} />
      <g fill={PATCH} fontFamily="inherit" fontWeight={700}>
        <text x={116} y={70} fontSize={17}>z</text><text x={130} y={54} fontSize={21}>z</text><text x={147} y={36} fontSize={26}>z</text>
      </g>
    </>
  ),
  read: (
    <>
      <ellipse cx={100} cy={186} rx={62} ry={6} fill={INK} opacity={0.08} />
      <Limb d="M74 164 Q56 180 44 174" end={[42, 173]} angle={62} dark />
      <Limb d="M126 164 Q144 180 156 174" end={[158, 173]} angle={-62} dark />
      <ellipse cx={100} cy={138} rx={43} ry={44} fill={FUR} />
      <Head eyes="down" x={100} y={74} />
      <path d="M100 122 Q80 112 58 118 L58 158 Q80 152 100 162 Z" fill="#fffaf0" stroke={PATCH} strokeWidth={2.4} strokeLinejoin="round" />
      <path d="M100 122 Q120 112 142 118 L142 158 Q120 152 100 162 Z" fill="#fffaf0" stroke={PATCH} strokeWidth={2.4} strokeLinejoin="round" />
      <path d="M66 128 q14 -3 26 3 M66 137 q14 -3 26 3 M66 146 q12 -3 20 1 M134 128 q-14 -3 -26 3 M134 137 q-14 -3 -26 3 M134 146 q-12 -3 -20 1"
        fill="none" stroke={PATCH} strokeWidth={2} strokeLinecap="round" opacity={0.55} />
      <Limb d="M64 128 Q42 138 56 152" end={[58, 151]} angle={-72} />
      <Limb d="M136 128 Q158 138 144 152" end={[142, 151]} angle={72} />
    </>
  ),
  happy: (
    <>
      <ellipse cx={100} cy={184} rx={58} ry={6} fill={INK} opacity={0.08} />
      <Limb d="M78 160 Q62 176 52 172" end={[50, 171]} angle={62} dark />
      <Limb d="M122 160 Q138 176 148 172" end={[150, 171]} angle={-62} dark />
      <ellipse cx={100} cy={138} rx={42} ry={44} fill={FUR} />
      <Belly cx={100} cy={146} rx={25} ry={28} />
      <Limb d="M66 122 Q36 110 38 78" end={[38, 76]} angle={176} />
      <Limb d="M134 122 Q164 110 162 78" end={[162, 76]} angle={184} />
      <Head eyes="happy" x={100} y={72} />
    </>
  ),
};

/** Set once from the settings; the sloth is decoration, so hiding it never hides information. */
let hidden = false;
export const hideSloth = (hide: boolean) => { hidden = hide; };
export const slothHidden = () => hidden;

/** The hanging one reaches up to the top edge, so put it right under something: the window, a title bar. */
const VIEW_BOX: Partial<Record<SlothPose, string>> = { hang: '0 -36 200 200' };

export function Sloth({ pose, size = 120, className = '' }: { pose: SlothPose; size?: number; className?: string }) {
  if (hidden) return null;
  return (
    <svg viewBox={VIEW_BOX[pose] ?? '0 0 200 200'} width={size} height={size} aria-hidden className={`shrink-0 ${className}`}>
      {POSES[pose]}
    </svg>
  );
}

/** Only the head, for small round places. */
export const SlothFace = ({ size }: { size: number }) => (
  <svg viewBox="-46 -45 92 86" width={size} height={size} aria-hidden><Head eyes="open" x={0} y={0} /></svg>
);
