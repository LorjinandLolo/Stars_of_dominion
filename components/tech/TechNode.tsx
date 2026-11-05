"use client";

import React from 'react';
import { Lock, CheckCircle2, FlaskConical, Circle, CircleDashed, Loader2, Ban, Signpost, Hourglass, Building2, Rocket, Crosshair, ScrollText, KeyRound, Sparkles, type LucideIcon } from 'lucide-react';
import type { TechUnlock, UnlockKind } from '@/lib/tech/unlocks';
import type { Tech } from '@/lib/tech/types';
import type { Rect } from './layout';

/**
 * 'pending' is client-only: the research order was accepted by the server but
 * the worker has not yet reported a slot for it through the sync poll. It
 * exists so the node does not snap back to Available for the seconds in between.
 */
/**
 * 'held' is a fork option whose own prerequisites are met but whose tree's
 * tier I is not finished yet (lib/tech/forks.ts forkReadiness).
 */
export type TechNodeStatus = 'unlocked' | 'researching' | 'pending' | 'available' | 'held' | 'locked' | 'closed' | 'unavailable';
export type TechNodeEmphasis = 'normal' | 'highlight' | 'dim';

interface StatusMeta {
    label: string;
    /** Small square used by the legend and the inspector pill. */
    swatch: string;
    card: string;
    title: string;
    /** Resting opacity; locked/unavailable sit back even when nothing is selected. */
    opacity: number;
}

export const STATUS_META: Record<TechNodeStatus, StatusMeta> = {
    unlocked: {
        label: 'Researched',
        swatch: 'bg-indigo-500 border-indigo-300',
        card: 'bg-indigo-950/70 border-indigo-500 shadow-[0_0_14px_rgba(99,102,241,0.3)]',
        title: 'text-indigo-100',
        opacity: 1,
    },
    researching: {
        label: 'Researching',
        swatch: 'bg-amber-500 border-amber-300',
        card: 'bg-amber-950/40 border-amber-500/80 animate-tech-researching',
        title: 'text-amber-100',
        opacity: 1,
    },
    pending: {
        label: 'Authorizing',
        swatch: 'bg-amber-900 border-amber-400 border-dashed',
        // Dashed and glow-less on purpose: it must read as "not yet" next to a
        // researching card, not as a second one.
        card: 'bg-amber-950/30 border-dashed border-amber-400/70 animate-tech-pending',
        title: 'text-amber-100/90',
        opacity: 1,
    },
    available: {
        label: 'Available',
        swatch: 'bg-slate-900 border-slate-200',
        card: 'bg-slate-900 border-slate-300/80 hover:border-indigo-300 hover:bg-slate-800 cursor-pointer shadow-[0_0_10px_rgba(203,213,225,0.15)]',
        title: 'text-slate-100',
        opacity: 1,
    },
    // A fork option another choice ruled out.
    locked: {
        label: 'Path not taken',
        swatch: 'bg-red-950 border-red-800',
        card: 'bg-red-950/30 border-red-900/50',
        title: 'text-red-200/70 line-through decoration-red-500/50',
        opacity: 0.65,
    },
    // Needs a path not taken, directly or further up. Never researchable again
    // this season — it must not look like "not yet".
    closed: {
        label: 'Closed for good',
        swatch: 'bg-black border-red-900/60 border-dashed',
        card: 'bg-black/50 border-dashed border-red-900/40',
        title: 'text-slate-600 line-through decoration-slate-600',
        opacity: 0.5,
    },
    held: {
        label: 'Fork · opens after tier I',
        swatch: 'bg-amber-950 border-amber-700/70 border-dashed',
        card: 'bg-amber-950/20 border-dashed border-amber-700/50',
        title: 'text-amber-200/70',
        opacity: 0.8,
    },
    unavailable: {
        label: 'Prerequisites missing',
        swatch: 'bg-slate-950 border-slate-700',
        card: 'bg-slate-950/80 border-slate-800',
        title: 'text-slate-400',
        opacity: 0.7,
    },
};

/** Legend order. 'pending' is deliberately absent: it lasts a few seconds and the inspector names it. */
export const STATUS_ORDER: TechNodeStatus[] = ['available', 'researching', 'unlocked', 'held', 'unavailable', 'locked', 'closed'];

const DIM_OPACITY = 0.35;

/** One icon per kind of thing a tech opens, shared with the inspector. */
export const UNLOCK_ICON: Record<UnlockKind, { icon: LucideIcon; tint: string; label: string }> = {
    building: { icon: Building2, tint: 'text-emerald-300 border-emerald-400/40 bg-emerald-500/10', label: 'Building' },
    hull: { icon: Rocket, tint: 'text-sky-300 border-sky-400/40 bg-sky-500/10', label: 'Hull' },
    module: { icon: Crosshair, tint: 'text-sky-300 border-sky-400/40 bg-sky-500/10', label: 'Ship module' },
    order: { icon: ScrollText, tint: 'text-violet-300 border-violet-400/40 bg-violet-500/10', label: 'Order' },
    capability: { icon: KeyRound, tint: 'text-violet-300 border-violet-400/40 bg-violet-500/10', label: 'Capability' },
    slot: { icon: FlaskConical, tint: 'text-indigo-300 border-indigo-400/40 bg-indigo-500/10', label: 'Research slot' },
};

/** Lane colour per domain: a thin bar on the card's left edge. */
const TREE_BAR: Record<string, string> = {
    infrastructure: 'bg-amber-400/70',
    economy: 'bg-green-400/70',
    military: 'bg-red-400/70',
    diplomacy: 'bg-blue-400/70',
    espionage: 'bg-violet-400/70',
};

function StatusIcon({ status }: { status: TechNodeStatus }) {
    switch (status) {
        case 'unlocked': return <CheckCircle2 size={13} className="text-indigo-300 shrink-0" />;
        case 'researching': return <FlaskConical size={13} className="text-amber-300 shrink-0" />;
        case 'pending': return <Loader2 size={13} className="text-amber-300 shrink-0 animate-spin motion-reduce:animate-none" />;
        case 'available': return <Circle size={13} className="text-slate-200 shrink-0" />;
        case 'locked': return <Lock size={13} className="text-red-400 shrink-0" />;
        case 'closed': return <Ban size={13} className="text-red-900 shrink-0" />;
        case 'held': return <Hourglass size={13} className="text-amber-500/80 shrink-0" />;
        default: return <CircleDashed size={13} className="text-slate-600 shrink-0" />;
    }
}

interface TechNodeProps {
    tech: Tech;
    rect: Rect;
    status: TechNodeStatus;
    progress?: number;
    selected: boolean;
    emphasis: TechNodeEmphasis;
    /** Set on a fork option: an amber badge, so the choice is visible on the map. */
    fork?: { decided: boolean };
    /** What it opens (lib/tech/unlocks.ts), drawn as icons. */
    unlocks?: TechUnlock[];
    /** A breakthrough on this tech: still to earn, or earned. */
    boost?: 'open' | 'earned';
    /** 1-based place in the research queue. */
    queuePos?: number;
    /** Real hours the research takes, for the card's corner. */
    hours?: number;
    onSelect: (techId: string) => void;
}

export default function TechNode({
    tech,
    rect,
    status,
    progress = 0,
    selected,
    emphasis,
    fork,
    unlocks = [],
    boost,
    queuePos,
    hours,
    onSelect,
}: TechNodeProps) {
    const meta = STATUS_META[status];
    const opacity = emphasis === 'dim' ? DIM_OPACITY : meta.opacity;

    // Selected sits above its highlighted chain, which sits above the rest, so
    // the ring and glow are never clipped by a neighbouring card.
    const layer = selected ? 'z-30' : emphasis === 'highlight' ? 'z-20' : 'z-10';

    return (
        <button
            type="button"
            data-tech-id={tech.id}
            aria-pressed={selected}
            aria-label={`${tech.name}, tier ${tech.tier}, ${meta.label}${queuePos ? `, queued ${queuePos}` : ''}`}
            onClick={() => onSelect(tech.id)}
            className={`
                absolute text-left rounded-lg border-2 overflow-hidden select-none cursor-pointer
                transition-[opacity,box-shadow,border-color,background-color] duration-300
                focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400
                ${meta.card} ${layer}
                ${selected ? 'ring-2 ring-white ring-offset-2 ring-offset-slate-950' : ''}
            `}
            style={{
                left: rect.x,
                top: rect.y,
                width: rect.w,
                height: rect.h,
                opacity,
                outline: !selected && emphasis === 'highlight' ? '1px solid rgba(165,180,252,0.6)' : undefined,
                outlineOffset: 2,
            }}
        >
            <span className={`absolute left-0 inset-y-0 w-1 ${TREE_BAR[tech.tree] ?? 'bg-slate-500'}`} aria-hidden="true" />
            <div className="flex h-full flex-col justify-between py-2 pl-3 pr-2">
                <div className="flex items-start gap-1.5">
                    <h3 className={`flex-1 text-[10px] font-display uppercase tracking-wider leading-tight line-clamp-2 ${meta.title}`}>
                        {tech.name}
                    </h3>
                    {queuePos !== undefined && (
                        <span className="shrink-0 min-w-[16px] h-4 px-1 rounded-full bg-indigo-500 text-white text-[9px] font-mono leading-4 text-center" title={`Queued: ${queuePos}`}>
                            {queuePos}
                        </span>
                    )}
                    <StatusIcon status={status} />
                </div>

                <div className="flex items-center gap-1 min-w-0">
                    {unlocks.slice(0, 4).map(u => {
                        const { icon: Icon, tint } = UNLOCK_ICON[u.kind];
                        return (
                            <span key={`${u.kind}-${u.id}`} className={`shrink-0 inline-flex items-center justify-center w-5 h-5 rounded border ${tint}`} title={`${UNLOCK_ICON[u.kind].label}: ${u.name}`}>
                                <Icon size={11} />
                            </span>
                        );
                    })}
                    {unlocks.length > 4 && <span className="text-[8px] text-slate-500">+{unlocks.length - 4}</span>}
                    {boost && (
                        <span
                            className={`shrink-0 inline-flex items-center justify-center w-5 h-5 rounded border ${boost === 'earned' ? 'border-yellow-300/80 bg-yellow-400/25 text-yellow-200' : 'border-yellow-500/30 text-yellow-600/80'}`}
                            title={boost === 'earned' ? `Breakthrough earned: ${tech.boost?.text}` : `Breakthrough: ${tech.boost?.text}`}
                        >
                            <Sparkles size={11} />
                        </span>
                    )}
                    {fork && (
                        <span
                            className={`shrink-0 inline-flex items-center gap-0.5 text-[8px] font-display uppercase tracking-wider px-1 rounded border ${
                                fork.decided ? 'border-white/10 text-slate-500' : 'border-amber-400/60 bg-amber-500/15 text-amber-300'
                            }`}
                            title={fork.decided ? 'Fork already decided' : 'Fork: choose one — it holds for the season unless you reform it'}
                        >
                            <Signpost size={9} /> Fork
                        </span>
                    )}
                    {hours !== undefined && status !== 'unlocked' && (
                        <span className="ml-auto shrink-0 text-[8px] font-mono text-slate-500" title="Research time at your current pace">
                            {hours < 1 ? '<1h' : `${Math.round(hours)}h`}
                        </span>
                    )}
                </div>
            </div>

            {status === 'researching' && (
                <div className="absolute inset-x-0 bottom-0 h-1 bg-black/50">
                    <div
                        className="h-full bg-amber-400 transition-[width] duration-1000"
                        style={{ width: `${Math.min(100, Math.max(0, progress))}%` }}
                    />
                </div>
            )}
        </button>
    );
}
