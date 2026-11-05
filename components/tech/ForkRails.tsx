"use client";

// components/tech/ForkRails.tsx
// Draws each fork of no return on the canvas: a rail beside the options with a
// spur to every option and a label at its start. In the left-to-right tree a
// fork's options usually share a column, so the rail runs down their left
// edge; options in different columns get a rail above them instead. A box
// around them would swallow unrelated cards; a rail only touches the options.

import React from 'react';
import type { Tech } from '@/lib/tech/types';
import { forkLabel, type Fork } from '@/lib/tech/forks';
import { NODE_H, NODE_W, nodeRect, type GridOffset, type Rect } from './layout';

interface ForkRailsProps {
    forks: Fork[];
    offset: GridOffset;
    /** The option an empire committed to, per fork group. */
    choices: ReadonlyMap<string, Tech>;
    width: number;
    height: number;
}

const RAIL_ABOVE = 18;
/** Gap between a stacked fork's rail and its options' left edge. */
const RAIL_BESIDE = 14;

/** Rail and spur segments for one fork; the spurs are listed in option order. */
function railGeometry(rects: Rect[]): { rail: [number, number, number, number]; spurs: [number, number, number, number][] } {
    const stacked = rects.every(r => r.x === rects[0].x);
    if (stacked) {
        const x = rects[0].x - RAIL_BESIDE;
        const ys = rects.map(r => r.y + NODE_H / 2);
        return {
            rail: [x, Math.min(...ys), x, Math.max(...ys)],
            spurs: rects.map(r => [x, r.y + NODE_H / 2, r.x, r.y + NODE_H / 2]),
        };
    }
    const railY = Math.min(...rects.map(r => r.y)) - RAIL_ABOVE;
    const xs = rects.map(r => r.x + NODE_W / 2);
    return {
        rail: [Math.min(...xs), railY, Math.max(...xs), railY],
        spurs: rects.map(r => [r.x + NODE_W / 2, railY, r.x + NODE_W / 2, r.y]),
    };
}

export default function ForkRails({ forks, offset, choices, width, height }: ForkRailsProps) {
    return (
        <>
            <svg className="absolute inset-0 pointer-events-none" width={width} height={height} aria-hidden="true">
                {forks.map(fork => {
                    const chosen = choices.get(fork.group);
                    const rects = fork.options.map(o => nodeRect(o, offset));
                    const { rail, spurs } = railGeometry(rects);
                    const stroke = chosen ? 'rgba(148,163,184,0.45)' : 'rgba(251,191,36,0.85)';
                    return (
                        <g key={fork.group}>
                            <line
                                x1={rail[0]} y1={rail[1]} x2={rail[2]} y2={rail[3]}
                                stroke={stroke} strokeWidth={2} strokeDasharray={chosen ? undefined : '8 6'}
                            />
                            {fork.options.map((option, i) => {
                                const [x1, y1, x2, y2] = spurs[i];
                                const taken = chosen?.id === option.id;
                                const lost = !!chosen && !taken;
                                return (
                                    <line
                                        key={option.id}
                                        x1={x1} y1={y1} x2={x2} y2={y2}
                                        stroke={lost ? 'rgba(127,29,29,0.6)' : taken ? 'rgba(129,140,248,0.9)' : stroke}
                                        strokeWidth={taken ? 3 : 2}
                                        strokeDasharray={lost ? '3 5' : undefined}
                                    />
                                );
                            })}
                        </g>
                    );
                })}
            </svg>
            {forks.map(fork => {
                const chosen = choices.get(fork.group);
                const rects = fork.options.map(o => nodeRect(o, offset));
                const top = Math.min(...rects.map(r => r.y));
                const left = Math.min(...rects.map(r => r.x));
                // A stacked fork's label sits in the row gap just above its top option.
                const stacked = rects.every(r => r.x === rects[0].x);
                return (
                    <div
                        key={fork.group}
                        className={`absolute z-[5] pointer-events-none whitespace-nowrap px-2 py-0.5 rounded-full border text-[9px] font-display uppercase tracking-[0.18em] ${
                            chosen
                                ? 'bg-slate-950/90 border-white/10 text-slate-400'
                                : 'bg-amber-950/90 border-amber-400/60 text-amber-200'
                        }`}
                        style={{ left, top: stacked ? top - 19 : top - RAIL_ABOVE - 22 }}
                    >
                        {chosen
                            ? `${forkLabel(fork)} · chose ${chosen.name}`
                            : `${forkLabel(fork)} · choose one of ${fork.options.length} · for the season`}
                    </div>
                );
            })}
        </>
    );
}
