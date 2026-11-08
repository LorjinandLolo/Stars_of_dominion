"use client";

// components/planet/WarHud.tsx
// Command bar for a planet under invasion: who is winning, what the front is
// doing, the general fighting the player's side, and the stance for the next
// cycle. The general (lib/ai/ground-general.ts) guesses the enemy's stance;
// the player is no longer asked to.

import React from 'react';
import { useUIStore } from '@/lib/store/ui-store';
import { dispatchOrder } from '@/lib/multiplayer/order-client';
import type { PlanetSurface } from '@/lib/planet-surface/types';
import { occupationShare } from '@/lib/combat/siege/district-front';
import { Swords, Shield, Wind, ScrollText, LogOut, Users, Map, Play, X, Medal } from 'lucide-react';
import { controllerOf } from '@/lib/combat/siege/district-front';
import { SIEGE_CYCLE_TICKS, TICK_REAL_SECONDS, cycleRealSeconds } from '@/lib/combat/siege/siege-pacing';
import type { Strongpoint } from '@/lib/combat/siege/strongpoints';
import PrisonerPanel from './PrisonerPanel';
import GroundCommandPanel from './GroundCommandPanel';
import { airDropForce, airDropMen, airDropTargets, DROP_LABEL } from '@/lib/combat/siege/air-drop';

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
}

export default function WarHud({ planet, surface, selectedFormations = [], redeployMode = false }: WarHudProps) {
    const playerFactionId = useUIStore(s => s.playerFactionId);
    const factions = useUIStore(s => s.factions);
    const prisoners = useUIStore(s => s.prisoners);
    const fleets = useUIStore(s => s.fleets);
    const armies = useUIStore(s => s.armies);
    const [logOpen, setLogOpen] = React.useState(false);
    const [powOpen, setPowOpen] = React.useState(false);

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
                    CYCLE {siege.cycleCount} · next in {countdown}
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
            </div>

            {powOpen && <PrisonerPanel onClose={() => setPowOpen(false)} />}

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
                        Your general fights every piece you don't move. Click a piece, then click (or right-click) a lit district: it's yours until it arrives.
                    </span>
                </div>
            )}

            {/* Orders for the next cycle */}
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
                                    title={`${s.label} — beats ${s.beats}`}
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

                    {isAttacker && (
                        <button
                            onClick={() => order('MIL_LEAVE_SIEGE', { planetId: planet.id }, `Withdrawing from ${planet.name}`)}
                            className="ml-auto flex items-center gap-1.5 px-2.5 py-1 rounded border border-slate-700/60 text-[9px] font-display tracking-[0.12em] text-slate-400 hover:text-rose-300 hover:border-rose-500/50 transition-colors"
                        >
                            <LogOut size={11} /> WITHDRAW
                        </button>
                    )}
                </div>
            )}

            {/* ── The last cycle, the decisions it raised, call-ins, weather ── */}
            {(isAttacker || isDefender) && war && (
                <GroundCommandPanel planet={planet} surface={surface} war={war}
                    side={isAttacker ? 'attacker' : 'defender'} countdown={countdown} order={order} />
            )}

            {/* ── Air drop: Airborne / Special Ops onto any district (lib/combat/siege/air-drop.ts) ── */}
            {isAttacker && war && (() => {
                const overhead = ((fleets ?? []) as any[]).filter(f => f.factionId === playerFactionId && f.currentSystemId === planet.systemId && !f.destinationSystemId);
                let dropFleet: any = null, men = 0;
                for (const f of overhead) {
                    const n = (f.transportedArmyIds ?? []).reduce((s: number, id: string) => s + airDropMen(airDropForce(((armies ?? []) as any[]).find(a => a.id === id))), 0);
                    if (n > men) { men = n; dropFleet = f; }
                }
                const targets = dropFleet ? airDropTargets(surface, war).slice(0, 4) : [];
                if (!targets.length) return null;
                return (
                    <div className="flex flex-wrap items-center gap-2 px-3 py-2 border-t border-slate-900/80"
                         title="Airborne and Special Ops drop straight onto a district behind the line. They fight the moment they land; hold a shield or fortress for two cycles and the sappers bring it down. Flak from the guns below takes its share.">
                        <span className="text-[8px] font-display tracking-[0.18em] text-slate-500 uppercase flex items-center gap-1">
                            <Wind size={10} /> Air drop · {men}
                        </span>
                        {targets.map(t => (
                            <button
                                key={t.sectorIndex}
                                onClick={() => order('MIL_AIR_DROP', { fleetId: dropFleet.id, planetId: planet.id, sectorIndex: t.sectorIndex }, `Air drop on ${planet.name}`)}
                                className="flex items-center gap-1.5 px-2.5 py-1 rounded border border-fuchsia-500/40 bg-fuchsia-500/10 text-fuchsia-300 text-[9px] font-display tracking-[0.12em] hover:bg-fuchsia-500/20 transition-colors"
                            >
                                DROP: {(DROP_LABEL[t.kind] ?? t.kind).toUpperCase()} · D{t.sectorIndex}
                            </button>
                        ))}
                    </div>
                );
            })()}

            {/* ── Battle plans ─────────────────────────────────────────────
                Draw a front to hold or an offensive to launch, let the troops
                prepare, then send them with the green button. */}
            {(isAttacker || isDefender) && (() => {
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
