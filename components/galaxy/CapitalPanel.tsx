"use client";

// components/galaxy/CapitalPanel.tsx
// Capital worlds on the planet card (lib/government/capitals.ts): the rank of
// one of your worlds, raising it to a sector capital, moving the seat of
// government to it. Also the estimate an invader reads before landing on
// someone else's world (lib/combat/siege/will.ts).

import { tierOf } from '@/lib/development/ladder';
import React from 'react';
import { Crown, Landmark } from 'lucide-react';
import { useUIStore } from '@/lib/store/ui-store';
import { dispatchOrder } from '@/lib/multiplayer/order-client';
import {
    SECTOR_CAPITAL_COST, WORLDS_PER_SECTOR_CAPITAL, capitalRank, foundSectorCapitalBlocked, moveCapitalBlocked,
    sectorCapitalLimit, sectorCapitals,
} from '@/lib/government/capitals';
import { POLITICAL_CAPITAL_COSTS } from '@/lib/actions/political-costs';
import { defenderStayingPower, expectedFight } from '@/lib/combat/siege/will';

/** The slice of the world the capital rules read, built from the synced store. */
function useCapitalWorld(): any {
    const factions = useUIStore(s => s.factions) as Record<string, any>;
    const planets = useUIStore(s => s.planets) as any[];
    const nowSeconds = useUIStore(s => s.nowSeconds);
    return React.useMemo(() => ({
        nowSeconds,
        economy: { factions: new Map(Object.entries(factions ?? {})) },
        construction: { planets: new Map((planets ?? []).map(p => [p.id, p])) },
    }), [factions, planets, nowSeconds]);
}

/** What an invader should expect from this world, from what can be seen of it. */
export function useExpectedFight(planet: any): { label: string; detail: string } | null {
    const world = useCapitalWorld();
    if (!planet?.ownerId) return null;
    return expectedFight(defenderStayingPower({
        fortificationLevel: planet.garrison?.fortificationLevel ?? 0,
        strongpoints: ['capital'],
        capitalRank: capitalRank(world, planet),
        commander: 'empire_ai',
        development: tierOf(planet),
    }));
}

/** SEAT / SECTOR CAPITAL badge for any world, or nothing. */
export function CapitalBadge({ planet }: { planet: any }) {
    const world = useCapitalWorld();
    const rank = capitalRank(world, planet);
    if (!rank) return null;
    return (
        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-amber-500/50 bg-amber-500/10 text-[8px] font-bold tracking-wider text-amber-300"
            title={rank === 'seat' ? 'The seat of government' : 'A sector capital: governs the worlds near it, and its garrison fights far longer for it'}>
            {rank === 'seat' ? <Crown size={9} /> : <Landmark size={9} />}
            {rank === 'seat' ? 'SEAT OF GOVERNMENT' : 'SECTOR CAPITAL'}
        </span>
    );
}

export default function CapitalPanel({ planet }: { planet: any }) {
    const pf = useUIStore(s => s.playerFactionId);
    const world = useCapitalWorld();
    const [busy, setBusy] = React.useState<string | null>(null);
    if (!pf || planet.ownerId !== pf) return null;

    const rank = capitalRank(world, planet);
    const send = async (actionId: string, label: string) => {
        setBusy(actionId);
        try { await dispatchOrder({ actionId, factionId: pf, payload: { planetId: planet.id }, label }); } finally { setBusy(null); }
    };

    if (rank === 'seat') return null; // the badge says it; nothing to do here

    if (rank === 'sector') {
        const why = moveCapitalBlocked(world, pf, planet);
        return (
            <div className="mt-1.5 flex gap-1.5">
                <button
                    disabled={!!why || busy === 'GOV_MOVE_CAPITAL'}
                    onClick={(e) => { e.stopPropagation(); send('GOV_MOVE_CAPITAL', `Moving the seat to ${planet.name}`); }}
                    title={why ?? `Move the seat of government here. The old seat stays a sector capital. Every world loses some cohesion from the upheaval, and the government cannot move again for 30 days. Costs 10,000 credits and ${POLITICAL_CAPITAL_COSTS.GOV_MOVE_CAPITAL} political capital.`}
                    className="flex-1 py-1.5 bg-amber-600/15 hover:bg-amber-600/30 border border-amber-500/40 rounded text-[9px] text-amber-300 font-bold transition-all flex items-center justify-center gap-1 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                    <Crown size={10} /> {busy === 'GOV_MOVE_CAPITAL' ? 'MOVING…' : 'MOVE THE SEAT HERE · 10k cr'}
                </button>
            </div>
        );
    }

    const why = foundSectorCapitalBlocked(world, pf, planet);
    const have = sectorCapitals(world, pf).length;
    const limit = sectorCapitalLimit(world, pf);
    return (
        <div className="mt-1.5 flex gap-1.5">
            <button
                disabled={!!why || busy === 'GOV_FOUND_SECTOR_CAPITAL'}
                onClick={(e) => { e.stopPropagation(); send('GOV_FOUND_SECTOR_CAPITAL', `Raising ${planet.name} to a sector capital`); }}
                title={(why ? `${why} ` : '') + `A sector capital governs the worlds near it (less distance from a capital means better cohesion and cheaper upkeep), is fortified at once, and its garrison fights far longer. If your seat ever falls, the government flees to one. One per ${WORLDS_PER_SECTOR_CAPITAL} worlds: you have ${have} of ${limit}. Costs ${SECTOR_CAPITAL_COST.CREDITS.toLocaleString()} credits, ${SECTOR_CAPITAL_COST.METALS.toLocaleString()} metals and ${POLITICAL_CAPITAL_COSTS.GOV_FOUND_SECTOR_CAPITAL} political capital.`}
                className="flex-1 py-1.5 bg-amber-600/15 hover:bg-amber-600/30 border border-amber-500/40 rounded text-[9px] text-amber-300 font-bold transition-all flex items-center justify-center gap-1 disabled:opacity-40 disabled:cursor-not-allowed"
            >
                <Landmark size={10} /> {busy === 'GOV_FOUND_SECTOR_CAPITAL' ? 'FOUNDING…' : 'MAKE SECTOR CAPITAL · 25k cr'}
            </button>
        </div>
    );
}
