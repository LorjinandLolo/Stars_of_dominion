"use client";

import React from 'react';
import type { Tech } from '@/lib/tech/types';
import { canvasSize, nodeRect, type GridOffset, type Rect } from './layout';

type EdgeKind = 'highlight' | 'active' | 'idle' | 'faint';

interface Edge {
    id: string;
    /** Finished SVG path; the glow and the stroke both trace it. */
    d: string;
    kind: EdgeKind;
}

const EDGE_STYLE: Record<EdgeKind, { stroke: string; glow: string; width: number; opacity: number }> = {
    highlight: { stroke: '#a5b4fc', glow: '#818cf8', width: 2, opacity: 1 },
    active: { stroke: '#6366f1', glow: '#6366f1', width: 1.5, opacity: 1 },
    idle: { stroke: '#334155', glow: '#334155', width: 1.5, opacity: 0.9 },
    faint: { stroke: '#1e293b', glow: '#1e293b', width: 1, opacity: 0.5 },
};

const EDGE_KINDS: EdgeKind[] = ['faint', 'idle', 'active', 'highlight'];

/**
 * The tree reads left to right: every prerequisite sits in an earlier column,
 * so an edge leaves the parent's right side and enters the child's left side
 * with horizontal tangents. A cross-lane edge (another domain feeding this
 * one) bends smoothly between the two rows.
 */
function routeEdge(pr: Rect, cr: Rect): string {
    const from = { x: pr.x + pr.w, y: pr.y + pr.h / 2 };
    const to = { x: cr.x, y: cr.y + cr.h / 2 };
    const bend = Math.max(24, Math.min(90, (to.x - from.x) / 2));
    return `M ${from.x} ${from.y} C ${from.x + bend} ${from.y} ${to.x - bend} ${to.y} ${to.x} ${to.y}`;
}

interface TechConnectorsProps {
    techs: Tech[];
    offset: GridOffset;
    unlockedTechIds: string[];
    /** Selected tech plus every ancestor; edges inside this set light up. */
    chainIds: ReadonlySet<string>;
    selectedId: string | null;
}

export default function TechConnectors({
    techs,
    offset,
    unlockedTechIds,
    chainIds,
    selectedId,
}: TechConnectorsProps) {
    const size = canvasSize(techs, offset);
    const byId = new Map(techs.map(t => [t.id, t] as const));
    const unlocked = new Set(unlockedTechIds);

    const edges: Edge[] = [];
    for (const tech of techs) {
        for (const preId of tech.prerequisites ?? []) {
            const parent = byId.get(preId);
            if (!parent) continue;
            const pr = nodeRect(parent, offset);
            const cr = nodeRect(tech, offset);

            let kind: EdgeKind;
            if (selectedId) {
                // Unlock edges leave the selected node; chain edges join two ancestors.
                const inChain = parent.id === selectedId || (chainIds.has(parent.id) && chainIds.has(tech.id));
                kind = inChain ? 'highlight' : 'faint';
            } else {
                kind = unlocked.has(parent.id) ? 'active' : 'idle';
            }

            edges.push({
                id: `${parent.id}-${tech.id}`,
                d: routeEdge(pr, cr),
                kind,
            });
        }
    }
    // Brighter edges paint last so a highlighted path is never crossed out by a faint one.
    edges.sort((a, b) => EDGE_KINDS.indexOf(a.kind) - EDGE_KINDS.indexOf(b.kind));

    return (
        <svg
            className="absolute left-0 top-0 pointer-events-none"
            width={size.w}
            height={size.h}
            aria-hidden="true"
        >
            <defs>
                {EDGE_KINDS.map(kind => (
                    <marker
                        key={kind}
                        id={`tech-arrow-${kind}`}
                        markerWidth="6"
                        markerHeight="4"
                        refX="5"
                        refY="2"
                        orient="auto"
                    >
                        <polygon points="0 0, 6 2, 0 4" fill={EDGE_STYLE[kind].stroke} />
                    </marker>
                ))}
            </defs>

            {edges.map(edge => {
                const style = EDGE_STYLE[edge.kind];
                return (
                    <g key={edge.id} opacity={style.opacity} className="transition-opacity duration-300">
                        {edge.kind !== 'faint' && (
                            <path d={edge.d} fill="none" stroke={style.glow} strokeOpacity={0.25} strokeWidth={style.width + 3} />
                        )}
                        <path
                            d={edge.d}
                            fill="none"
                            stroke={style.stroke}
                            strokeWidth={style.width}
                            markerEnd={`url(#tech-arrow-${edge.kind})`}
                        />
                    </g>
                );
            })}
        </svg>
    );
}
