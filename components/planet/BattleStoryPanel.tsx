"use client";

// components/planet/BattleStoryPanel.tsx
// The battle told back (lib/combat/siege/battle-story.ts): once a planetary
// battle is over, how it went. The result and the one-sentence reason, what it
// cost each side, who won the duel of orders, each side's will to fight round
// by round against the ground the invader held, and the moments it turned on.

import React from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import type { BattleStory, StoryBeat } from '@/lib/combat/siege/battle-story';

type Side = 'attacker' | 'defender';
const SIDE_COLOR: Record<Side, string> = { attacker: '#f87171', defender: '#38bdf8' };
const SIDE_TEXT: Record<Side, string> = { attacker: 'text-red-300', defender: 'text-sky-300' };

const ENDING_LABEL: Record<BattleStory['ending'], string> = {
    capitulated: 'The garrison capitulated',
    stormed: 'The capital was stormed',
    broke: 'The invasion broke',
    destroyed: 'The invasion was destroyed',
    withdrew: 'The invader withdrew',
};

const BEAT_TAG: Record<StoryBeat['kind'], string> = {
    opening: 'LANDING', ground: 'GROUND', strongpoint: 'STRONGPOINT', read: 'READ', bait: 'FEINT', blow: 'BLOW',
    reserve: 'RESERVE', blood: 'LOSSES', will: 'WILL', hunger: 'SUPPLY', ending: 'THE END',
};

/** Will to fight of both sides, and the invader's share of the ground, round by round. */
function Curve({ story }: { story: BattleStory }) {
    const pts = story.curve;
    if (pts.length < 2) return null;
    const W = 560, H = 120, padL = 26, padR = 8, padT = 8, padB = 18;
    const c0 = pts[0].c, c1 = pts[pts.length - 1].c;
    const x = (c: number) => padL + (W - padL - padR) * (c1 === c0 ? 0 : (c - c0) / (c1 - c0));
    const y = (v: number) => padT + (H - padT - padB) * (1 - Math.max(0, Math.min(100, v)) / 100);
    const line = (key: 'a' | 'd' | 'ground') => pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.c).toFixed(1)},${y(p[key]).toFixed(1)}`).join(' ');
    const area = `${line('ground')} L${x(c1).toFixed(1)},${y(0)} L${x(c0).toFixed(1)},${y(0)} Z`;
    return (
        <figure className="m-0">
            <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img"
                aria-label={`Will to fight by round. ${story.names.attacker} ended at ${pts[pts.length - 1].a}%, ${story.names.defender} at ${pts[pts.length - 1].d}%.`}>
                {[0, 50, 100].map(v => (
                    <g key={v}>
                        <line x1={padL} x2={W - padR} y1={y(v)} y2={y(v)} stroke="#1e293b" strokeWidth={1} />
                        <text x={padL - 4} y={y(v) + 3} textAnchor="end" fontSize={8} fill="#64748b" fontFamily="monospace">{v}</text>
                    </g>
                ))}
                <path d={area} fill="#f87171" fillOpacity={0.08} />
                <path d={line('ground')} fill="none" stroke="#94a3b8" strokeWidth={1} strokeDasharray="3 3" />
                <path d={line('a')} fill="none" stroke={SIDE_COLOR.attacker} strokeWidth={2} />
                <path d={line('d')} fill="none" stroke={SIDE_COLOR.defender} strokeWidth={2} />
                <text x={padL} y={H - 4} fontSize={8} fill="#64748b" fontFamily="monospace">round {c0}</text>
                <text x={W - padR} y={H - 4} textAnchor="end" fontSize={8} fill="#64748b" fontFamily="monospace">round {c1}</text>
            </svg>
            <figcaption className="flex flex-wrap gap-x-4 gap-y-0.5 text-[9.5px] text-slate-400">
                <span><span className="inline-block w-3 h-0.5 align-middle mr-1" style={{ background: SIDE_COLOR.attacker }} />{story.names.attacker}: will to fight</span>
                <span><span className="inline-block w-3 h-0.5 align-middle mr-1" style={{ background: SIDE_COLOR.defender }} />{story.names.defender}: will to fight</span>
                <span><span className="inline-block w-3 border-t border-dashed border-slate-400 align-middle mr-1" />ground the invader held (%)</span>
            </figcaption>
        </figure>
    );
}

export default function BattleStoryPanel({ story, viewerFactionId, onClose }: {
    story: BattleStory; viewerFactionId?: string | null; onClose: () => void;
}) {
    const mine: Side | null = viewerFactionId === story.attackerId ? 'attacker' : viewerFactionId === story.defenderId ? 'defender' : null;
    const result = mine ? (mine === story.winner ? 'VICTORY' : 'DEFEAT') : `${story.names[story.winner].toUpperCase()} WON`;
    const resultColor = mine ? (mine === story.winner ? 'text-emerald-300' : 'text-rose-300') : 'text-slate-100';
    React.useEffect(() => {
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [onClose]);
    const sides: Side[] = ['attacker', 'defender'];
    // Over the whole screen, not the board: the surface view sits inside a transformed pane.
    return createPortal(
        <div className="fixed inset-0 z-[70] flex items-start justify-center overflow-y-auto bg-slate-950/80 p-3 sm:p-6" role="dialog" aria-modal="true" aria-label={`The battle of ${story.planetName}`}>
            <div className="w-full max-w-2xl rounded-lg border border-slate-700 bg-slate-950 shadow-2xl">
                <header className="flex items-start justify-between gap-3 px-4 py-3 border-b border-slate-800">
                    <div className="min-w-0">
                        <div className="text-[9px] font-display tracking-[0.2em] text-slate-500 uppercase">The battle of {story.planetName} · {story.rounds} round{story.rounds === 1 ? '' : 's'}</div>
                        <div className={`text-xl font-display tracking-[0.14em] ${resultColor}`}>{result}</div>
                        <div className="text-[11px] text-slate-400">{ENDING_LABEL[story.ending]}.</div>
                    </div>
                    <button onClick={onClose} className="p-1 text-slate-400 hover:text-slate-100" aria-label="Close the battle report"><X size={16} /></button>
                </header>

                <p className="px-4 py-3 text-[13px] leading-snug text-slate-100 border-b border-slate-800">{story.verdict}</p>

                <div className="grid grid-cols-2 gap-px bg-slate-800 border-b border-slate-800">
                    {sides.map(side => {
                        const m = story.men[side];
                        const t = story.duel[side];
                        return (
                            <div key={side} className="bg-slate-950 px-4 py-3">
                                <div className={`text-[10px] font-display tracking-[0.14em] uppercase ${SIDE_TEXT[side]}`}>
                                    {story.names[side]}{mine === side ? ' (you)' : ''}
                                    <span className="text-slate-500"> · {side === 'attacker' ? 'invader' : 'defender'}</span>
                                </div>
                                <dl className="mt-1.5 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-[11px]">
                                    <dt className="text-slate-500">Men</dt>
                                    <dd className="font-mono text-slate-200">{m.start.toLocaleString('en-US')} → {m.end.toLocaleString('en-US')}</dd>
                                    <dt className="text-slate-500">Lost</dt>
                                    <dd className="font-mono text-slate-200">{m.lost.toLocaleString('en-US')}{m.start > 0 ? ` (${Math.round(100 * m.lost / m.start)}%)` : ''}</dd>
                                    <dt className="text-slate-500">Blows read</dt>
                                    <dd className="font-mono text-slate-200">{t.reads}</dd>
                                    <dt className="text-slate-500">Feints that worked</dt>
                                    <dd className="font-mono text-slate-200">{t.baits}</dd>
                                    <dt className="text-slate-500">Fooled</dt>
                                    <dd className="font-mono text-slate-200">{t.fooled}</dd>
                                    <dt className="text-slate-500">Blows that landed</dt>
                                    <dd className="font-mono text-slate-200">{t.landed}</dd>
                                </dl>
                            </div>
                        );
                    })}
                </div>

                {story.curve.length >= 2 && (
                    <div className="px-4 py-3 border-b border-slate-800"><Curve story={story} /></div>
                )}

                <ol className="px-4 py-3 space-y-1.5 list-none m-0">
                    {story.beats.map((b, i) => (
                        <li key={i} className="grid grid-cols-[3.2rem_5.5rem_1fr] gap-2 items-baseline text-[11.5px] leading-snug">
                            <span className="font-mono text-[10px] text-slate-500">Round {b.round}</span>
                            <span className={`text-[8.5px] font-display tracking-[0.14em] ${b.side ? SIDE_TEXT[b.side] : 'text-slate-400'}`}>{BEAT_TAG[b.kind]}</span>
                            <span className={b.kind === 'ending' ? 'text-slate-100 font-semibold' : 'text-slate-300'}>{b.text}</span>
                        </li>
                    ))}
                </ol>
            </div>
        </div>,
        document.body,
    );
}
