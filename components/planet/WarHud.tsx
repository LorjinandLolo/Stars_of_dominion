"use client";

// components/planet/WarHud.tsx
// Command bar for a planet under invasion, laid out as a turn at a board:
// what the last round did, the general fighting the player's side, then the
// player's own turn (stance, one piece of support aimed on the board, End
// turn). Everything else (force condition, orbit, strongpoints, battle plans,
// the blow-by-blow, withdrawing) sits under "More". The general
// (lib/ai/ground-general.ts) guesses the enemy's stance and fights every
// piece the player does not move.

import React from 'react';
import { useUIStore } from '@/lib/store/ui-store';
import { dispatchOrder } from '@/lib/multiplayer/order-client';
import type { PlanetSurface } from '@/lib/planet-surface/types';
import { occupationShare } from '@/lib/combat/siege/district-front';
import { Swords, Shield, Wind, ScrollText, Users, Map, Play, X, Medal, ChevronUp, ChevronDown, Check, Flag } from 'lucide-react';
import { controllerOf } from '@/lib/combat/siege/district-front';
import { SIEGE_CYCLE_TICKS, TICK_REAL_SECONDS, cycleRealSeconds } from '@/lib/combat/siege/siege-pacing';
import type { Strongpoint } from '@/lib/combat/siege/strongpoints';
import PrisonerPanel from './PrisonerPanel';
import { CommandReveals, CommandRow, ReserveRow, MomentCards, RoundDetails, SupportRow, TurnHeadline, type GroundAim } from './GroundCommandPanel';
import { airDropForce, airDropMen } from '@/lib/combat/siege/air-drop';
import { isReady } from '@/lib/combat/siege/ready';
import { willWord, type SiegeWill } from '@/lib/combat/siege/will';

/** The generals a player can put in command (lib/ai/ground-general.ts PLAYER_TEMPERAMENTS). */
const GENERALS = [
    { id: 'aggressive', label: 'Aggressive', about: 'Attacks at even odds, keeps no reserve, goes for the shield and then the capital.' },
    { id: 'defensive', label: 'Defensive', about: 'Waits for good odds, keeps a reserve, holds strongpoints and counter-attacks on sure things.' },
    { id: 'logistical', label: 'Logistical', about: 'Keeps the army whole: pulls tired pieces early, rallies and screens often, takes the barracks first.' },
] as const;
/** Mirrors lib/ai/war-ai.ts DEFAULT_PLAYER_GENERAL. */
const DEFAULT_GENERAL = { attacker: 'aggressive', defender: 'defensive' } as const;

const STANCES = [
    { id: 'AGGRESSIVE_ASSAULT', label: 'ASSAULT', icon: <Swords size={12} />, beats: 'HOLD', color: '#f87171' },
    { id: 'DEFENSIVE_HOLD', label: 'HOLD', icon: <Shield size={12} />, beats: 'AMBUSH', color: '#60a5fa' },
    { id: 'MANEUVER_AMBUSH', label: 'AMBUSH', icon: <Wind size={12} />, beats: 'ASSAULT', color: '#4ade80' },
] as const;

interface WarHudProps {
    planet: any;
    surface: PlanetSurface;
    /** Formations the player currently has selected on the board. */
    selectedFormations?: string[];
    /** True while strategic redeployment (B) is armed. */
    redeployMode?: boolean;
    /** Support being aimed on the board (owned by PlanetSurfaceView, which lights the targets). */
    aim: GroundAim | null;
    setAim: (aim: GroundAim | null) => void;
}

export default function WarHud({ planet, surface, selectedFormations = [], redeployMode = false, aim, setAim }: WarHudProps) {
    const playerFactionId = useUIStore(s => s.playerFactionId);
    const factions = useUIStore(s => s.factions);
    const prisoners = useUIStore(s => s.prisoners);
    const fleets = useUIStore(s => s.fleets);
    const armies = useUIStore(s => s.armies);
    const [logOpen, setLogOpen] = React.useState(false);
    const [powOpen, setPowOpen] = React.useState(false);
    const [more, setMore] = React.useState(false);

    const heldPrisoners = React.useMemo(
        () => (prisoners ?? [])
            .filter((g: any) => !g.resolved && g.captorEmpireId === playerFactionId)
            .reduce((s: number, g: any) => s + g.count, 0),
        [prisoners, playerFactionId]
    );

    const siege = planet.siege;
    if (!siege) return null;

    const isAttacker = siege.attackerEmpireId === playerFactionId;
    const isDefender = siege.defenderEmpireId === playerFactionId;
    const side = isAttacker ? siege.attackerState : siege.defenderState;
    const foe = isAttacker ? siege.defenderState : siege.attackerState;
    const war = siege.districts;

    const share = war ? occupationShare(surface, war) : (siege.defenderState.occupationProgress ?? 0);
    const myTactic = isAttacker ? siege.attackerState.activeAttackerTactic : siege.defenderState.activeDefenderTactic;
    const mySideKey = isAttacker ? 'attacker' : 'defender';
    const myGeneral: string = war?.generals?.[mySideKey] ?? DEFAULT_GENERAL[mySideKey];
    const generalIntent: string | undefined = (war as any)?.aiIntent?.[mySideKey];
    const iAmReady = isReady(siege, mySideKey);
    const will = (siege as any).will as SiegeWill | undefined;
    const willReport = (siege as any).willReport as Record<string, any> | undefined;
    // The fleet overhead carrying the most droppable men (Airborne, Special Ops).
    const airDrop = (() => {
        if (!isAttacker || !war) return null;
        let best: { fleetId: string; men: number } | null = null;
        for (const f of ((fleets ?? []) as any[])) {
            if (f.factionId !== playerFactionId || f.currentSystemId !== planet.systemId || f.destinationSystemId) continue;
            const men = (f.transportedArmyIds ?? []).reduce((n: number, id: string) => n + airDropMen(airDropForce(((armies ?? []) as any[]).find(a => a.id === id))), 0);
            if (men > 0 && (!best || men > best.men)) best = { fleetId: f.id, men };
        }
        return best;
    })();

    const nameOf = (id: string) =>
        (factions[id] as any)?.name ?? String(id).replace(/^faction-/, '').replace(/[-_]/g, ' ');

    const order = (actionId: string, payload: Record<string, any>, label: string) => {
        dispatchOrder({ actionId, factionId: playerFactionId || 'PLAYER_FACTION', payload, label });
    };

    // Objectives an offensive aims at: the enemy's core districts, capital first.
    const enemyObjectives = React.useMemo(() => {
        if (!war) return [];
        const mySide = isAttacker ? 'attacker' : 'defender';
        return surface.sectors
            .filter(s => s.terrain !== 'ocean' && controllerOf(war, s.index) !== mySide)
            .sort((a, b) => a.ring - b.ring)
            .slice(0, 3)
            .map(s => s.index);
    }, [war, surface, isAttacker]);

    const log = (siege.battleLog ?? []).slice(-6).reverse();
    const cycleTicks = siege.cycleLengthTicks || SIEGE_CYCLE_TICKS;
    const untilCycle = cycleTicks - (siege.tickCount % cycleTicks);
    const untilSeconds = untilCycle * TICK_REAL_SECONDS;
    const countdown = `${Math.floor(untilSeconds / 60)}:${String(untilSeconds % 60).padStart(2, '0')}`;

    return (
        <div className="absolute left-1/2 -translate-x-1/2 bottom-3 z-20 w-[min(92%,760px)] rounded-lg border border-red-500/40 bg-slate-950/92 backdrop-blur-md shadow-[0_-8px_32px_rgba(0,0,0,0.6)]">
            {/* Status strip */}
            <div className="flex items-center gap-3 px-3 py-2 border-b border-slate-800/70">
                <span className="flex items-center gap-1.5 text-[10px] font-display tracking-[0.2em] text-red-300">
                    <Swords size={13} className="animate-pulse" /> GROUND WAR
                </span>
                <span className="text-[9px] font-display tracking-[0.15em] text-slate-500 uppercase">{siege.phase}</span>
                <span className="text-[9px] font-mono text-slate-500" title={`One tactical cycle every ${Math.round(cycleRealSeconds(cycleTicks) / 60)} min`}>
                    ROUND {siege.cycleCount + 1} · resolves in {countdown}
                </span>

                {/* Territory bar: attacker share of the surface */}
                <div className="flex-1 min-w-[90px] flex items-center gap-2">
                    <div className="h-2 flex-1 rounded-full bg-sky-500/25 overflow-hidden border border-slate-700/60">
                        <div className="h-full bg-red-500/80 transition-[width] duration-700" style={{ width: `${share}%` }} />
                    </div>
                    <span className="text-[9px] font-mono text-slate-300">{share}%</span>
                </div>

                <span className="hidden sm:block text-[8px] font-display tracking-[0.15em] uppercase text-slate-400 truncate max-w-[170px]">
                    {nameOf(siege.attackerEmpireId)} vs {nameOf(siege.defenderEmpireId)}
                </span>

                {heldPrisoners > 0 && (
                    <button
                        onClick={() => setPowOpen(true)}
                        className="flex items-center gap-1.5 px-2 py-1 rounded border border-amber-500/40 bg-amber-500/10 text-amber-300 text-[9px] font-display tracking-[0.12em] hover:bg-amber-500/20 transition-colors animate-pulse"
                        title="Prisoners await your judgement"
                    >
                        <Users size={11} /> {heldPrisoners} POW
                    </button>
                )}

                <button
                    onClick={() => setLogOpen(o => !o)}
                    className={`p-1.5 rounded transition-colors ${logOpen ? 'text-amber-300 bg-amber-500/10' : 'text-slate-500 hover:text-slate-200 hover:bg-white/10'}`}
                    title="Battle log"
                >
                    <ScrollText size={13} />
                </button>
                <button
                    onClick={() => setMore(m => !m)}
                    aria-expanded={more}
                    className={`flex items-center gap-1 px-1.5 py-1 rounded text-[8px] font-display tracking-[0.15em] transition-colors ${more ? 'text-amber-300 bg-amber-500/10' : 'text-slate-400 hover:text-slate-100 hover:bg-white/10'}`}
                    title="Force condition, orbit, strongpoints, battle plans, the round blow by blow"
                >
                    {more ? <ChevronDown size={11} /> : <ChevronUp size={11} />} MORE
                </button>
            </div>

            {powOpen && <PrisonerPanel onClose={() => setPowOpen(false)} />}

            {/* Will to fight: what ends the battle (lib/combat/siege/will.ts).
                Your own in numbers, with what moved it last round; the
                enemy's as your scouts would put it. */}
            {(isAttacker || isDefender) && will && (() => {
                const mine = will[mySideKey];
                const theirs = will[mySideKey === 'attacker' ? 'defender' : 'attacker'];
                const share = mine.max > 0 ? Math.max(0, Math.min(1, mine.value / mine.max)) : 0;
                const last = willReport?.[mySideKey] as { delta: number; reasons: Array<{ label: string; delta: number }> } | undefined;
                const color = share > 0.5 ? '#4ade80' : share > 0.25 ? '#fbbf24' : '#f87171';
                const foeWord = willWord(theirs);
                const why = last?.reasons?.length
                    ? last.reasons.map(r => `${r.label} ${r.delta > 0 ? '+' : '−'}${Math.abs(r.delta).toFixed(1)}`).join(' · ')
                    : 'Nothing moved it last round.';
                return (
                    <div className="flex items-center gap-3 px-3 py-1.5 border-b border-slate-900/80 text-[9px] font-display tracking-[0.12em] uppercase text-slate-400"
                        title={`Will to fight ends the battle: at zero your army ${isAttacker ? 'breaks and falls back to the fleet' : 'lays down its arms and the world is lost'}. Last round: ${why}`}>
                        <span>Your will</span>
                        <div className="h-2 w-28 rounded-full bg-slate-800 overflow-hidden border border-slate-700/60">
                            <div className="h-full transition-[width] duration-700" style={{ width: `${share * 100}%`, backgroundColor: color }} />
                        </div>
                        <span className="font-mono text-[10px]" style={{ color }}>{Math.round(mine.value)}/{Math.round(mine.max)}</span>
                        {last && Math.abs(last.delta) >= 0.05 && (
                            <span className={`font-mono text-[10px] ${last.delta < 0 ? 'text-rose-300' : 'text-emerald-300'}`}>
                                {last.delta > 0 ? '+' : '−'}{Math.abs(last.delta).toFixed(1)} last round
                            </span>
                        )}
                        <span className="ml-auto">
                            Enemy is{' '}
                            <span className={`font-mono text-[10px] ${foeWord === 'wavering' || foeWord === 'broken' ? 'text-emerald-300' : foeWord === 'shaken' ? 'text-amber-300' : 'text-rose-300'}`}>{foeWord}</span>
                        </span>
                    </div>
                );
            })()}

            {/* What the last round did, in one line */}
            {(isAttacker || isDefender) && war && (
                <div className="px-3 py-1.5 border-b border-slate-900/80 text-[10px] truncate" role="status" aria-live="polite">
                    <TurnHeadline war={war} side={mySideKey} />
                </div>
            )}

            {/* Last round's orders, all shown: who read whom */}
            {(isAttacker || isDefender) && war && <CommandReveals war={war} side={mySideKey} />}

            {more && (<>
            {/* Force condition */}
            <div className="flex items-center gap-4 px-3 py-1.5 border-b border-slate-900/80 text-[8px] font-display tracking-[0.12em] uppercase text-slate-500">
                {([['Troops', isAttacker ? side.totalLandedTroops : side.garrisonTroops, '#e2e8f0'],
                   ['Morale', Math.round(side.morale), '#4ade80'],
                   ['Supply', Math.round(side.supply), '#38bdf8'],
                   ['Cohesion', Math.round(side.cohesion), '#a78bfa']] as const).map(([label, value, color]) => (
                    <span key={label} className="flex items-center gap-1.5">
                        {label}
                        <span className="font-mono text-[10px]" style={{ color }}>{Math.round(Number(value) || 0).toLocaleString()}</span>
                    </span>
                ))}
                {/* Orbital fire: what the invader has overhead this tick, and what it did last tick. */}
                <span
                    className="flex items-center gap-1.5"
                    title={(siege.attackerState.orbitalSupportPower ?? 0) > 0
                        ? `Fleet power in orbit supporting the invasion. Last tick: ${siege.bombardment?.killed ?? 0} killed, ${siege.bombardment?.districts ?? 0} district(s) shelled.`
                        : 'No fleet in orbit — nothing is bombarding the surface.'}
                >
                    Orbital
                    <span className="font-mono text-[10px]" style={{ color: (siege.attackerState.orbitalSupportPower ?? 0) > 0 ? (isAttacker ? '#fbbf24' : '#f87171') : '#475569' }}>
                        {Math.round(siege.attackerState.orbitalSupportPower ?? 0).toLocaleString()}
                    </span>
                </span>
                <span className="ml-auto flex items-center gap-1.5">
                    Enemy troops
                    <span className="font-mono text-[10px] text-rose-300">
                        {Math.round((isAttacker ? foe.garrisonTroops : foe.totalLandedTroops) || 0).toLocaleString()}
                    </span>
                </span>
            </div>

            {/* The sky and the ground worth holding */}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1.5 border-b border-slate-900/80 text-[8px] font-display tracking-[0.12em] uppercase text-slate-500">
                {(() => {
                    const orbit = siege.orbit;
                    const holder = orbit?.holder ?? 'none';
                    const mine = (isAttacker && holder === 'attacker') || (isDefender && holder === 'defender');
                    const color = holder === 'contested' ? '#fbbf24' : holder === 'none' ? '#64748b' : mine ? '#4ade80' : '#f87171';
                    const label = holder === 'attacker' ? 'BLOCKADE' : holder === 'defender' ? 'DEFENDER HOLDS ORBIT' : holder === 'contested' ? 'ORBIT CONTESTED' : 'ORBIT EMPTY';
                    const cutOff = siege.attackerState.cutOffCycles ?? 0;
                    return (
                        <span className="flex items-center gap-1.5" title={`Attacker ${orbit?.attackerPower ?? 0} / defender ${orbit?.defenderPower ?? 0} fleet power parked in the system`}>
                            Orbit
                            <span className="font-mono text-[10px]" style={{ color }}>
                                {label} · {orbit?.attackerPower ?? 0}/{orbit?.defenderPower ?? 0}
                            </span>
                            {orbit?.shieldUp && <span className="font-mono text-[10px] text-sky-300">SHIELD UP</span>}
                            {holder !== 'attacker' && cutOff > 0 && (
                                <span className="font-mono text-[10px] text-amber-300">beachhead unsupplied {cutOff}c</span>
                            )}
                        </span>
                    );
                })()}
                {(war?.strongpoints ?? []).length > 0 && (
                    <span className="flex items-center gap-1 flex-wrap">
                        Strongpoints
                        {((war?.strongpoints ?? []) as Strongpoint[]).map((sp: Strongpoint) => {
                            const mine = (isAttacker && sp.holder === 'attacker') || (isDefender && sp.holder === 'defender');
                            return (
                                <span
                                    key={`${sp.sectorIndex}-${sp.kind}`}
                                    className="px-1 rounded border font-mono text-[9px] normal-case tracking-normal"
                                    style={{
                                        color: sp.active ? (mine ? '#4ade80' : '#f87171') : '#64748b',
                                        borderColor: sp.active ? (mine ? '#4ade8055' : '#f8717155') : '#47556955',
                                        textDecoration: sp.active ? undefined : 'line-through',
                                    }}
                                    title={`${sp.kind} in district ${sp.sectorIndex} — held by the ${sp.holder}${sp.active ? '' : ' (ruined)'}`}
                                >
                                    {sp.kind.replace('_', ' ')} {sp.sectorIndex}
                                </span>
                            );
                        })}
                    </span>
                )}
            </div>

            </>)}

            {/* The general fighting this side whenever the player does not */}
            {(isAttacker || isDefender) && war && (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2 border-b border-slate-800/80">
                    <span className="text-[8px] font-display tracking-[0.18em] text-slate-500 uppercase flex items-center gap-1">
                        <Medal size={10} /> General
                    </span>
                    {GENERALS.map(g => {
                        const active = myGeneral === g.id;
                        return (
                            <button
                                key={g.id}
                                onClick={() => order('MIL_SET_GENERAL', { planetId: planet.id, temperament: g.id }, `${g.label} general on ${planet.name}`)}
                                title={g.about}
                                aria-pressed={active}
                                className={[
                                    'px-2 py-1 rounded text-[9px] font-display tracking-[0.1em] border transition-all',
                                    active
                                        ? 'bg-amber-400 text-slate-950 border-amber-400'
                                        : 'text-slate-400 border-slate-700/60 hover:border-amber-500/50 hover:text-amber-300',
                                ].join(' ')}
                            >
                                {g.label.toUpperCase()}
                            </button>
                        );
                    })}
                    <span className="text-[10px] text-slate-300 truncate min-w-0 flex-1" title={generalIntent}>
                        {generalIntent ?? 'Taking stock of the board.'}
                    </span>
                    <span className="basis-full text-[9px] text-slate-500">
                        Your general moves every piece you don't. Moving pieces yourself costs one command point for the round: click a piece, then click or right-click a lit district.
                    </span>
                </div>
            )}

            {/* The duel: three command points a round */}
            {(isAttacker || isDefender) && war && (
                <CommandRow planet={planet} war={war} side={mySideKey} aim={aim} setAim={setAim} order={order} />
            )}
            {(isAttacker || isDefender) && war && (
                <ReserveRow planet={planet} war={war} side={mySideKey} aim={aim} setAim={setAim} order={order} />
            )}

            {/* Decisions the battle has put to you */}
            {(isAttacker || isDefender) && war && (
                <MomentCards planet={planet} war={war} side={mySideKey} countdown={countdown} order={order} />
            )}

            {/* Your turn: stance, one piece of support aimed on the board, end turn */}
            {(isAttacker || isDefender) && (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2">
                    <div className="flex items-center gap-1.5">
                        <span className="text-[8px] font-display tracking-[0.18em] text-slate-500 uppercase mr-1">Stance</span>
                        {STANCES.map(s => {
                            const active = myTactic === s.id;
                            return (
                                <button
                                    key={s.id}
                                    onClick={() => order('MIL_SET_GROUND_TACTIC', { planetId: planet.id, tacticId: s.id }, `${s.label} on ${planet.name}`)}
                                    title={`${s.label} beats ${s.beats}. Pick one to overrule your general this round.`}
                                    aria-pressed={active}
                                    className="flex items-center gap-1 px-2 py-1 rounded text-[9px] font-display tracking-[0.1em] border transition-all"
                                    style={active
                                        ? { color: '#020617', backgroundColor: s.color, borderColor: s.color }
                                        : { color: s.color, backgroundColor: `${s.color}18`, borderColor: `${s.color}55` }}
                                >
                                    {s.icon}{s.label}
                                </button>
                            );
                        })}
                    </div>

                    {war && (
                        <SupportRow planet={planet} surface={surface} war={war} side={mySideKey}
                            aim={aim} setAim={setAim} drop={isAttacker ? airDrop : null} order={order} />
                    )}

                    {war && (
                        <button
                            onClick={() => order('MIL_GROUND_READY', { planetId: planet.id }, `Turn ended on ${planet.name}`)}
                            disabled={iAmReady}
                            title={iAmReady
                                ? "Your turn is in. The round resolves as soon as your opponent is ready; an absent opponent's general takes a minute."
                                : 'Done giving orders? End your turn: the round resolves as soon as your opponent is ready too, instead of waiting out the clock.'}
                            className={`ml-auto flex items-center gap-1.5 px-3 py-1.5 rounded text-[10px] font-display tracking-[0.15em] border transition-colors ${iAmReady
                                ? 'border-emerald-600/50 text-emerald-300 cursor-default'
                                : 'border-emerald-400 bg-emerald-500 text-slate-950 hover:bg-emerald-400'}`}
                        >
                            <Check size={12} /> {iAmReady ? 'TURN IN · WAITING' : 'END TURN'}
                        </button>
                    )}
                </div>
            )}

            {/* ── More: the round blow by blow, plans, withdrawing ── */}
            {more && (isAttacker || isDefender) && war && <RoundDetails war={war} side={mySideKey} />}

            {/* ── Battle plans ─────────────────────────────────────────────
                Draw a front to hold or an offensive to launch, let the troops
                prepare, then send them with the green button. */}
            {more && (isAttacker || isDefender) && (() => {
                const mySide = isAttacker ? 'attacker' : 'defender';
                const plans = (war?.plans ?? []).filter((p: any) => p.side === mySide);
                const plan = (actionId: string, payload: any, label: string) => order(actionId, payload, label);
                const sel = selectedFormations;
                return (
                    <div className="flex flex-wrap items-center gap-2 px-3 py-2 border-t border-slate-900/80">
                        <span className="text-[8px] font-display tracking-[0.18em] text-slate-500 uppercase flex items-center gap-1">
                            <Map size={10} /> Plans
                        </span>

                        <button
                            onClick={() => plan('MIL_BATTLE_PLAN',
                                { planetId: planet.id, mode: 'front', formationIds: sel },
                                `Front-line plan on ${planet.name}`)}
                            title="Assign the selected formations to hold the front line"
                            className="flex items-center gap-1.5 px-2.5 py-1 rounded border border-sky-500/40 bg-sky-500/10 text-sky-300 text-[9px] font-display tracking-[0.12em] hover:bg-sky-500/20 transition-colors"
                        >
                            <Shield size={11} /> FRONT LINE
                        </button>

                        <button
                            onClick={() => plan('MIL_BATTLE_PLAN',
                                { planetId: planet.id, mode: 'offensive', formationIds: sel, objectives: enemyObjectives },
                                `Offensive plan on ${planet.name}`)}
                            title="Draft an offensive at the enemy's key districts"
                            className="flex items-center gap-1.5 px-2.5 py-1 rounded border border-amber-500/40 bg-amber-500/10 text-amber-300 text-[9px] font-display tracking-[0.12em] hover:bg-amber-500/20 transition-colors"
                        >
                            <Swords size={11} /> OFFENSIVE
                        </button>

                        {sel.length > 0 && (
                            <span className="text-[8px] font-mono text-slate-500">{sel.length} selected</span>
                        )}
                        {redeployMode && (
                            <span className="px-2 py-0.5 rounded bg-purple-500/20 border border-purple-400/50 text-[8px] font-display tracking-[0.15em] text-purple-200 animate-pulse">
                                REDEPLOY — pick a rear district
                            </span>
                        )}

                        {/* Standing plans: preparation and the go button */}
                        {plans.map((p: any) => {
                            const assigned = (war?.formations ?? []).filter((f: any) => f.planId === p.id).length;
                            const prep = Math.round(p.preparation ?? 0);
                            return (
                                <span key={p.id} className="flex items-center gap-1.5 px-2 py-1 rounded border border-slate-700/60 bg-slate-900/60">
                                    <span className="text-[8px] font-display tracking-[0.12em] text-slate-300 uppercase">
                                        {p.kind}
                                    </span>
                                    <span className="text-[8px] font-mono text-slate-500">{assigned} units</span>
                                    <span className="h-1.5 w-12 rounded-full bg-slate-800 overflow-hidden">
                                        <span className="block h-full bg-emerald-500 transition-[width] duration-500" style={{ width: `${prep}%` }} />
                                    </span>
                                    <span className="text-[8px] font-mono text-emerald-400">{prep}%</span>
                                    {sel.length > 0 && (
                                        <button
                                            onClick={() => plan('MIL_BATTLE_PLAN', { planetId: planet.id, mode: 'assign', planId: p.id, formationIds: sel }, 'Assigning to plan')}
                                            title="Assign the selected formations to this plan"
                                            className="text-[8px] font-display tracking-widest text-slate-400 hover:text-sky-300"
                                        >
                                            +ADD
                                        </button>
                                    )}
                                    {p.executing ? (
                                        <span className="text-[8px] font-display tracking-widest text-emerald-400">RUNNING</span>
                                    ) : (
                                        <button
                                            onClick={() => plan('MIL_BATTLE_PLAN', { planetId: planet.id, mode: 'execute', planId: p.id }, `Executing ${p.kind} plan`)}
                                            title={`Launch the plan — +${Math.round(prep * 0.25)}% combat from preparation`}
                                            className="flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500 text-slate-950 text-[8px] font-display tracking-widest hover:bg-emerald-400 transition-colors"
                                        >
                                            <Play size={9} /> GO
                                        </button>
                                    )}
                                    <button
                                        onClick={() => plan('MIL_BATTLE_PLAN', { planetId: planet.id, mode: 'cancel', planId: p.id }, 'Cancelling plan')}
                                        className="text-slate-600 hover:text-rose-300"
                                        title="Cancel this plan"
                                    >
                                        <X size={10} />
                                    </button>
                                </span>
                            );
                        })}
                    </div>
                );
            })()}

            {more && isAttacker && (
                <div className="flex px-3 py-2 border-t border-slate-900/80">
                    <button
                        onClick={() => order('MIL_LEAVE_SIEGE', { planetId: planet.id }, `Withdrawing from ${planet.name}`)}
                        title="Call off the invasion and bring the troops home"
                        className="ml-auto flex items-center gap-1.5 px-2.5 py-1 rounded border border-slate-700/60 text-[9px] font-display tracking-[0.12em] text-slate-400 hover:text-rose-300 hover:border-rose-500/50 transition-colors"
                    >
                        <Flag size={11} /> WITHDRAW FROM {String(planet.name).toUpperCase()}
                    </button>
                </div>
            )}

            {/* Battle log */}
            {logOpen && (
                <div className="px-3 py-2 border-t border-slate-800/70 max-h-32 overflow-y-auto space-y-1">
                    {log.length === 0 && <div className="text-[9px] text-slate-600">No engagements resolved yet.</div>}
                    {log.map((entry: any, i: number) => (
                        <div key={i} className="flex gap-2 text-[9px]">
                            <span className="font-mono text-slate-600 flex-shrink-0">C{entry.cycle}</span>
                            <span className={
                                entry.event === 'BREAKTHROUGH' || entry.event === 'ADVANCE' ? 'text-red-300'
                                : entry.event === 'AMBUSH' || entry.event === 'COUNTERATTACK' ? 'text-emerald-300'
                                : 'text-slate-400'
                            }>
                                {entry.message}
                                {entry.attackerLosses != null && (
                                    <span className="text-slate-600 font-mono"> — losses A {entry.attackerLosses} / D {entry.defenderLosses}</span>
                                )}
                            </span>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}
