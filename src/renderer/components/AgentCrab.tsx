// SPDX-License-Identifier: MIT
// Copyright (c) 2026 johnnyvizz

import type { AgentStatus } from '../../shared/delivery.ts';
import type { AgentCostume, ModelFamily } from '../state/deliveryView.ts';

type Mood = 'run' | 'done' | 'still' | 'sad' | 'rest';
type Part = 'bd' | 'la' | 'lb' | 'it' | 'ant' | 'star' | 'gl' | 'pan' | 'egg' | 'flag' | 'tear';
type Pixel = { x: number; y: number; w: number; h: number; color: string };
type Fill = (x: number, y: number, w: number, h: number, color: string, part?: Part) => void;

const MOODS: Record<AgentStatus, Mood> = { running: 'run', paused: 'rest', completed: 'done', failed: 'still', stopped: 'sad' };
const LEG_PARTS: readonly Part[] = ['la', 'lb'];

const COSTUME_COLORS: Record<AgentCostume, string> = {
  fable: '#7F77DD',
  heavy: '#D85A30',
  careful: '#BA7517',
  medium: '#378ADD',
  light: '#D6457A',
  explore: '#888780',
  other: '#888780',
};

const SHELL_COLORS: Record<ModelFamily, string> = { fable: '#A9472A', mythos: '#A9472A', opus: '#D97757', sonnet: '#E9A486', haiku: '#E3B57A' };
const UNKNOWN_SHELL = '#9E8E86';
const INK = '#1F1E1D';
const TEAR = '#7FB3E6';
const CLOUD = '#8E929A';
const SITTING_DROP = 3;
const FIREWORKS: ReadonlyArray<readonly [x: number, y: number, color: string]> = [
  [3, 1, '#F5C542'],
  [27, -2, '#FF6AC1'],
  [15, -9, '#57C7FF'],
];
const FIREWORK_RAYS: ReadonlyArray<readonly [dx: number, dy: number]> = [[0, 0], [0, -3], [2, -2], [3, 0], [2, 2], [0, 3], [-2, 2], [-3, 0], [-2, -2]];
const RAIN_DROPS: ReadonlyArray<readonly [x: number, y: number]> = [[2, -2], [4, -1], [6, -2]];
const SNORE_STROKES: ReadonlyArray<readonly [dx: number, dy: number, w: number]> = [[0, 0, 3], [1, 1, 1], [0, 2, 3]];
const SNORES: ReadonlyArray<readonly [x: number, y: number]> = [[27, 2], [30, -3], [33, -8]];

export function AgentCrab({ costume, modelFamily, status }: { costume: AgentCostume; modelFamily: ModelFamily | null; status: AgentStatus }) {
  const mood = MOODS[status];
  const parts = paintCrab(costume, modelFamily === null ? UNKNOWN_SHELL : SHELL_COLORS[modelFamily], mood);
  const propParts = [...parts.keys()].filter((part) => part !== 'bd' && !LEG_PARTS.includes(part));
  return (
    <svg className="crab" width="44" height="42" viewBox="-1 -11 38 38" shapeRendering="crispEdges" aria-hidden="true">
      {mood === 'done' && <Fireworks />}
      <g className={`crab-c-${costume} crab-${mood}`} transform={mood === 'rest' ? `translate(0,${SITTING_DROP})` : undefined}>
        <g className="crab-bd">
          <Pixels pixels={parts.get('bd') ?? []} />
          {propParts.map((part) => (
            <g key={part} className={`crab-${part}`}>
              <Pixels pixels={parts.get(part) ?? []} />
            </g>
          ))}
        </g>
        {mood !== 'rest' &&
          LEG_PARTS.map((part) => (
            <g key={part} className={`crab-${part}`}>
              <Pixels pixels={parts.get(part) ?? []} />
            </g>
          ))}
      </g>
      {mood === 'sad' && <RainCloud />}
      {mood === 'rest' && <Snores />}
    </svg>
  );
}

function Pixels({ pixels }: { pixels: Pixel[] }) {
  return (
    <>
      {pixels.map((pixel, index) => (
        <rect key={index} x={pixel.x} y={pixel.y} width={pixel.w} height={pixel.h} fill={pixel.color} />
      ))}
    </>
  );
}

function Fireworks() {
  return (
    <>
      {FIREWORKS.map(([x, y, color], index) => (
        <g key={index} className={`crab-boom crab-boom-${index + 1}`}>
          {FIREWORK_RAYS.map(([dx, dy]) => (
            <rect key={`${dx},${dy}`} x={x + dx} y={y + dy} width="1" height="1" fill={color} />
          ))}
        </g>
      ))}
    </>
  );
}

function RainCloud() {
  return (
    <g className="crab-cloud">
      <rect x="1" y="-5" width="6" height="2" fill={CLOUD} />
      <rect x="2" y="-6" width="4" height="1" fill={CLOUD} />
      {RAIN_DROPS.map(([x, y], index) => (
        <rect key={index} className={`crab-drop crab-drop-${index + 1}`} x={x} y={y} width="1" height="1" fill={TEAR} />
      ))}
    </g>
  );
}

function Snores() {
  return (
    <>
      {SNORES.map(([x, y], index) => (
        <g key={index} className={`crab-zz crab-zz-${index + 1}`}>
          {SNORE_STROKES.map(([dx, dy, w]) => (
            <rect key={`${dx},${dy}`} x={x + dx} y={y + dy} width={w} height="1" fill={CLOUD} />
          ))}
        </g>
      ))}
    </>
  );
}

function paintCrab(costume: AgentCostume, shell: string, mood: Mood): Map<Part, Pixel[]> {
  const parts = new Map<Part, Pixel[]>([['bd', []]]);
  const fill: Fill = (x, y, w, h, color, part = 'bd') => {
    parts.set(part, [...(parts.get(part) ?? []), { x, y, w, h, color }]);
  };
  COSTUMES[costume](fill, COSTUME_COLORS[costume], shell, mood);
  return parts;
}

function stamp(fill: Fill, x: number, y: number, rows: string[], colors: Record<string, string>, part?: Part): void {
  rows.forEach((row, dy) =>
    [...row].forEach((key, dx) => {
      const color = colors[key];
      if (color !== undefined) fill(x + dx, y + dy, 1, 1, color, part);
    }),
  );
}

function crabBody(fill: Fill, shell: string, mood: Mood, raisedArm = 0, armPart?: Part): void {
  fill(7, 10, 16, 12, shell);
  fill(3, 14, 4, 4, shell);
  fill(23, 14 + raisedArm, 4, 4, shell, armPart);
  drawFace(fill, mood);
  fill(7, 22, 2, 4, shell, 'la');
  fill(17, 22, 2, 4, shell, 'la');
  fill(11, 22, 2, 4, shell, 'lb');
  fill(21, 22, 2, 4, shell, 'lb');
}

function drawFace(fill: Fill, mood: Mood): void {
  if (mood === 'sad') {
    fill(9, 13, 2, 1, INK);
    fill(19, 13, 2, 1, INK);
    fill(8, 12, 1, 1, INK);
    fill(21, 12, 1, 1, INK);
    fill(13, 17, 4, 1, INK);
    fill(12, 18, 1, 1, INK);
    fill(17, 18, 1, 1, INK);
    fill(9, 15, 1, 2, TEAR, 'tear');
    return;
  }
  if (mood === 'rest') {
    fill(9, 13, 2, 1, INK);
    fill(19, 13, 2, 1, INK);
    return;
  }
  fill(9, 12, 2, 2, INK);
  fill(19, 12, 2, 2, INK);
}

const COSTUMES: Record<AgentCostume, (fill: Fill, accent: string, shell: string, mood: Mood) => void> = {
  fable: (fill, accent, shell, mood) => {
    crabBody(fill, shell, mood);
    fill(6, 7, 18, 1, '#E6E8EE');
    fill(5, 8, 1, 14, '#E6E8EE');
    fill(24, 8, 1, 14, '#E6E8EE');
    fill(6, 22, 18, 1, '#C9CCD2');
    fill(6, 8, 18, 14, 'rgba(169,214,245,.32)');
    fill(8, 9, 2, 1, '#FFFFFF');
    fill(8, 10, 1, 2, '#FFFFFF');
    fill(14, 4, 2, 3, '#C9CCD2');
    fill(14, 2, 2, 2, accent, 'ant');
    fill(13, 18, 4, 2, accent);
    fill(27, 3, 1, 3, '#F5C542', 'star');
    fill(26, 4, 3, 1, '#F5C542', 'star');
  },
  heavy: (fill, accent, shell, mood) => {
    crabBody(fill, shell, mood, -4, 'it');
    stamp(fill, 6, 3, ['......bbbbbb......', '....bbcbbcbbbb....', '...bbbbbbbbbbbb...', '..bcbbcbbcbbcbbb..', '.bbbbbbbbbbbbbbbb.', 'dddddddddddddddddd'], { b: '#7A4A26', c: '#A0703F', d: '#5A3519' });
    fill(6, 9, 18, 1, accent);
    stamp(fill, 23, 1, ['.kkk.', 'k...k', 'k...k', 'k...k', '.kkk.'], { k: '#3A3A3C' }, 'it');
    fill(24, 2, 3, 3, 'rgba(169,214,245,.7)', 'it');
    fill(25, 6, 1, 4, '#7A4A26', 'it');
    fill(24, 2, 1, 1, '#FFFFFF', 'gl');
  },
  careful: (fill, accent, shell, mood) => {
    crabBody(fill, shell, mood);
    stamp(fill, 6, 4, ['.....yyyyyyyy.....', '...yyyyyhhyyyyy...', '..yyyyyyhhyyyyyy..', '..yyyyyyhhyyyyyy..', '.yyyyyyyhhyyyyyyy.', 'dddddddddddddddddd'], { y: '#F5C542', h: '#FBE08A', d: '#C99A1E' });
    fill(13, 5, 4, 2, accent);
    stamp(fill, 0, 10, ['.s.s', 'sss.', '.s..', '.s..'], { s: '#8E929A' }, 'it');
  },
  medium: (fill, accent, shell, mood) => {
    crabBody(fill, shell, mood, -4, 'pan');
    stamp(
      fill,
      6,
      0,
      ['........lll.......', '.......lllll......', '.wwwwgwwwwwwgwwwww', 'wwwwwwwwwwwwwwwwww', 'wwwwwwwwwwwwwwwwww', 'wwwwwgwwwwwggwwwww', '.wwwwgwwwwwggwwwww', '.dddbbbbbbbbbbbbb.', '.dddbbbbbbbbbbbbb.', '.dddbbbbbbbbbbbbb.'],
      { w: '#F4F3EE', l: '#F7F6F2', g: '#D2D1C8', b: accent, d: '#B45F43' },
    );
    fill(22, 8, 7, 2, '#4A4A48', 'pan');
    fill(26, 10, 1, 1, '#4A4A48', 'pan');
    fill(24, 7, 3, 1, '#F5B731', 'egg');
  },
  light: (fill, accent, shell, mood) => {
    crabBody(fill, shell, mood, -4);
    stamp(fill, 6, 5, ['....rrrrrrrrrr....', '..rrrrrrwwrrrrrr..', '.rrrrrrrwwrrrrrrr.', '.rrrrrrrwwrrrrrrr.', '.rrrrrrrwwrrrrrrr.', '.kkkkkkkkkkkkkkkkr'], { r: accent, w: '#F8F6F1', k: INK });
    fill(25, 1, 1, 9, '#8E929A');
    stamp(fill, 26, 1, ['wkwk', 'kwkw', 'wkwk'], { w: '#F8F6F1', k: INK }, 'flag');
  },
  explore: (fill, _accent, shell, mood) => {
    crabBody(fill, shell, mood);
    stamp(fill, 5, 3, ['.kk..............kk.', '.kkk....kkkk....kkk.', '..kkkkkkkwwkkkkkkk..', '..kkkkkkkkkkkkkkkk..', '.gggggggggggggggggg.'], { k: '#55514C', w: '#F8F6F1', g: '#F5C542' });
    fill(7, 11, 11, 1, INK);
    fill(18, 11, 4, 3, INK);
    fill(27, 6, 1, 9, '#C9CCD2', 'it');
    fill(26, 15, 3, 1, '#7A4A26', 'it');
  },
  other: (fill, _accent, shell, mood) => crabBody(fill, shell, mood),
};
