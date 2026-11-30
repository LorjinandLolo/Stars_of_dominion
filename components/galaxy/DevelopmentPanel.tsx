"use client";

// components/galaxy/DevelopmentPanel.tsx
// The development ladder on the planet card (lib/development/ladder.ts): the
// rung a world stands on, what the next one needs and changes, and the order
// that starts the works. The badge shows on anyone's world: how built-up a
// place is can be seen from orbit.

import React from 'react';
import { Building2, Check, ChevronUp, X } from 'lucide-react';
import { useUIStore } from '@/lib/store/ui-store';
import { dispatchOrder } from '@/lib/multiplayer/order-client';
import {
    TOP_TIER, durationText, raiseBlocked, raiseChecks, raiseProgress, rung, rungChanges, tierCeiling, tierOf,
    raiseCost,
} from '@/lib/development/ladder';

/** "7 · DEVELOPED WORLD" for any owned world. */
export function DevelopmentBadge({ planet }: { planet: any }) {
    const tier = tierOf(planet);
    if (tier <= 0) return null;
    const r = rung(tier);
    return (
        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-cyan-500/40 bg-cyan-500/10 text-[8px] font-bold tracking-wider text-cyan-200"
            title={`${r.name}: rung ${tier} of ${TOP_TIER} on the development ladder. ${r.blurb}`}>
            <Building2 size={9} /> {tier} · {r.name.toUpperCase()}
        </span>
    );
}

export default function DevelopmentPanel({ planet }: { planet: any }) {
    const pf = useUIStore(s => s.playerFactionId);
    const factions = useUIStore(s => s.factions) as Record<string, any>;
    const nowSeconds = useUIStore(s => s.nowSeconds) as number;
    const [busy, setBusy] = React.useState(false);
    const [open, setOpen] = React.useState(false);
    if (!pf || planet.ownerId !== pf) return null;

    const tier = tierOf(planet);
    if (tier <= 0) return null;
    const here = rung(tier);
    const raising = planet.development?.raising;
    const progress = raiseProgress(planet, nowSeconds ?? 0);
    const atTop = tier >= TOP_TIER || tier >= tierCeiling(planet);
    // The price and the time are the owner's: research can cut both (lib/tech/perks.ts).
    const next = atTop ? null : { ...rung(tier + 1), ...raiseCost(planet) };
    const checks = raiseChecks(planet);
    const blocked = raiseBlocked(planet);
    const reserves = (factions?.[pf]?.reserves ?? {}) as Record<string, number>;
    const short = next
        ? (reserves.CREDITS ?? 0) < next.credits ? `Needs ${next.credits.toLocaleString('en-US')} credits.`
        : (reserves.METALS ?? 0) < next.metals ? `Needs ${next.metals.toLocaleString('en-US')} metals.` : null
        : null;
    const send = async () => {
        if (!next) return;
        setBusy(true);
        try { await dispatchOrder({ actionId: 'DEV_RAISE_WORLD', factionId: pf, payload: { planetId: planet.id }, label: `Raising ${planet.name} to a ${next.name}` }); } finally { setBusy(false); }
    };

    return (
        <div className="mt-1.5 rounded border border-cyan-500/25 bg-cyan-950/20" onClick={e => e.stopPropagation()}>
            <button onClick={() => setOpen(o => !o)} aria-expanded={open}
                className="w-full flex items-center justify-between gap-2 px-2 py-1.5 text-left"
                title={here.blurb}>
                <span className="flex items-center gap-1.5 text-[9px] font-bold tracking-wider text-cyan-200">
                    <Building2 size={10} /> {here.name.toUpperCase()}
                    <span className="font-mono font-normal text-cyan-400/70">rung {tier}/{TOP_TIER}</span>
                </span>
                <span className="flex items-center gap-0.5" aria-hidden>
                    {Array.from({ length: TOP_TIER }, (_, i) => (
                        <span key={i} className={`h-1.5 w-1 rounded-sm ${i < tier ? 'bg-cyan-400' : raising && i === tier ? 'bg-amber-400 animate-pulse' : 'bg-slate-700'}`} />
                    ))}
                </span>
            </button>

            {raising && progress != null && (
                <div className="px-2 pb-2">
                    <div className="flex justify-between text-[9px] text-amber-200">
                        <span>Works under way: {rung(raising.to).name}</span>
                        <span className="font-mono">{durationText(Math.max(0, raising.completesAt - (nowSeconds ?? 0)))} left</span>
                    </div>
                    <div className="mt-1 h-1 rounded bg-slate-800 overflow-hidden" role="progressbar" aria-valuenow={Math.round(progress * 100)} aria-valuemin={0} aria-valuemax={100}>
                        <div className="h-full bg-amber-400" style={{ width: `${Math.round(progress * 100)}%` }} />
                    </div>
                </div>
            )}

            {open && (
                <div className="px-2 pb-2 space-y-1.5 text-[9.5px] text-slate-300">
                    <p className="text-slate-400">{here.blurb}</p>
                    {atTop && <p className="text-cyan-200">{tier >= TOP_TIER ? 'There is nothing above this.' : `A ${planet.size ?? 'small'} world cannot grow past this.`}</p>}
                    {next && !raising && (
                        <>
                            <div className="text-[8.5px] font-bold tracking-wider text-slate-500 uppercase">Next: {next.name}</div>
                            <ul className="space-y-0.5 list-none m-0 p-0">
                                {checks.map(c => (
                                    <li key={c.label} className={`flex items-center gap-1.5 ${c.ok ? 'text-emerald-300' : 'text-rose-300'}`}>
                                        {c.ok ? <Check size={10} /> : <X size={10} />}
                                        <span className="flex-1">{c.label}</span>
                                        <span className="font-mono">{c.have} / {c.need}</span>
                                    </li>
                                ))}
                            </ul>
                            <ul className="flex flex-wrap gap-x-2 gap-y-0.5 list-none m-0 p-0 text-slate-400">
                                {rungChanges(here, next).map(line => <li key={line}>{line}</li>)}
                            </ul>
                        </>
                    )}
                </div>
            )}

            {next && !raising && (
                <div className="px-2 pb-2">
                    <button
                        disabled={!!blocked || !!short || busy}
                        onClick={send}
                        title={(blocked ?? short ?? `Begin the works that make ${planet.name} a ${next.name}.`) + ` Costs ${next.credits.toLocaleString('en-US')} credits and ${next.metals.toLocaleString('en-US')} metals; takes ${durationText(next.seconds)}.`}
                        className="w-full py-1.5 bg-cyan-600/15 hover:bg-cyan-600/30 border border-cyan-500/40 rounded text-[9px] text-cyan-200 font-bold transition-all flex items-center justify-center gap-1 disabled:opacity-40 disabled:cursor-not-allowed">
                        <ChevronUp size={10} /> {busy ? 'STARTING…' : `RAISE TO ${next.name.toUpperCase()} · ${next.credits >= 1000 ? `${Math.round(next.credits / 1000)}k` : next.credits} cr · ${durationText(next.seconds)}`}
                    </button>
                    {(blocked || short) && <p className="mt-1 text-[9px] text-slate-500">{blocked ?? short}</p>}
                </div>
            )}
        </div>
    );
}
