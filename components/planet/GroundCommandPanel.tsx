"use client";

// components/planet/GroundCommandPanel.tsx
// The parts of the commander's desk the war HUD lays out: the one-line result
// of the last round, the decisions waiting before the next one, the support a
// side can call in (armed here, aimed by clicking a lit district on the board),
// and, under "More", the blow-by-blow ticker and the report card that says WHY
// each fight went the way it did. Reads the side's own fogged view of the war.

import React from 'react';
import type { PlanetSurface } from '@/lib/planet-surface/types';
import type { DistrictWarState } from '@/lib/combat/siege/siege-types';
import { CALL_INS, callInBlocked, type CallInKind } from '@/lib/combat/siege/call-ins';
import { WEATHER_LABEL } from '@/lib/combat/siege/chaos';
import { CloudRain, Crosshair, Play, FileText, AlertTriangle, Wind, Swords, Shield, Eye, X, Telescope, Users } from 'lucide-react';
import { RESERVE_SHOCK_MULT, commitOf, formedUp, holdBlocked, reserveOf } from '@/lib/combat/siege/reserves';
import { findingText, findingsOf, scoutIsFree } from '@/lib/combat/siege/recon';
import { edgeOf } from '@/lib/combat/siege/edges';
import {
    COMMAND_BLURB, COMMAND_LABEL, ordersOf, pointsLeft, pointsOf,
    type CommandKind, type CommandReveal,
} from '@/lib/combat/siege/command-orders';
import { reportKey, reportTimeline, startPlayback, usePlayback } from './playbackClock';

type Side = 'attacker' | 'defender';
type Order = (actionId: string, payload: Record<string, any>, label: string) => void;

/** What the player is aiming on the board: a call-in, or an air drop from a fleet overhead. */
export type GroundAim =
    | { type: 'command'; kind: CommandKind }
    /** A look at one district (recon.ts). */
    | { type: 'recon' }
    /** Where the reserve goes in (reserves.ts). */
    | { type: 'reserve' }
    | { type: 'call_in'; kind: CallInKind }
    | { type: 'air_drop'; fleetId: string; men: number };

/** What the armed order is called, for the banner over the board and the lit districts. */
export function aimLabel(aim: GroundAim): string {
    if (aim.type === 'air_drop') return `Air drop · ${aim.men} men`;
    if (aim.type === 'command') return COMMAND_LABEL[aim.kind];
    if (aim.type === 'recon') return 'Scout';
    if (aim.type === 'reserve') return 'Commit the reserve';
    return CALL_INS[aim.kind].label;
}

const SIDE_TEXT: Record<Side, string> = { attacker: 'text-red-300', defender: 'text-sky-300' };

/** Districts a targeted call-in could hit right now. */
export function callInTargets(planet: any, surface: PlanetSurface, war: DistrictWarState, side: Side, kind: CallInKind): number[] {
    const board = { surface, war, orbit: planet.siege?.orbit, nextCycle: (planet.siege?.cycleCount ?? 0) + 1 };
    return surface.sectors.filter(s => !callInBlocked(board, side, kind, s.index)).map(s => s.index);
}

/** The last round in one line: ground taken and lost, and the butcher's bill. */
export function TurnHeadline({ war, side }: { war: DistrictWarState; side: Side }) {
    const report = war.lastReport;
    if (!report) return <span className="text-slate-500">No round fought yet. Give your orders, then end the turn.</span>;
    const foe: Side = side === 'attacker' ? 'defender' : 'attacker';
    const took = report.districts.filter(d => d.captured && d.holder === side).map(d => d.sector);
    const lost = report.districts.filter(d => d.captured && d.holder !== side).map(d => d.sector);
    const held = report.districts.filter(d => !d.captured && d.holder === side).length;
    const repulsed = report.districts.filter(d => !d.captured && d.holder !== side).length;
    const myLoss = report.districts.reduce((s, d) => s + (d.lost[side] ?? 0), 0);
    const foeLoss = report.districts.reduce((s, d) => s + (d.lost[foe] ?? 0), 0);
    const list = (xs: number[]) => xs.length <= 3 ? xs.join(', ') : `${xs.slice(0, 3).join(', ')} +${xs.length - 3}`;
    if (report.districts.length === 0) return <span className="text-slate-400">Round {report.cycle}: quiet. Nobody fought over a district.</span>;
    return (
        <span className="text-slate-300">
            Round {report.cycle}:
            {took.length > 0 && <span className="text-emerald-300"> took {took.length} ({list(took)})</span>}
            {lost.length > 0 && <span className="text-rose-300"> lost {lost.length} ({list(lost)})</span>}
            {held > 0 && <span> held {held}</span>}
            {repulsed > 0 && <span> thrown back from {repulsed}</span>}
            <span className="text-slate-500"> · you −{Math.round(myLoss)}, them −{Math.round(foeLoss)}</span>
        </span>
    );
}

/** Decisions the battle has put to the player before the next round. */
export function MomentCards({ planet, war, side, countdown, order }: { planet: any; war: DistrictWarState; side: Side; countdown: string; order: Order }) {
    const moments = (war.moments ?? []).filter(m => m.side === side && !m.resolved);
    return (
        <>
            {moments.map(m => (
                <div key={m.id} className="mx-3 my-2 rounded border border-amber-500/40 bg-amber-500/5 px-2 py-1.5">
                    <div className="flex items-center gap-2 text-[9px] font-display tracking-[0.12em] uppercase text-amber-300">
                        <AlertTriangle size={11} /> {m.title}
                        <span className="ml-auto font-mono text-amber-200/80 normal-case tracking-normal">{countdown}</span>
                    </div>
                    <div className="text-[9.5px] text-slate-300 mt-0.5">{m.text}</div>
                    <div className="flex flex-wrap gap-1.5 mt-1.5">
                        {m.choices.map(c => {
                            const picked = (m.chosen ?? null) === c.id;
                            const isDefault = !m.chosen && c.id === m.defaultChoice;
                            return (
                                <button key={c.id}
                                    onClick={() => order('MIL_GROUND_MOMENT', { planetId: planet.id, momentId: m.id, choiceId: c.id }, `${c.label} at district ${m.sector}`)}
                                    title={c.blurb + (c.id === m.defaultChoice ? ' (what your general does if you give no order)' : '')}
                                    className={`px-2 py-0.5 rounded border text-[9px] font-display tracking-[0.1em] transition-colors ${picked ? 'border-amber-400 bg-amber-500/25 text-amber-100' : isDefault ? 'border-amber-500/40 text-amber-200/80 hover:bg-amber-500/15' : 'border-slate-700/70 text-slate-300 hover:bg-white/5'}`}>
                                    {c.label.toUpperCase()}{isDefault ? ' ·default' : ''}
                                </button>
                            );
                        })}
                    </div>
                </div>
            ))}
        </>
    );
}

/**
 * Support: pick one, then click a lit district on the board. Side-wide support
 * (Rally) fires at once. `drop` is the air drop a fleet overhead can make.
 */
export function SupportRow({ planet, surface, war, side, aim, setAim, drop, order }: {
    planet: any; surface: PlanetSurface; war: DistrictWarState; side: Side;
    aim: GroundAim | null; setAim: (a: GroundAim | null) => void;
    drop: { fleetId: string; men: number } | null; order: Order;
}) {
    const nextCycle = (planet.siege?.cycleCount ?? 0) + 1;
    const noPoints = pointsLeft(war, side, nextCycle) <= 0;
    const board = { surface, war, orbit: planet.siege?.orbit, nextCycle };
    const incoming = (war.callIns ?? []).filter(c => c.side === side && c.cycle === nextCycle);
    return (
        <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[8px] font-display tracking-[0.18em] text-slate-500 uppercase flex items-center gap-1 mr-1">
                <Crosshair size={10} /> Support
            </span>
            {(Object.keys(CALL_INS) as CallInKind[]).map(kind => {
                const spec = CALL_INS[kind];
                const ready = war.callInReady?.[side]?.[kind] ?? 0;
                const cooling = nextCycle < ready;
                const queued = incoming.find(c => c.kind === kind);
                const blocked = queued ? null
                    : spec.targeted ? (callInTargets(planet, surface, war, side, kind).length ? null : 'No district it can hit right now.')
                    : callInBlocked(board, side, kind, -1);
                const disabled = cooling || !!blocked || !!queued || noPoints;
                const armed = aim?.type === 'call_in' && aim.kind === kind;
                return (
                    <button key={kind}
                        disabled={disabled}
                        aria-pressed={armed}
                        onClick={() => spec.targeted
                            ? setAim(armed ? null : { type: 'call_in', kind })
                            : order('MIL_GROUND_CALL_IN', { planetId: planet.id, kind, sectorIndex: -1 }, `${spec.label} on ${planet.name}`)}
                        title={`${spec.blurb} Costs 1 command point.${spec.targeted ? ' Click it, then click a lit district.' : ''}${noPoints && !queued ? ' No command points left this round.' : ''}${queued ? ' On its way: lands when the round resolves.' : cooling ? ` Ready in ${ready - nextCycle} round(s).` : blocked ? ` ${blocked}` : ''}`}
                        className={`px-2 py-1 rounded border text-[9px] font-display tracking-[0.1em] transition-colors ${queued ? 'border-emerald-600/50 text-emerald-300 cursor-default' : disabled ? 'border-slate-800 text-slate-600 cursor-not-allowed' : armed ? 'border-amber-400 bg-amber-400 text-slate-950' : 'border-slate-700/70 text-slate-300 hover:border-amber-500/50 hover:text-amber-200'}`}>
                        {spec.label.toUpperCase()}{queued ? (queued.sector >= 0 ? ` → D${queued.sector}` : ' ✓') : cooling ? ` · ${ready - nextCycle}` : ''}
                    </button>
                );
            })}
            {drop && (() => {
                const armed = aim?.type === 'air_drop';
                return (
                    <button
                        aria-pressed={armed}
                        onClick={() => setAim(armed ? null : { type: 'air_drop', fleetId: drop.fleetId, men: drop.men })}
                        title="Airborne and Special Ops drop straight onto a district behind the line and fight the moment they land. Storms ground them; flak takes its share. Click it, then click a lit district."
                        className={`flex items-center gap-1 px-2 py-1 rounded border text-[9px] font-display tracking-[0.1em] transition-colors ${armed ? 'border-fuchsia-300 bg-fuchsia-300 text-slate-950' : 'border-fuchsia-500/40 text-fuchsia-300 hover:bg-fuchsia-500/15'}`}>
                        <Wind size={10} /> AIR DROP · {drop.men}
                    </button>
                );
            })()}
        </div>
    );
}

const KIND_ICON: Record<CommandKind, React.ReactNode> = {
    main: <Swords size={10} />, feint: <Eye size={10} />, brace: <Shield size={10} />,
};

/**
 * The duel (lib/combat/siege/command-orders.ts): three command points a round,
 * spent on a main effort, a feint, a brace, support, or taking the pieces
 * yourself. Orders are armed here and aimed on the board.
 */
export function CommandRow({ planet, war, side, aim, setAim, order }: {
    planet: any; war: DistrictWarState; side: Side;
    aim: GroundAim | null; setAim: (a: GroundAim | null) => void; order: Order;
}) {
    const round = (planet.siege?.cycleCount ?? 0) + 1;
    const left = pointsLeft(war, side, round);
    const points = pointsOf(war, side);
    const freeLook = scoutIsFree(war, side, round);
    const mine = ordersOf(war, side);
    const massing = (war.massing ?? []).filter(m => m.side !== side).map(m => m.sector);
    return (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2 border-b border-slate-800/80">
            <span className="flex items-center gap-1.5 text-[8px] font-display tracking-[0.18em] text-slate-500 uppercase"
                title={`${points} command points a round. A main effort, a feint, a brace and each piece of support cost one; moving pieces yourself costs one for the round. What you don't spend, your general decides.`}>
                Orders
                <span className="flex gap-0.5" aria-label={`${left} of ${points} command points left`}>
                    {Array.from({ length: points }, (_, i) => (
                        <span key={i} className={`h-2 w-2 rounded-full border ${i < left ? 'bg-amber-400 border-amber-300' : 'border-slate-600'}`} />
                    ))}
                </span>
            </span>
            {(['main', 'feint', 'brace'] as CommandKind[]).map(kind => {
                const armed = aim?.type === 'command' && aim.kind === kind;
                const taken = kind === 'main' && mine.some(o => o.kind === 'main' && o.placed === round);
                const disabled = left <= 0 || taken;
                return (
                    <button key={kind}
                        disabled={disabled}
                        aria-pressed={armed}
                        onClick={() => setAim(armed ? null : { type: 'command', kind })}
                        title={`${COMMAND_BLURB[kind]} Costs 1 command point. Click it, then click a lit district.${taken ? ' One main effort a round.' : left <= 0 ? ' No command points left this round.' : ''}`}
                        className={`flex items-center gap-1 px-2 py-1 rounded border text-[9px] font-display tracking-[0.1em] transition-colors ${disabled ? 'border-slate-800 text-slate-600 cursor-not-allowed' : armed ? 'border-amber-400 bg-amber-400 text-slate-950' : 'border-amber-500/40 text-amber-200 hover:bg-amber-500/15'}`}>
                        {KIND_ICON[kind]} {COMMAND_LABEL[kind].toUpperCase()}
                    </button>
                );
            })}
            {(() => {
                const armed = aim?.type === 'recon';
                return (
                    <button
                        disabled={left <= 0 && !freeLook}
                        aria-pressed={armed}
                        onClick={() => setAim(armed ? null : { type: 'recon' })}
                        title={`Send scouts to one district, anywhere: a proper count of the enemy there, whether the line is braced, whether their reserve is coming in, and whether a massing looks real or a show (right about ${Math.round(edgeOf(war, side).recon * 100)}% of the time). ${freeLook ? 'The first look of the round is free.' : 'Costs 1 command point.'} Click it, then click a district.${left <= 0 && !freeLook ? ' No command points left this round.' : ''}`}
                        className={`flex items-center gap-1 px-2 py-1 rounded border text-[9px] font-display tracking-[0.1em] transition-colors ${left <= 0 && !freeLook ? 'border-slate-800 text-slate-600 cursor-not-allowed' : armed ? 'border-amber-400 bg-amber-400 text-slate-950' : 'border-teal-500/40 text-teal-200 hover:bg-teal-500/15'}`}>
                        <Telescope size={10} /> SCOUT
                    </button>
                );
            })()}
            {mine.map(o => {
                const mineToCancel = o.placed === round && !o.auto;
                const when = o.active === round ? 'this round' : 'next round';
                return (
                    <span key={o.id}
                        className="flex items-center gap-1 px-1.5 py-0.5 rounded border border-slate-700/70 bg-slate-900/60 text-[9px] font-mono text-slate-200"
                        title={`${COMMAND_LABEL[o.kind]} at district ${o.sector}, in effect ${when}${o.auto ? ' (your general\'s order)' : ''}.`}>
                        {KIND_ICON[o.kind]} D{o.sector}
                        <span className="text-slate-500">{o.active === round ? 'now' : 'next'}</span>
                        {mineToCancel && (
                            <button onClick={() => order('MIL_COMMAND_ORDER', { planetId: planet.id, cancel: o.id }, `${COMMAND_LABEL[o.kind]} called off`)}
                                className="text-slate-500 hover:text-rose-300" title="Take this order back and get the point back" aria-label={`Cancel ${COMMAND_LABEL[o.kind]} at district ${o.sector}`}>
                                <X size={10} />
                            </button>
                        )}
                    </span>
                );
            })}
            {massing.length > 0 && (
                <span className="basis-full text-[9.5px] text-rose-300" role="status">
                    Enemy massing at {massing.map(s => `D${s}`).join(' and ')}. One may be a feint. Brace where you think the real blow falls, or scout one first.
                </span>
            )}
            {findingsOf(war, side, round).map(f => (
                <span key={`recon-${f.sector}`} className="basis-full text-[9.5px] text-teal-200" role="status">
                    Scouts, {findingText(f)}
                </span>
            ))}
        </div>
    );
}

/**
 * The reserve (lib/combat/siege/reserves.ts): pieces held off the board, and
 * the one order that sends them all in at one district.
 */
export function ReserveRow({ planet, war, side, aim, setAim, order }: {
    planet: any; war: DistrictWarState; side: Side;
    aim: GroundAim | null; setAim: (a: GroundAim | null) => void; order: Order;
}) {
    const round = (planet.siege?.cycleCount ?? 0) + 1;
    const held = reserveOf(war, side);
    const men = Math.round(held.reduce((s, f) => s + f.strength, 0));
    const ready = formedUp(war, side, round);
    const commit = commitOf(war, side);
    const left = pointsLeft(war, side, round);
    const canHold = (war.formations ?? []).filter(f => f.side === side && f.strength > 0 && !holdBlocked(war, side, f.id));
    const armed = aim?.type === 'reserve';
    const enemy = war.enemyReserve ?? 'none';
    const commitOff = !ready.length || left <= 0;
    const unit = (t: string) => t.replace(/_/g, ' ').toLowerCase();
    return (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2 border-b border-slate-800/80">
            <span className="flex items-center gap-1.5 text-[8px] font-display tracking-[0.18em] text-slate-500 uppercase"
                title={`Men held off the board: the enemy cannot see or hit them, and knows only roughly how many. Up to ${Math.round(edgeOf(war, side).reserveShare * 100)}% of your army. Committing sends everything that has formed up to ONE district at the start of next round, rested and fighting ${Math.round((RESERVE_SHOCK_MULT - 1) * 100)}% harder that round. A committed piece never goes back into reserve.`}>
                <Users size={10} /> Reserve
                <span className="font-mono text-[10px] tracking-normal text-slate-200 normal-case">{men > 0 ? `${men} men` : 'none'}</span>
            </span>
            {held.map(f => (
                <span key={f.id} className="flex items-center gap-1 px-1.5 py-0.5 rounded border border-slate-700/70 bg-slate-900/60 text-[9px] font-mono text-slate-200"
                    title={f.heldRound === round ? 'Pulled out this round: it forms up next round. You can still put it back.' : 'Formed up and ready to commit.'}>
                    {unit(f.unitType)} {Math.round(f.strength)}
                    {f.heldRound === round
                        ? <button onClick={() => order('MIL_COMMAND_ORDER', { planetId: planet.id, unhold: f.id }, 'Back to the line')}
                            className="text-slate-500 hover:text-rose-300" title="Put it back where it stood" aria-label="Put it back where it stood"><X size={10} /></button>
                        : <span className="text-emerald-400">ready</span>}
                </span>
            ))}
            {canHold.length > 0 && (
                <select
                    value=""
                    onChange={e => { if (e.target.value) order('MIL_COMMAND_ORDER', { planetId: planet.id, hold: e.target.value }, 'Held in reserve'); }}
                    aria-label="Pull a piece into reserve"
                    title="Pull a piece out of the line into reserve. Free. Only from quiet ground you hold; it can go back this round, not after."
                    className="rounded border border-slate-700/70 bg-slate-900 px-1.5 py-1 text-[9px] font-display tracking-[0.1em] text-slate-300 hover:border-amber-500/50">
                    <option value="">HOLD BACK…</option>
                    {canHold.map(f => (
                        <option key={f.id} value={f.id}>{unit(f.unitType)} {Math.round(f.strength)} · D{f.sectorIndex}</option>
                    ))}
                </select>
            )}
            {commit ? (
                <span className="flex items-center gap-1 px-1.5 py-0.5 rounded border border-emerald-600/50 text-[9px] font-mono text-emerald-300"
                    title="The reserve goes in at the start of next round. It cannot be recalled once the round resolves.">
                    GOES IN AT D{commit.sector}
                    {commit.round === round && !commit.auto && (
                        <button onClick={() => order('MIL_COMMAND_ORDER', { planetId: planet.id, cancelCommit: true }, 'Reserve stood down')}
                            className="text-slate-500 hover:text-rose-300" title="Take the order back and get the point back" aria-label="Cancel the reserve's orders"><X size={10} /></button>
                    )}
                </span>
            ) : held.length > 0 && (
                <button
                    disabled={commitOff}
                    aria-pressed={armed}
                    onClick={() => setAim(armed ? null : { type: 'reserve' })}
                    title={`Send the whole formed-up reserve in at one district: one you hold, or an enemy district next to one. Costs 1 command point. There is no taking it back after the round.${!ready.length ? ' It needs a round to form up.' : left <= 0 ? ' No command points left this round.' : ''}`}
                    className={`px-2 py-1 rounded border text-[9px] font-display tracking-[0.1em] transition-colors ${commitOff ? 'border-slate-800 text-slate-600 cursor-not-allowed' : armed ? 'border-amber-400 bg-amber-400 text-slate-950' : 'border-emerald-500/50 text-emerald-200 hover:bg-emerald-500/15'}`}>
                    COMMIT RESERVE
                </button>
            )}
            <span className={`ml-auto text-[9.5px] ${enemy === 'none' ? 'text-slate-500' : 'text-rose-300'}`}
                title="How large the enemy's reserve looks. You cannot see where it is or where it will land.">
                Enemy reserve: {enemy}
            </span>
        </div>
    );
}

const REVEAL_TEXT = (r: CommandReveal, mine: boolean): string => {
    const at = `D${r.sector}`;
    if (r.kind === 'main') return mine
        ? (r.outcome === 'read' ? `They read your main effort at ${at}.` : `Your main effort at ${at} caught them unready.`)
        : (r.outcome === 'read' ? `You read their main effort at ${at}.` : `Their main effort fell on ${at}, unbraced.`);
    if (r.kind === 'feint') return mine
        ? (r.outcome === 'bit' ? `They braced for your feint at ${at}.` : `They ignored your feint at ${at}.`)
        : (r.outcome === 'bit' ? `${at} was a feint: you braced for nothing.` : `Their massing at ${at} was a feint.`);
    return mine
        ? (r.outcome === 'idle' ? `Your brace at ${at} met nothing.` : '')
        : (r.outcome === 'idle' ? `They braced ${at} for nothing.` : '');
};

/** The last round's orders, all shown: who read whom. */
export function CommandReveals({ war, side }: { war: DistrictWarState; side: Side }) {
    const reveals = war.commandReport?.reveals ?? [];
    const lines = reveals
        .map(r => ({ r, mine: r.side === side, text: REVEAL_TEXT(r, r.side === side) }))
        .filter(l => l.text);
    const landed = war.reserveLanded ?? [];
    if (!lines.length && !landed.length) return null;
    const good = (l: typeof lines[number]) => l.mine
        ? (l.r.outcome === 'landed' || l.r.outcome === 'bit')
        : (l.r.kind === 'main' ? l.r.outcome === 'read' : l.r.kind === 'brace' ? l.r.outcome === 'idle' : l.r.outcome === 'ignored');
    return (
        <div className="px-3 py-1 border-b border-slate-900/80 flex flex-wrap gap-x-3 gap-y-0.5 text-[9.5px]">
            {lines.map((l, i) => (
                <span key={i} className={good(l) ? 'text-emerald-300' : l.r.kind === 'feint' && !l.mine && l.r.outcome === 'ignored' ? 'text-slate-400' : 'text-rose-300'}>{l.text}</span>
            ))}
            {landed.map((r, i) => (
                <span key={`res-${i}`} className={r.side === side ? 'text-emerald-300' : 'text-rose-300'}>
                    {r.side === side ? `Your reserve went in at D${r.sector}: ${r.men} men.` : `Their reserve came in at D${r.sector}: about ${Math.round(r.men / 50) * 50} men.`}
                </span>
            ))}
        </div>
    );
}

/** Under "More": the ticker that follows the board's replay, the weather, the report card. */
export function RoundDetails({ war, side }: { war: DistrictWarState; side: Side }) {
    const [reportOpen, setReportOpen] = React.useState(false);
    const report = war.lastReport;
    const key = reportKey(report);
    const p = usePlayback(key);
    const timeline = React.useMemo(() => reportTimeline(report), [report]);
    const shown = p == null ? timeline.slice(-2) : timeline.filter(l => l.t <= p).slice(-2);
    const weather = war.weather?.kind ?? 'clear';
    return (
        <div className="border-t border-slate-900/80">
            <div className="flex items-start gap-3 px-3 py-2">
                <div className="flex-1 min-w-0 space-y-0.5 font-mono text-[9.5px] leading-snug">
                    {shown.length === 0 && <div className="text-slate-600">{report ? `Round ${report.cycle}: nothing was fought.` : 'No fighting yet this war.'}</div>}
                    {shown.map((l, i) => (
                        <div key={`${l.t}-${i}`} className={`${SIDE_TEXT[l.side]} ${i === shown.length - 1 && p != null ? 'opacity-100' : 'opacity-70'} truncate`}
                            title={l.text}>
                            {l.sector != null && <span className="text-slate-500">D{l.sector} · </span>}{l.text}
                        </div>
                    ))}
                </div>
                <div className="flex flex-col items-end gap-1 shrink-0">
                    <span className="flex items-center gap-1 text-[8px] font-display tracking-[0.15em] uppercase text-slate-400"
                        title="Weather: rain, storms and snow bog down armour and blind the guns; fog favours the ambush; storms ground air drops.">
                        <CloudRain size={10} /> {WEATHER_LABEL[weather]}
                    </span>
                    {report && (
                        <div className="flex gap-1">
                            <button onClick={() => key && startPlayback(key)}
                                className="flex items-center gap-1 px-1.5 py-0.5 rounded border border-slate-700/60 text-[8px] font-display tracking-[0.12em] text-slate-400 hover:text-slate-100"
                                title="Replay the last round on the board">
                                <Play size={9} /> REPLAY
                            </button>
                            <button onClick={() => setReportOpen(o => !o)}
                                className={`flex items-center gap-1 px-1.5 py-0.5 rounded border text-[8px] font-display tracking-[0.12em] ${reportOpen ? 'border-amber-500/50 text-amber-300' : 'border-slate-700/60 text-slate-400 hover:text-slate-100'}`}
                                title="Why each fight went the way it did">
                                <FileText size={9} /> REPORT
                            </button>
                        </div>
                    )}
                </div>
            </div>

            {reportOpen && report && (
                <div className="max-h-48 overflow-y-auto px-3 pb-2 space-y-1.5">
                    <div className="text-[8px] font-display tracking-[0.18em] uppercase text-slate-500">Round {report.cycle}</div>
                    {report.districts.length === 0 && <div className="text-[9px] text-slate-500">No district changed hands by force.</div>}
                    {report.districts.map(d => {
                        const won = d.holder === side;
                        return (
                            <div key={d.sector} className="rounded border border-slate-800/80 bg-slate-900/50 px-2 py-1">
                                <div className="flex items-center gap-2 text-[9px]">
                                    <span className="font-mono text-slate-300">D{d.sector}</span>
                                    <span className="text-slate-500 capitalize">{d.terrain}</span>
                                    <span className={won ? 'text-emerald-300' : 'text-rose-300'}>
                                        {d.captured ? (won ? 'TAKEN' : 'LOST') : (won ? 'HELD' : 'REPULSED')}
                                    </span>
                                    <span className="ml-auto font-mono text-slate-400">
                                        <span className="text-red-300">{d.men.attacker}</span>/<span className="text-red-400/70">−{d.lost.attacker}</span>
                                        {'  vs  '}
                                        <span className="text-sky-300">{d.men.defender}</span>/<span className="text-sky-400/70">−{d.lost.defender}</span>
                                    </span>
                                </div>
                                {d.factors.length > 0 && (
                                    <div className="flex flex-wrap gap-1 mt-1">
                                        {d.factors.map((f, i) => (
                                            <span key={i}
                                                className={`px-1 rounded text-[8px] font-mono border ${f.side === side ? 'border-emerald-700/50' : 'border-rose-700/50'} ${f.mult >= 1 ? 'text-slate-200' : 'text-slate-500'}`}
                                                title={`${f.side === side ? 'Yours' : 'Theirs'}: ×${f.mult.toFixed(2)}`}>
                                                {f.side === side ? '' : '⟂ '}{f.label} {f.mult >= 1 ? '+' : '−'}{Math.round(Math.abs(f.mult - 1) * 100)}%
                                            </span>
                                        ))}
                                    </div>
                                )}
                            </div>
                        );
                    })}
                    {(report.events ?? []).map((e, i) => (
                        <div key={`ev-${i}`} className={`text-[9px] ${SIDE_TEXT[e.side]}`}>⚡ {e.text}</div>
                    ))}
                </div>
            )}
        </div>
    );
}
