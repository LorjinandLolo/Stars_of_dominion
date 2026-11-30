"use client";

// components/planet/PlanetSurfaceView.tsx
// Layer 2 — the planet view. Clicking a planet dives into its living
// strategic board: 64 organic Voronoi districts. The world built in
// peacetime is the battlefield of the later ground-war system, so terrain,
// regions, buildings and infrastructure all live HERE, not in a spreadsheet.

import React from 'react';
import { useUIStore } from '@/lib/store/ui-store';
import { generateSurface } from '@/lib/planet-surface/generator';
import { computeSectorOccupancy, type SectorOccupant } from '@/lib/planet-surface/occupancy';
import { SURFACE_WEDGES } from '@/lib/planet-surface/types';
import { BUILDINGS } from '@/data/buildings';
import { computeSurfaceGeometry, computeCoastlines, glyphSizeForArea, pointInPolygon, BOARD_SIZE, CX, CY, PLANET_RADIUS } from './surfaceGeometry';
import { TERRAIN_META, ARCHETYPE_CORE, ARCHETYPE_LABEL, climateOf, terrainColor } from './terrainMeta';
import SectorInspector from './SectorInspector';
import DistrictScenery from './DistrictScenery';
import BuildingMotif from './BuildingMotif';
import WarLayer from './WarLayer';
import RiverLayer from './RiverLayer';
import OrbitLayer from './OrbitLayer';
import { buildRivers, portal } from './riverPaths';
import type { CityTier } from './CityScenery';
import WarHud from './WarHud';
import BattleStoryPanel from './BattleStoryPanel';
import type { BattleStory } from '@/lib/combat/siege/battle-story';
import { TOP_TIER, devEffects, tierOf } from '@/lib/development/ladder';
import { aimLabel, callInTargets, type GroundAim } from './GroundCommandPanel';
import { commitOf, commitTargets } from '@/lib/combat/siege/reserves';
import { findingsOf } from '@/lib/combat/siege/recon';
import { CALL_INS } from '@/lib/combat/siege/call-ins';
import { COMMAND_LABEL, commandTargets, ordersOf } from '@/lib/combat/siege/command-orders';
import { canDropOn } from '@/lib/combat/siege/air-drop';
import { controllerOf, isPassable } from '@/lib/combat/siege/district-front';
import { veteranLevel, VET_LABEL, type Formation } from '@/lib/combat/siege/formations';
import UnitPieces from './UnitPieces';
import { dispatchOrder } from '@/lib/multiplayer/order-client';
import { computeRoadNetwork, computeBridges } from './roadNetwork';
import CampOverlay from './CampOverlay';
import type { DepositKind } from '@/lib/planet-surface/types';

/** Deposit markers on the board (lib/planet-surface/generator.ts carveFeatures). */
const DEPOSIT_META: Record<DepositKind, { label: string; color: string }> = {
    ore: { label: 'Ore seam', color: '#d6d3d1' },
    rare_minerals: { label: 'Rare minerals', color: '#e879f9' },
    geothermal: { label: 'Geothermal vent', color: '#fb923c' },
    ice: { label: 'Ice deposit', color: '#a5f3fc' },
    fertile: { label: 'Fertile soil', color: '#bef264' },
    relic: { label: 'Precursor relic', color: '#fde047' },
};
import { factionColor } from '@/components/galaxy/starVisuals';
import { terrainCostForCiv } from '@/lib/factions/terrain-affinity';
import { formatPercent } from '@/lib/ui/format';
import {
    X, Users, Landmark, Wrench, Heart, AlertTriangle, PanelsTopLeft, Hammer,
} from 'lucide-react';

const BUILDING_BY_ID = new Map(BUILDINGS.map(b => [b.id, b]));

export default function PlanetSurfaceView() {
    const surfacePlanetId = useUIStore(s => s.surfacePlanetId);
    const setSurfacePlanet = useUIStore(s => s.setSurfacePlanet);
    const planets = useUIStore(s => s.planets);
    const factions = useUIStore(s => s.factions);
    const playerFactionId = useUIStore(s => s.playerFactionId);

    /**
     * Per-civilization ground cost for the reach overlay — Infernoid heat
     * immunity, Movanite swarm speed. The worker passes the same override to
     * legalMoves when it validates the order, so the preview and the
     * authoritative check agree; undefined for the other twelve empires leaves
     * legalMoves on its original path.
     */
    const terrainCostOverride = React.useMemo(
        () => terrainCostForCiv((factions as any)?.[playerFactionId ?? '']?.civilizationId),
        [factions, playerFactionId],
    );
    const setConstructionPlanet = useUIStore(s => s.setConstructionPlanet);
    const systemViewId = useUIStore(s => s.systemViewId);
    const armies = useUIStore(s => s.armies);
    const fleets = useUIStore(s => s.fleets) as any[];
    const nowSeconds = useUIStore(s => s.nowSeconds);

    const planet = planets.find((p: any) => p.id === surfacePlanetId);

    const [selectedSector, setSelectedSector] = React.useState<number | null>(null);
    const [hover, setHover] = React.useState<{ index: number; x: number; y: number } | null>(null);
    const [hoverRegion, setHoverRegion] = React.useState<string | null>(null);
    const [legendOpen, setLegendOpen] = React.useState(false);
    const [selectedFormations, setSelectedFormations] = React.useState<string[]>([]);
    const [redeployMode, setRedeployMode] = React.useState(false);
    /** Support armed in the war bar and waiting for a district: its targets light up on the board. */
    const [aim, setAim] = React.useState<GroundAim | null>(null);
    /** The last battle's story is open over the board. */
    const [storyOpen, setStoryOpen] = React.useState(false);
    const [hoverPiece, setHoverPiece] = React.useState<{ f: Formation; x: number; y: number } | null>(null);
    /** Marquee drag-select: box corners in board coordinates. */
    const [marquee, setMarquee] = React.useState<{ from: [number, number]; to: [number, number]; add: boolean } | null>(null);
    const boardRef = React.useRef<SVGSVGElement | null>(null);

    /** Issues a march order to every selected formation. */
    const orderSelection = React.useCallback((sectorIndex: number, opts?: { queue?: boolean; redeploy?: boolean }) => {
        const forms = planet?.siege?.districts?.formations ?? [];
        for (const id of selectedFormations) {
            const f = forms.find((x: any) => x.id === id);
            if (!f || f.strength <= 0) continue;
            const verb = opts?.redeploy ? 'redeploys to' : opts?.queue ? 'routed via' : 'advances to';
            dispatchOrder({
                actionId: 'MIL_MOVE_FORMATION',
                factionId: playerFactionId || 'PLAYER_FACTION',
                payload: {
                    planetId: planet.id, formationId: f.id, sectorIndex,
                    queue: !!opts?.queue, redeploy: !!opts?.redeploy,
                },
                label: `${String(f.unitType).replace(/_/g, ' ')} ${verb} district ${sectorIndex}`,
            });
        }
        if (!opts?.queue) {
            setRedeployMode(false);
            setSelectedFormations([]);
        }
    }, [planet, selectedFormations, playerFactionId]);

    /** Screen point → board coordinates. */
    const toBoard = React.useCallback((clientX: number, clientY: number): [number, number] | null => {
        const svg = boardRef.current;
        const ctm = svg?.getScreenCTM();
        if (!svg || !ctm) return null;
        const p = svg.createSVGPoint();
        p.x = clientX; p.y = clientY;
        const q = p.matrixTransform(ctm.inverse());
        return [q.x, q.y];
    }, []);

    // B toggles strategic redeployment (HOI4). Esc clears the selection first.
    React.useEffect(() => {
        if (!planet?.siege) return;
        const onKey = (e: KeyboardEvent) => {
            const typing = (e.target as HTMLElement)?.tagName === 'INPUT' || (e.target as HTMLElement)?.tagName === 'TEXTAREA';
            if (typing) return;
            if (e.key === 'b' || e.key === 'B') {
                e.preventDefault();
                setRedeployMode(m => !m);
            } else if (e.key === 'Escape' && (selectedFormations.length || redeployMode || aim)) {
                e.preventDefault();
                setRedeployMode(false);
                setSelectedFormations([]);
                setAim(null);
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [planet?.siege, selectedFormations.length, redeployMode, aim]);

    // Board disappears with the planet (e.g. stale id after a sync purge).
    React.useEffect(() => {
        if (surfacePlanetId && !planet) setSurfacePlanet(null);
    }, [surfacePlanetId, planet, setSurfacePlanet]);

    // Esc returns to the galaxy — but only when no workspace is open on top
    // (CommandWorkspace owns Esc while a dock panel is expanded). Mirror the
    // selection in a ref so the handler never writes one store inside another
    // setState updater (React forbids updates during render).
    const selectedSectorRef = React.useRef<number | null>(null);
    React.useEffect(() => { selectedSectorRef.current = selectedSector; }, [selectedSector]);
    React.useEffect(() => {
        if (!surfacePlanetId) return;
        const onKey = (e: KeyboardEvent) => {
            // `defaultPrevented` = a higher layer (modal, dock workspace)
            // already consumed this keystroke; regardless of listener
            // registration order, we must not also act on it.
            if (e.key !== 'Escape' || e.defaultPrevented) return;
            if (useUIStore.getState().activeTab !== 'galaxy') return;
            e.preventDefault();
            if (selectedSectorRef.current !== null) {
                setSelectedSector(null);   // first Esc: drop selection
            } else {
                setSurfacePlanet(null);    // second Esc: leave the planet
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [surfacePlanetId, setSurfacePlanet]);

    // Reset transient state when switching planets.
    React.useEffect(() => {
        setSelectedSector(null);
        setHover(null);
        setHoverRegion(null);
        setAim(null);
        setHoverPiece(null);
    }, [surfacePlanetId]);

    const tagKey = (planet?.tags ?? []).join(',');
    const surface = React.useMemo(
        () => planet ? generateSurface(planet.id, planet.planetType, planet.tags) : null,
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [planet?.id, planet?.planetType, tagKey]
    );
    const occupancy = React.useMemo(
        () => (planet && surface) ? computeSectorOccupancy(planet, surface) : new Map<number, SectorOccupant>(),
        [planet, surface]
    );
    const geo = React.useMemo(() => surface ? computeSurfaceGeometry(surface) : null, [surface]);

    // Districts the armed support can hit, and the order a click on one sends.
    const aimWar = planet?.siege?.districts;
    const aimSide: 'attacker' | 'defender' | null = !planet?.siege ? null
        : planet.siege.attackerEmpireId === playerFactionId ? 'attacker'
        : planet.siege.defenderEmpireId === playerFactionId ? 'defender' : null;
    // The battle told back: when a battle you were in ends while you are looking
    // at the world, its story opens by itself. Afterwards it is one button away.
    const lastBattle: BattleStory | undefined = (planet as any)?.lastBattle;
    const watchedSiege = React.useRef(false);
    const seenStory = React.useRef<string | undefined>(undefined);
    React.useEffect(() => {
        if (planet?.siege && aimSide) watchedSiege.current = true;
        const id = lastBattle?.id;
        if (id && id !== seenStory.current && !planet?.siege) {
            if (seenStory.current !== undefined || watchedSiege.current) {
                if (watchedSiege.current) setStoryOpen(true);
                watchedSiege.current = false;
            }
        }
        if (!planet?.siege) seenStory.current = id ?? '';
    }, [planet?.siege, lastBattle?.id, aimSide]);

    const aimTargets = React.useMemo<number[]>(() => {
        if (!aim || !surface || !aimWar || !aimSide) return [];
        if (aim.type === 'command') return commandTargets(surface, aimWar, aimSide, aim.kind);
        if (aim.type === 'call_in') return callInTargets(planet, surface, aimWar, aimSide, aim.kind);
        if (aim.type === 'recon') return surface.sectors.filter(s => isPassable(s)).map(s => s.index);
        if (aim.type === 'reserve') return commitTargets(surface, aimWar, aimSide);
        // A drop goes behind the line: any land the invader does not hold yet.
        return surface.sectors.filter(s => canDropOn(surface, s.index) && controllerOf(aimWar, s.index) !== 'attacker').map(s => s.index);
    }, [aim, surface, aimWar, aimSide, planet]);
    const fireAim = (sectorIndex: number) => {
        if (!aim || !planet) return;
        if (aim.type === 'command') {
            dispatchOrder({
                actionId: 'MIL_COMMAND_ORDER', factionId: playerFactionId || 'PLAYER_FACTION',
                payload: { planetId: planet.id, kind: aim.kind, sectorIndex },
                label: `${COMMAND_LABEL[aim.kind]} at district ${sectorIndex}`,
            });
        } else if (aim.type === 'recon') {
            dispatchOrder({
                actionId: 'MIL_COMMAND_ORDER', factionId: playerFactionId || 'PLAYER_FACTION',
                payload: { planetId: planet.id, kind: 'recon', sectorIndex },
                label: `Scouts sent to district ${sectorIndex}`,
            });
        } else if (aim.type === 'reserve') {
            dispatchOrder({
                actionId: 'MIL_COMMAND_ORDER', factionId: playerFactionId || 'PLAYER_FACTION',
                payload: { planetId: planet.id, commit: sectorIndex },
                label: `Reserve committed at district ${sectorIndex}`,
            });
        } else if (aim.type === 'call_in') {
            dispatchOrder({
                actionId: 'MIL_GROUND_CALL_IN', factionId: playerFactionId || 'PLAYER_FACTION',
                payload: { planetId: planet.id, kind: aim.kind, sectorIndex },
                label: `${CALL_INS[aim.kind].label} on district ${sectorIndex}`,
            });
        } else {
            dispatchOrder({
                actionId: 'MIL_AIR_DROP', factionId: playerFactionId || 'PLAYER_FACTION',
                payload: { fleetId: aim.fleetId, planetId: planet.id, sectorIndex },
                label: `Air drop on district ${sectorIndex}`,
            });
        }
        setAim(null);
    };

    // Marquee drag-select: box the formations you want, then command them all.
    React.useEffect(() => {
        if (!marquee) return;
        const move = (e: PointerEvent) => {
            const pt = toBoard(e.clientX, e.clientY);
            if (pt) setMarquee(m => (m ? { ...m, to: pt } : m));
        };
        const up = () => {
            setMarquee(null);
            const forms = planet?.siege?.districts?.formations;
            if (!forms || !geo) return;
            const side = planet.siege.attackerEmpireId === playerFactionId ? 'attacker'
                : planet.siege.defenderEmpireId === playerFactionId ? 'defender' : null;
            if (!side) return;
            const x0 = Math.min(marquee.from[0], marquee.to[0]);
            const x1 = Math.max(marquee.from[0], marquee.to[0]);
            const y0 = Math.min(marquee.from[1], marquee.to[1]);
            const y1 = Math.max(marquee.from[1], marquee.to[1]);
            // Too small to be a deliberate box — treat it as a click.
            if (Math.hypot(x1 - x0, y1 - y0) < 12) return;
            const boxed = forms
                .filter((f: any) => f.side === side && f.strength > 0)
                .filter((f: any) => {
                    const c = geo.centroids[f.sectorIndex];
                    return c && c[0] >= x0 && c[0] <= x1 && c[1] >= y0 && c[1] <= y1;
                })
                .map((f: any) => f.id);
            setSelectedFormations(prev => marquee.add
                ? Array.from(new Set([...prev, ...boxed]))
                : boxed);
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
        return () => {
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', up);
        };
    }, [marquee, toBoard, planet, geo, playerFactionId]);
    const roads = React.useMemo(
        () => (surface && geo)
            ? computeRoadNetwork(surface, geo, occupancy, id => BUILDING_BY_ID.get(id)?.category)
            : [],
        [surface, geo, occupancy]
    );
    const coastlines = React.useMemo(
        () => (surface && geo)
            ? computeCoastlines(geo, i => surface.sectors[i].terrain === 'ocean')
            : [],
        [surface, geo]
    );
    const bridges = React.useMemo(() => computeBridges(roads), [roads]);
    /**
     * Route segments touching each district, so nothing is ever built on top
     * of a road, rail or supply line. Power lines are aerial — pylons don't
     * clear ground, so they are excluded.
     */
    const routesBySector = React.useMemo(() => {
        const m = new Map<number, Array<[[number, number], [number, number]]>>();
        for (const e of roads) {
            if (e.kind === 'power') continue;
            for (const idx of [e.a, e.b]) {
                const list = m.get(idx) ?? [];
                list.push([e.from as [number, number], e.to as [number, number]]);
                m.set(idx, list);
            }
        }
        return m;
    }, [roads]);
    // Bearing of the first ground route touching each district — urban main
    // streets align to it so local streets continue the highway.
    const bearingBySector = React.useMemo(() => {
        const m = new Map<number, number>();
        for (const e of roads) {
            if (e.kind === 'power') continue;
            const ang = Math.atan2(e.to[1] - e.from[1], e.to[0] - e.from[0]);
            if (!m.has(e.a)) m.set(e.a, ang);
            if (!m.has(e.b)) m.set(e.b, ang);
        }
        return m;
    }, [roads]);

    // Rivers, built once: drawn by RiverLayer, and kept clear by the scenery.
    const riverShapes = React.useMemo(() => (surface && geo) ? buildRivers(surface, geo) : null, [surface, geo]);
    const waterBySector = React.useMemo(() => {
        const m = new Map<number, Array<{ a: [number, number]; b: [number, number]; hw: number }>>();
        if (!riverShapes || !geo) return m;
        for (const line of riverShapes.lines) {
            for (let k = 0; k + 1 < line.pts.length; k += 2) {
                const a = line.pts[k], b = line.pts[Math.min(line.pts.length - 1, k + 2)];
                const mid: [number, number] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
                const idx = geo.polygons.findIndex(poly => poly.length >= 3 && pointInPolygon(mid, poly));
                if (idx < 0) continue;
                const list = m.get(idx) ?? [];
                list.push({ a, b, hw: line.widths[k] / 2 + 1.5 });
                m.set(idx, list);
            }
        }
        return m;
    }, [riverShapes, geo]);
    // Each urban district's place in the settlement (downtown, the ring
    // around it, the suburbs, a town) and the borders its streets leave by.
    const cityBySector = React.useMemo(() => {
        const m = new Map<number, { tier: CityTier; seat: boolean; exits: [number, number][] }>();
        if (!surface || !geo) return m;
        // How much of the land is city is the world's rung on the development
        // ladder (lib/development/ladder.ts): the districts that are built on
        // first, then outward from the centre. Drawing only; the terrain the
        // armies fight over is still the generator's.
        const dev = devEffects(planet);
        const grown = new Set<number>();
        if (dev.footprint > 0) {
            const built = new Set<number>((planet?.tiles ?? [])
                .filter((t: any) => t?.buildingId && t.constructionState === 'active' && Number.isInteger(t.sectorIndex))
                .map((t: any) => t.sectorIndex as number));
            const land = surface.sectors.filter(s => isPassable(s) && s.terrain !== 'ocean');
            const want = Math.round(dev.footprint * land.length);
            [...land]
                .sort((a, b) => (Number(built.has(b.index)) - Number(built.has(a.index))) || (a.ring - b.ring) || (a.index - b.index))
                .slice(0, want)
                .forEach(s => grown.add(s.index));
        }
        const urban = (i: number) => surface.sectors[i]?.terrain === 'urban' || grown.has(i);
        const hops = new Map<number, number>();
        if (urban(0)) {
            hops.set(0, 0);
            for (const q = [0]; q.length;) {
                const c = q.shift()!;
                for (const j of geo.cellNeighbors[c] ?? []) if (urban(j) && !hops.has(j) && !surface.sectors[j].town) { hops.set(j, hops.get(c)! + 1); q.push(j); }
            }
        }
        for (const sec of surface.sectors) {
            if (!urban(sec.index)) continue;
            const h = hops.get(sec.index);
            // The towers spread outward as the world climbs: one district of them, then rings.
            const tier: CityTier = sec.town && dev.downtown === 0 ? 'town'
                : h !== undefined && h <= dev.downtown ? 'downtown'
                : h !== undefined && h <= dev.downtown + 1 ? 'city'
                : h !== undefined ? 'suburb' : (sec.ring <= 1 || dev.downtown > 0 ? 'city' : 'town');
            const exits = (geo.cellNeighbors[sec.index] ?? []).filter(urban).map(j => portal(geo, sec.index, j) as [number, number]);
            m.set(sec.index, { tier, seat: sec.index === 0 && sec.regionId === 'region-capital', exits });
        }
        return m;
    }, [surface, geo, planet?.development?.tier, planet?.tiles]);

    if (!surfacePlanetId || !planet || !surface || !geo) return null;

    // A destroyed world has no surface to show (lib/combat/planet-ruin.ts).
    if (planet.destroyed) {
        return (
            <div className="absolute inset-0 z-40 flex flex-col items-center justify-center bg-slate-950/95 text-center gap-3">
                <div className="text-[13px] font-display tracking-[0.3em] text-orange-300 uppercase">{planet.name}</div>
                <div className="text-[11px] text-slate-400 max-w-sm">There is no surface. A field of debris drifts where the world was.</div>
                <button onClick={() => setSurfacePlanet(null)} className="px-3 py-1.5 rounded border border-slate-600 text-[10px] text-slate-300 hover:bg-white/10">Return</button>
            </div>
        );
    }
    // A glassed world draws as glass whatever its terrain was.
    const worldClimate = planet.glassed ? 'glassed' : climateOf(surface.archetype);
    const isOwner = planet.ownerId === playerFactionId;
    // Anything above the world worth drawing in orbit (OrbitLayer decides the rest).
    const inOrbit = ((planet.orbital?.slots ?? []) as any[]).some(sl => sl.structureId && sl.state !== 'empty')
        || (isOwner && (planet.orbital?.slots?.length ?? 0) > 0)
        || (fleets ?? []).some((f: any) => f.orbitingPlanetId === planet.id
            || (planet.siege && f.currentSystemId === planet.systemId && !f.destinationSystemId && f.factionId === planet.siege.attackerEmpireId));
    const ownerFaction = factions[planet.ownerId];
    const regionById = new Map(surface.regions.map(r => [r.id, r]));
    const [coreInner, coreOuter] = ARCHETYPE_CORE[surface.archetype];
    const selected = selectedSector !== null ? surface.sectors[selectedSector] : null;
    const developedCount = occupancy.size;

    return (
        <div
            className="absolute inset-0 z-40 flex flex-col bg-[radial-gradient(ellipse_at_center,_#0b1120_0%,_#020617_85%)]"
            style={{ animation: 'planetRise 0.35s ease-out' }}
        >
            {/* ── Header ─────────────────────────────────────────────────── */}
            <div className="flex items-center justify-between px-4 h-14 border-b border-slate-800/60 bg-slate-950/70 backdrop-blur-sm flex-shrink-0">
                <div className="flex items-center gap-3 min-w-0">
                    <div
                        className="w-8 h-8 rounded-full flex-shrink-0 border border-white/20"
                        style={{ background: `radial-gradient(circle at 35% 35%, ${coreInner}, ${coreOuter})` }}
                    />
                    <div className="min-w-0">
                        <div className="text-[13px] font-display tracking-[0.2em] text-slate-100 uppercase truncate">{planet.name}</div>
                        <div className="text-[8px] font-display tracking-[0.15em] text-slate-500 uppercase">
                            {ARCHETYPE_LABEL[surface.archetype]} · {planet.planetType} · {(ownerFaction as any)?.name ?? planet.ownerId?.replace(/^faction-/, '') ?? 'Unclaimed'}
                        </div>
                    </div>
                </div>

                <div className="hidden md:flex items-center gap-4 text-[9px] font-mono">
                    <span className="flex items-center gap-1 text-slate-300" title="Population">
                        <Users size={11} className="text-slate-500" />{Math.floor(planet.population ?? 0).toLocaleString()}
                    </span>
                    <span className="flex items-center gap-1 text-emerald-400" title="Stability">
                        <Landmark size={11} />{formatPercent(planet.stability ?? 0, 3)}
                    </span>
                    <span className="flex items-center gap-1 text-pink-400" title="Happiness">
                        <Heart size={11} />{formatPercent(planet.happiness ?? 0, 1)}
                    </span>
                    {(planet.unrest ?? 0) > 20 && (
                        <span className="flex items-center gap-1 text-amber-400 animate-pulse" title="Unrest">
                            <AlertTriangle size={11} />{formatPercent(planet.unrest, 1)}
                        </span>
                    )}
                    <span className="text-slate-500" title="Developed sectors">{developedCount}/64 developed</span>
                    {tierOf(planet) > 0 && (
                        <span className="text-cyan-300" title={`${devEffects(planet).blurb} Rung ${tierOf(planet)} of ${TOP_TIER} on the development ladder.`}>
                            {devEffects(planet).name}
                        </span>
                    )}
                </div>

                <div className="flex items-center gap-1.5">
                    <button
                        onClick={() => setLegendOpen(o => !o)}
                        className="lg:hidden p-2 text-slate-400 hover:text-white rounded hover:bg-white/10"
                        title="Regions"
                    >
                        <PanelsTopLeft size={15} />
                    </button>
                    {isOwner && (
                        <button
                            onClick={() => setConstructionPlanet(planet.id)}
                            className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded border border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 text-sky-300 text-[9px] font-display tracking-[0.15em] transition-all"
                            title="Planetary construction — buildings, orbital structures, infrastructure, logistics"
                        >
                            <Hammer size={11} /> BUILD
                        </button>
                    )}
                    <button
                        onClick={() => setSurfacePlanet(null)}
                        className="p-2 text-slate-400 hover:text-red-300 rounded hover:bg-red-500/10"
                        title={systemViewId ? 'Back to the system (Esc)' : 'Return to galaxy (Esc)'}
                    >
                        <X size={16} />
                    </button>
                </div>
            </div>

            {/* ── Body: legend | board | inspector ───────────────────────── */}
            <div className="flex flex-1 overflow-hidden relative">
                {/* Region legend */}
                <div className={[
                    'flex-col w-56 border-r border-slate-800/60 bg-slate-950/60 backdrop-blur-sm overflow-y-auto flex-shrink-0 z-10',
                    legendOpen ? 'flex absolute inset-y-0 left-0' : 'hidden lg:flex',
                ].join(' ')}>
                    <div className="px-3 py-2 text-[8px] font-display tracking-[0.25em] text-slate-500 uppercase border-b border-slate-800/40">
                        Regions · {surface.regions.length}
                    </div>
                    {surface.regions.map(region => (
                        <button
                            key={region.id}
                            onMouseEnter={() => setHoverRegion(region.id)}
                            onMouseLeave={() => setHoverRegion(null)}
                            onClick={() => {
                                const first = region.sectorIndexes[0];
                                setSelectedSector(cur => cur !== null && region.sectorIndexes.includes(cur) ? cur : first);
                            }}
                            className={[
                                'text-left px-3 py-2 border-b border-slate-900/80 transition-colors',
                                hoverRegion === region.id ? 'bg-slate-800/50' : 'hover:bg-slate-900/60',
                            ].join(' ')}
                        >
                            <div className="flex items-center gap-1.5">
                                <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ backgroundColor: region.color }} />
                                <span className="text-[9px] font-display tracking-wider text-slate-200 truncate">{region.name}</span>
                            </div>
                            <div className="text-[7px] text-slate-500 mt-0.5 ml-3.5">
                                {region.sectorIndexes.length} sectors · {region.socialGroups.map(g => g.name).join(' · ')}
                            </div>
                        </button>
                    ))}
                </div>

                {/* Board — while a ground war is on, leave room for the command
                    bar so the southern hemisphere is never hidden behind it. */}
                <div
                    className="flex-1 flex items-center justify-center overflow-hidden p-2"
                    style={planet.siege ? { paddingBottom: 172 } : undefined}
                >
                    {/* The board in a frame of its own size, with the orbit
                        drawn around it in two layers that share its coordinates
                        and spill into the margins (OrbitLayer): the far half
                        behind the globe, the near half and the station in front.
                        With anything in orbit the board narrows so the station
                        fits beside the planet. */}
                    <div className="relative w-full h-full max-h-[92vmin]"
                        style={{ maxWidth: inOrbit ? 'min(92vmin, max(280px, calc((100vw - 300px) / 1.7)))' : '92vmin' }}>
                    {inOrbit && (
                        <svg viewBox={`0 0 ${BOARD_SIZE} ${BOARD_SIZE}`} className="absolute inset-0 w-full h-full pointer-events-none" style={{ overflow: 'visible' }}>
                            <OrbitLayer planet={planet} side="back" fleets={fleets} nowSeconds={nowSeconds} isOwner={isOwner} />
                        </svg>
                    )}
                    <svg
                        ref={boardRef}
                        viewBox={`0 0 ${BOARD_SIZE} ${BOARD_SIZE}`}
                        // touch-none: without it the browser takes a finger drag
                        // for itself and cancels the piece being dragged.
                        className="relative w-full h-full touch-none"
                        onMouseLeave={() => setHover(null)}
                        // Right-click is a game order, not a browser menu: it
                        // marches the selection to whatever district is under
                        // the cursor (shift queues it as a waypoint).
                        onContextMenu={(e) => {
                            e.preventDefault();
                            if (!selectedFormations.length) return;
                            const pt = toBoard(e.clientX, e.clientY);
                            if (!pt || !geo) return;
                            const idx = geo.polygons.findIndex(poly => poly.length >= 3 && pointInPolygon(pt, poly));
                            if (idx < 0) return;
                            orderSelection(idx, redeployMode ? { redeploy: true } : { queue: e.shiftKey });
                        }}
                        onPointerDown={(e) => {
                            // Left-drag across open ground boxes up formations.
                            // Dragging a piece is a move order, so pieces opt out.
                            if (e.button !== 0 || !planet.siege?.districts?.formations?.length) return;
                            const onPiece = (e.target as Element).closest?.('.cursor-grab, .cursor-grabbing');
                            if (onPiece) return;
                            const pt = toBoard(e.clientX, e.clientY);
                            if (pt) setMarquee({ from: pt, to: pt, add: e.shiftKey || e.ctrlKey || e.metaKey });
                        }}
                    >
                        <defs>
                            {/* Base tint of the world beneath the districts */}
                            <radialGradient id="ps-shade" cx="35%" cy="30%">
                                <stop offset="0%" stopColor={coreInner} stopOpacity={0.45} />
                                <stop offset="100%" stopColor={coreOuter} stopOpacity={0.75} />
                            </radialGradient>
                            {/* Limb darkening — sells the sphere without hiding terrain */}
                            <radialGradient id="ps-limb" cx="38%" cy="32%">
                                <stop offset="55%" stopColor="#000000" stopOpacity={0} />
                                <stop offset="88%" stopColor="#000000" stopOpacity={0.22} />
                                <stop offset="100%" stopColor="#000000" stopOpacity={0.55} />
                            </radialGradient>
                            {/* Everything animated (clouds) stays inside the silhouette */}
                            <clipPath id="ps-clip">
                                <circle cx={CX} cy={CY} r={PLANET_RADIUS} />
                            </clipPath>
                        </defs>

                        {/* Planet silhouette: ocean floor beneath the districts */}
                        <circle cx={CX} cy={CY} r={PLANET_RADIUS} fill="#082f49" />
                        <circle cx={CX} cy={CY} r={PLANET_RADIUS} fill="url(#ps-shade)" />

                        {/* Everything on the surface stays inside the silhouette */}
                        <g clipPath="url(#ps-clip)">
                        {/* Districts: terrain fill + scenery (interactive layer) */}
                        {surface.sectors.map(sec => {
                            const meta = TERRAIN_META[sec.terrain];
                            const region = regionById.get(sec.regionId);
                            const isSelected = selectedSector === sec.index;
                            const isHovered = hover?.index === sec.index;
                            const dimmed = hoverRegion !== null && sec.regionId !== hoverRegion;
                            return (
                                <g key={sec.index}>
                                    <path
                                        d={geo.paths[sec.index]}
                                        fill={terrainColor(cityBySector.has(sec.index) ? 'urban' : sec.terrain, worldClimate)}
                                        fillOpacity={dimmed ? 0.1 : isSelected ? 0.62 : isHovered ? 0.52 : 0.42}
                                        stroke={isSelected ? '#ffffff' : region?.color ?? '#0f172a'}
                                        strokeOpacity={isSelected ? 0.95 : dimmed ? 0.08 : 0.32}
                                        strokeWidth={isSelected ? 3 : 1}
                                        className="cursor-pointer transition-[fill-opacity,stroke-opacity] duration-150"
                                        onClick={() => setSelectedSector(cur => cur === sec.index ? null : sec.index)}
                                        onMouseEnter={(e) => setHover({ index: sec.index, x: e.clientX, y: e.clientY })}
                                    />
                                    <DistrictScenery
                                        terrain={cityBySector.has(sec.index) ? 'urban' : sec.terrain}
                                        climate={worldClimate}
                                        inhabited={(!!planet.ownerId && (planet.population ?? 0) > 0) || !!planet.natives}
                                        settlers={planet.natives && !planet.ownerId ? 'natives' : 'colony'}
                                        polygon={geo.polygons[sec.index]}
                                        seedKey={`${surface.planetId}:${sec.index}`}
                                        scale={Math.sqrt(geo.areas[sec.index])}
                                        dimmed={dimmed}
                                        ring={sec.ring}
                                        capital={sec.regionId === 'region-capital'}
                                        roadBearing={bearingBySector.get(sec.index) ?? null}
                                        city={cityBySector.get(sec.index)}
                                        water={waterBySector.get(sec.index)}
                                        routes={routesBySector.get(sec.index)}
                                        keepOut={occupancy.has(sec.index) ? {
                                            x: geo.centroids[sec.index][0],
                                            y: geo.centroids[sec.index][1],
                                            // Clear the whole installation footprint, not just its icon.
                                            r: glyphSizeForArea(geo.areas[sec.index]) * 2.6,
                                        } : null}
                                    />
                                </g>
                            );
                        })}

                        {/* Shores: shallows, surf, then a beach whose sand suits the world (sand, shingle, black sand, ochre) */}
                        <g pointerEvents="none">
                            {coastlines.map(seg => {
                                // Which way is the sea: away from the land district's centre.
                                const land = Number(seg.key.split('-')[0]);
                                const [lx, ly] = geo.centroids[land];
                                const mx = (seg.a[0] + seg.b[0]) / 2, my = (seg.a[1] + seg.b[1]) / 2;
                                const dx = seg.b[0] - seg.a[0], dy = seg.b[1] - seg.a[1];
                                const len = Math.hypot(dx, dy) || 1;
                                let nx = -dy / len, ny = dx / len;
                                if ((mx - lx) * nx + (my - ly) * ny < 0) { nx = -nx; ny = -ny; }
                                const off = (d: number) => ({ x1: seg.a[0] + nx * d, y1: seg.a[1] + ny * d, x2: seg.b[0] + nx * d, y2: seg.b[1] + ny * d });
                                const climate = worldClimate;
                                const sand = climate === 'cold' ? '#dbe4ea' : climate === 'scorched' ? '#3b3532' : climate === 'poisoned' ? '#b8b26a' : '#ecd9a0';
                                const palm = climate === 'temperate' && ['jungle', 'swamp', 'gaia', 'oceanic'].includes(surface.archetype)
                                    && ['plains', 'jungle', 'forest'].includes(surface.sectors[land].terrain) && Number(seg.key.split('-')[2]) % 3 === 0;
                                // Glass: the sea boiled away, a thin glowing seam where the shore was.
                                if (climate === 'glassed') return <line key={seg.key} {...off(0)} stroke="#22d3ee" strokeWidth={1.4} opacity={0.5} />;
                                return (
                                    <g key={seg.key}>
                                        <line {...off(8)} stroke="#5eead4" strokeWidth={14} strokeLinecap="round" opacity={0.32} />
                                        <line {...off(4.2)} stroke="#f8fafc" strokeWidth={1.4} strokeDasharray="3 4" strokeLinecap="round" opacity={0.7} />
                                        <line {...off(-1.8)} stroke={sand} strokeWidth={6.5} strokeLinecap="round" opacity={0.95} />
                                        {palm && (
                                            <g transform={`translate(${(mx - nx * 7).toFixed(1)} ${(my - ny * 7).toFixed(1)})`}>
                                                <path d="M 0 0 q 1.2 -4 0.4 -8" fill="none" stroke="#78350f" strokeWidth={1.1} />
                                                <path d="M 0.4 -8 q -3.4 -0.6 -5 1.8 M 0.4 -8 q 3.4 -0.8 5 1.6 M 0.4 -8 q -1 -3 -3.6 -3.4 M 0.4 -8 q 1.6 -2.8 4 -2.6" fill="none" stroke="#15803d" strokeWidth={1.3} strokeLinecap="round" />
                                            </g>
                                        )}
                                    </g>
                                );
                            })}
                        </g>

                        {/* Infrastructure: roads / rails / animated supply routes */}
                        <g pointerEvents="none">
                            {roads.map(edge => {
                                // A route ends AT an installation, never through
                                // it: trim each end back to the building's
                                // footprint so the depot is the terminus.
                                const pad = (idx: number) =>
                                    occupancy.has(idx) ? glyphSizeForArea(geo.areas[idx]) * 1.15 : 0;
                                const trim = (p: [number, number], toward: [number, number], by: number): [number, number] => {
                                    if (by <= 0) return p;
                                    const dx = toward[0] - p[0], dy = toward[1] - p[1];
                                    const len = Math.hypot(dx, dy) || 1;
                                    const k = Math.min(by, len * 0.42) / len;
                                    return [p[0] + dx * k, p[1] + dy * k];
                                };
                                const from = trim(edge.from as [number, number], edge.mid as [number, number], pad(edge.a));
                                const to = trim(edge.to as [number, number], edge.mid as [number, number], pad(edge.b));
                                const d = `M ${from[0].toFixed(1)} ${from[1].toFixed(1)} Q ${edge.mid[0].toFixed(1)} ${edge.mid[1].toFixed(1)} ${to[0].toFixed(1)} ${to[1].toFixed(1)}`;
                                return (
                                    <g key={edge.key}>
                                        {edge.kind !== 'power' && (
                                            <path d={d} fill="none" stroke="#0f172a" strokeWidth={edge.kind === 'road' ? 4 : 4.6} strokeLinecap="round" opacity={0.55} />
                                        )}
                                        {edge.kind === 'road' && (
                                            <>
                                                <path d={d} fill="none" stroke="#d6c9a5" strokeWidth={2.6} strokeLinecap="round" opacity={0.8} />
                                                <path d={d} fill="none" stroke="#f8fafc" strokeWidth={0.6} strokeDasharray="4 5" strokeLinecap="round" opacity={0.7} />
                                            </>
                                        )}
                                        {edge.kind === 'rail' && (
                                            <>
                                                {/* sleepers: short wide dashes under the rail line */}
                                                <path d={d} fill="none" stroke="#d6d3d1" strokeWidth={3.6} strokeDasharray="1.4 5.2" opacity={0.75} />
                                                <path d={d} fill="none" stroke="#64748b" strokeWidth={1.4} strokeLinecap="round" opacity={0.95} />
                                            </>
                                        )}
                                        {edge.kind === 'supply' && (
                                            // Violet convoy dashes, moving: the one colour no river,
                                            // road, rail or power line uses — rivers are solid water-blue.
                                            <>
                                                <path d={d} fill="none" stroke="#a78bfa" strokeWidth={2.4} strokeDasharray="7 6" strokeLinecap="round" opacity={0.95} className="ps-supply" />
                                                <path d={d} fill="none" stroke="#f5f3ff" strokeWidth={0.8} strokeDasharray="7 6" strokeLinecap="round" opacity={0.7} className="ps-supply" />
                                            </>
                                        )}
                                        {edge.kind === 'power' && (() => {
                                            // Thin line + pylon crossbars at thirds
                                            const px = (t: number) => edge.from[0] + (edge.to[0] - edge.from[0]) * t;
                                            const py = (t: number) => edge.from[1] + (edge.to[1] - edge.from[1]) * t;
                                            return (
                                                <g>
                                                    <line x1={edge.from[0]} y1={edge.from[1]} x2={edge.to[0]} y2={edge.to[1]}
                                                        stroke="#fde047" strokeWidth={0.9} opacity={0.45} />
                                                    {[0.33, 0.66].map(t => (
                                                        <g key={t}>
                                                            <line x1={px(t)} y1={py(t) + 4} x2={px(t)} y2={py(t) - 5} stroke="#fde047" strokeWidth={1} opacity={0.6} />
                                                            <line x1={px(t) - 3} y1={py(t) - 3.5} x2={px(t) + 3} y2={py(t) - 3.5} stroke="#fde047" strokeWidth={1} opacity={0.6} />
                                                        </g>
                                                    ))}
                                                </g>
                                            );
                                        })()}
                                    </g>
                                );
                            })}

                            {/* Overpasses where ground routes cross */}
                            {bridges.map(br => {
                                const deg = (br.angle * 180) / Math.PI;
                                return (
                                    <g key={br.key} transform={`translate(${br.x.toFixed(1)}, ${br.y.toFixed(1)}) rotate(${deg.toFixed(1)})`}>
                                        {/* abutments */}
                                        <rect x={-9} y={-4.4} width={2.4} height={8.8} fill="#0f172a" opacity={0.85} rx={0.6} />
                                        <rect x={6.6} y={-4.4} width={2.4} height={8.8} fill="#0f172a" opacity={0.85} rx={0.6} />
                                        {/* deck with guard rails */}
                                        <rect x={-8} y={-3.2} width={16} height={6.4} fill="#0f172a" opacity={0.9} rx={1} />
                                        <rect x={-8} y={-2} width={16} height={4} fill="#d6c9a5" rx={0.8} />
                                        <line x1={-8} y1={-2.6} x2={8} y2={-2.6} stroke="#f8fafc" strokeWidth={0.7} opacity={0.8} />
                                        <line x1={-8} y1={2.6} x2={8} y2={2.6} stroke="#f8fafc" strokeWidth={0.7} opacity={0.8} />
                                    </g>
                                );
                            })}
                        </g>

                        {/* Rivers and lakes: drained from the land itself (generator flowRivers), drawn in riverPaths.ts */}
                        {worldClimate !== 'glassed' && riverShapes && <RiverLayer shapes={riverShapes} />}

                        {/* Developments + markers */}
                        {surface.sectors.map(sec => {
                            const occ = occupancy.get(sec.index) ?? null;
                            const dimmed = hoverRegion !== null && sec.regionId !== hoverRegion;
                            const [cxp, cyp] = geo.centroids[sec.index];
                            if (!occ) {
                                const dep = sec.deposit ? DEPOSIT_META[sec.deposit] : null;
                                return (sec.chokepoint || dep) ? (
                                    <g key={`m-${sec.index}`} pointerEvents="none" opacity={dimmed ? 0.15 : 0.85}>
                                        {sec.chokepoint && <circle cx={cxp} cy={cyp} r={3.5} fill="#fbbf24" />}
                                        {dep && (
                                            <g transform={`translate(${cxp + (sec.chokepoint ? 9 : 0)} ${cyp})`}>
                                                <polygon points="0,-6 5,0 0,6 -5,0" fill={dep.color} stroke="#020617" strokeWidth={1} />
                                                <polygon points="0,-6 5,0 0,0" fill="#ffffff" opacity={0.35} />
                                            </g>
                                        )}
                                    </g>
                                ) : null;
                            }
                            const def = BUILDING_BY_ID.get(occ.buildingId);
                            return (
                                <BuildingMotif
                                    key={`m-${sec.index}`}
                                    category={def?.category ?? 'industrial'}
                                    buildingId={occ.buildingId}
                                    occupant={occ}
                                    cx={cxp}
                                    cy={cyp}
                                    scale={Math.sqrt(geo.areas[sec.index])}
                                    dimmed={dimmed}
                                />
                            );
                        })}

                        {/* A camp world: the wire, the towers, the pits (lib/camps) */}
                        {planet.camp && <CampOverlay surface={surface} geo={geo} revolt={!!planet.camp.revolt} />}

                        {/* The ground war: territory, front line, beachheads */}
                        {planet.siege?.districts && (
                            <WarLayer
                                surface={surface}
                                geo={geo}
                                war={planet.siege.districts}
                                attackerColor={factionColor(planet.siege.attackerEmpireId)}
                                defenderColor={factionColor(planet.siege.defenderEmpireId)}
                                playerIsAttacker={planet.siege.attackerEmpireId === playerFactionId}
                                shieldUp={!!planet.siege.orbit?.shieldUp}
                            />
                        )}

                        {/* The pieces: formations standing on the districts */}
                        {planet.siege?.districts?.formations?.length > 0 && (
                            <UnitPieces
                                surface={surface}
                                geo={geo}
                                war={planet.siege.districts}
                                formations={planet.siege.districts.formations}
                                playerSide={
                                    planet.siege.attackerEmpireId === playerFactionId ? 'attacker'
                                    : planet.siege.defenderEmpireId === playerFactionId ? 'defender'
                                    : null
                                }
                                attackerColor={factionColor(planet.siege.attackerEmpireId)}
                                defenderColor={factionColor(planet.siege.defenderEmpireId)}
                                selectedIds={selectedFormations}
                                onSelectionChange={setSelectedFormations}
                                redeployMode={redeployMode}
                                terrainCostOverride={terrainCostOverride}
                                onHoverPiece={(f, x, y) => setHoverPiece(f ? { f, x, y } : null)}
                                onOrderMove={(formation, sectorIndex, opts) => {
                                    const verb = opts?.redeploy ? 'redeploys to'
                                        : opts?.queue ? 'routed via' : 'advances to';
                                    dispatchOrder({
                                        actionId: 'MIL_MOVE_FORMATION',
                                        factionId: playerFactionId || 'PLAYER_FACTION',
                                        payload: {
                                            planetId: planet.id, formationId: formation.id, sectorIndex,
                                            queue: !!opts?.queue, redeploy: !!opts?.redeploy,
                                        },
                                        label: `${formation.unitType.replace(/_/g, ' ')} ${verb} district ${sectorIndex}`,
                                    });
                                    // A queued waypoint keeps the selection so a
                                    // whole path can be laid down in one go.
                                    if (!opts?.queue) {
                                        setRedeployMode(false);
                                        setSelectedFormations([]);
                                    }
                                }}
                            />
                        )}

                        {/* The duel on the board: where the enemy is visibly massing for
                            this round (blow or bluff, nobody can tell), and your own
                            orders still to be played. */}
                        {aimWar && aimSide && (() => {
                            const round = (planet.siege?.cycleCount ?? 0) + 1;
                            const enemyMassing = ((aimWar.massing ?? []) as Array<{ side: string; sector: number }>).filter(m => m.side !== aimSide);
                            const mine = ordersOf(aimWar, aimSide);
                            const going = commitOf(aimWar, aimSide);
                            const looks = findingsOf(aimWar, aimSide, round);
                            return (
                                <g pointerEvents="none">
                                    {/* Where your reserve goes in, and what your scouts brought back. */}
                                    {going && geo.centroids[going.sector] && (() => {
                                        const c = geo.centroids[going.sector];
                                        return (
                                            <g key="reserve-in">
                                                <path d={geo.paths[going.sector]} fill="none" stroke="#34d399" strokeWidth={2.6} strokeDasharray="12 5" />
                                                <circle cx={c[0] - 22} cy={c[1] - 22} r={9} fill="#020617" fillOpacity={0.9} stroke="#34d399" strokeWidth={1.6} />
                                                <text x={c[0] - 22} y={c[1] - 18.5} textAnchor="middle" fontSize={10} fontWeight="bold" fill="#6ee7b7" fontFamily="monospace">R</text>
                                            </g>
                                        );
                                    })()}
                                    {looks.map(f => {
                                        const c = geo.centroids[f.sector];
                                        if (!c) return null;
                                        const tag = `${f.men}${f.massing ? (f.massing === 'real' ? ' REAL' : ' SHOW') : ''}${f.braced ? ' B' : ''}${f.reserveInbound ? ' R' : ''}`;
                                        return (
                                            <g key={`look-${f.sector}`}>
                                                <rect x={c[0] - tag.length * 3.4 - 5} y={c[1] + 16} width={tag.length * 6.8 + 10} height={15} rx={3} fill="#020617" fillOpacity={0.9} stroke="#2dd4bf" strokeWidth={1.2} />
                                                <text x={c[0]} y={c[1] + 27} textAnchor="middle" fontSize={10} fontWeight="bold" fill="#5eead4" fontFamily="monospace">{tag}</text>
                                            </g>
                                        );
                                    })}
                                    {enemyMassing.map(m => {
                                        const c = geo.centroids[m.sector];
                                        if (!c) return null;
                                        return (
                                            <g key={`mass-${m.sector}`}>
                                                <path d={geo.paths[m.sector]} fill="none" stroke="#fb7185" strokeWidth={3} strokeDasharray="10 6" className="ps-mass" />
                                                <circle cx={c[0]} cy={c[1] - 26} r={9} fill="#020617" fillOpacity={0.9} stroke="#fb7185" strokeWidth={1.6} />
                                                <text x={c[0]} y={c[1] - 22} textAnchor="middle" fontSize={12} fontWeight="bold" fill="#fda4af" fontFamily="monospace">!</text>
                                            </g>
                                        );
                                    })}
                                    {mine.map(o => {
                                        const c = geo.centroids[o.sector];
                                        if (!c) return null;
                                        const color = o.kind === 'brace' ? '#7dd3fc' : '#fbbf24';
                                        return (
                                            <g key={o.id} opacity={o.active === round ? 1 : 0.7}>
                                                <path d={geo.paths[o.sector]} fill="none" stroke={color} strokeWidth={2.4}
                                                    strokeDasharray={o.kind === 'feint' ? '3 5' : o.active === round ? undefined : '12 5'} />
                                                <circle cx={c[0] + 22} cy={c[1] - 22} r={9} fill="#020617" fillOpacity={0.9} stroke={color} strokeWidth={1.6} />
                                                <text x={c[0] + 22} y={c[1] - 18.5} textAnchor="middle" fontSize={10} fontWeight="bold" fill={color} fontFamily="monospace">
                                                    {o.kind === 'main' ? 'M' : o.kind === 'feint' ? 'F' : 'B'}
                                                </text>
                                            </g>
                                        );
                                    })}
                                </g>
                            );
                        })()}

                        {/* Aiming support: every district it can hit is lit; a
                            click sends it there. Drawn over the pieces so the
                            whole district is the target. */}
                        {aim && aimTargets.map(idx => (
                            <path
                                key={`aim-${idx}`}
                                d={geo.paths[idx]}
                                fill={aim.type === 'air_drop' ? '#e879f9' : '#fbbf24'}
                                fillOpacity={0.24}
                                stroke={aim.type === 'air_drop' ? '#f5d0fe' : '#fde68a'}
                                strokeWidth={2}
                                strokeDasharray="5 4"
                                className="ps-aim cursor-crosshair"
                                onClick={(e) => { e.stopPropagation(); fireAim(idx); }}
                            >
                                <title>{`${aimLabel(aim)}: district ${idx}`}</title>
                            </path>
                        ))}

                        {/* Marquee: the selection box being dragged */}
                        {marquee && (() => {
                            const x = Math.min(marquee.from[0], marquee.to[0]);
                            const y = Math.min(marquee.from[1], marquee.to[1]);
                            const w = Math.abs(marquee.to[0] - marquee.from[0]);
                            const h = Math.abs(marquee.to[1] - marquee.from[1]);
                            if (w < 2 && h < 2) return null;
                            return (
                                <g pointerEvents="none">
                                    <rect x={x} y={y} width={w} height={h}
                                        fill="#38bdf8" fillOpacity={0.12}
                                        stroke="#7dd3fc" strokeWidth={1.6} strokeDasharray="7 4" className="ps-marquee" />
                                </g>
                            );
                        })()}

                        {/* Military presence: garrison + landed armies at the capital core */}
                        {(() => {
                            const troops = planet.garrison?.troopCount ?? 0;
                            const landed = armies.filter((a: any) => a.currentPlanetId === planet.id).length;
                            if (troops <= 0 && landed <= 0) return null;
                            const [gx, gy] = geo.centroids[0];
                            return (
                                <g pointerEvents="none">
                                    <circle cx={gx + 16} cy={gy - 16} r={11} fill="#020617" fillOpacity={0.8} stroke="#f87171" strokeWidth={1.2} />
                                    <text x={gx + 16} y={gy - 12.5} textAnchor="middle" fontSize={9} fill="#fca5a5" fontFamily="monospace" fontWeight="bold">
                                        {landed > 0 ? `⚔${landed}` : '🛡'}
                                    </text>
                                </g>
                            );
                        })()}

                        </g>

                        {/* Ground war: the world itself is under attack */}
                        {planet.siege && (
                            <circle
                                cx={CX} cy={CY} r={PLANET_RADIUS + 14}
                                fill="none" stroke="#ef4444" strokeWidth={2.5}
                                strokeDasharray="18 12" className="ps-siege" opacity={0.7}
                            />
                        )}

                        {/* Drifting cloud shadows — the planet breathes */}
                        <g clipPath="url(#ps-clip)" pointerEvents="none" className="ps-clouds">
                            <ellipse cx={CX - 160} cy={CY - 120} rx={150} ry={54} fill="#e2e8f0" opacity={0.07} className="ps-cloud-a" />
                            <ellipse cx={CX + 60} cy={CY + 170} rx={190} ry={62} fill="#e2e8f0" opacity={0.06} className="ps-cloud-b" />
                            <ellipse cx={CX + 210} cy={CY - 60} rx={120} ry={44} fill="#e2e8f0" opacity={0.05} className="ps-cloud-c" />
                        </g>

                        {/* Planetary rim: atmosphere ring + terminator shading */}
                        <circle cx={CX} cy={CY} r={PLANET_RADIUS} fill="none" stroke="#0ea5e9" strokeWidth={2.5} opacity={0.45} />
                        <circle cx={CX} cy={CY} r={PLANET_RADIUS + 7} fill="none" stroke="#38bdf8" strokeWidth={1} opacity={0.18} />
                        <circle cx={CX} cy={CY} r={PLANET_RADIUS} fill="url(#ps-limb)" pointerEvents="none" />

                        {/* Compass */}
                        {Array.from({ length: SURFACE_WEDGES }, (_, w) => {
                            const label = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][w];
                            const ang = (-90 + w * 45) * Math.PI / 180;
                            const r = PLANET_RADIUS + 24;
                            return (
                                <text
                                    key={w}
                                    x={CX + r * Math.cos(ang)}
                                    y={CY + r * Math.sin(ang) + 4}
                                    textAnchor="middle"
                                    fontSize={13}
                                    fill="#475569"
                                    fontFamily="var(--font-display)"
                                    pointerEvents="none"
                                >
                                    {label}
                                </text>
                            );
                        })}

                        <style>{`
                            /* Infrastructure flow */
                            .ps-supply { animation: ps-supply 1.2s linear infinite; }
                            @keyframes ps-supply { to { stroke-dashoffset: -13; } }

                            /* Siege ring crawls around the world */
                            .ps-siege { transform-box: fill-box; transform-origin: center; animation: ps-siege 40s linear infinite; }
                            @keyframes ps-siege { to { transform: rotate(360deg); } }

                            /* Cloud shadows drift slowly across the disc */
                            .ps-cloud-a { animation: ps-drift-a 90s linear infinite alternate; }
                            .ps-cloud-b { animation: ps-drift-b 120s linear infinite alternate; }
                            .ps-cloud-c { animation: ps-drift-c 75s linear infinite alternate; }
                            @keyframes ps-drift-a { from { transform: translate(-60px, 10px); } to { transform: translate(340px, -30px); } }
                            @keyframes ps-drift-b { from { transform: translate(40px, -20px); } to { transform: translate(-320px, 30px); } }
                            @keyframes ps-drift-c { from { transform: translate(-30px, 40px); } to { transform: translate(220px, -50px); } }

                            /* Building life: smoke, lights, glows, windmills, scaffolds */
                            .bm-smoke { animation: bm-smoke 3.4s ease-out infinite; }
                            @keyframes bm-smoke {
                                0%   { transform: translateY(0);     opacity: 0.7; }
                                100% { transform: translateY(-14px); opacity: 0; }
                            }
                            .bm-twinkle { animation: bm-twinkle 2.6s ease-in-out infinite; }
                            @keyframes bm-twinkle { 0%,100% { opacity: 1; } 50% { opacity: 0.25; } }
                            .bm-glow { animation: bm-glow 2.8s ease-in-out infinite; }
                            @keyframes bm-glow { 0%,100% { opacity: 0.95; } 50% { opacity: 0.45; } }
                            .bm-spin { animation: bm-spin 5s linear infinite; }
                            @keyframes bm-spin { to { transform: rotate(360deg); } }
                            .bm-scaffold { animation: bm-scaffold 1.6s linear infinite; }
                            @keyframes bm-scaffold { to { stroke-dashoffset: -9; } }
                            .bm-radar { animation: bm-radar 4s linear infinite; }
                            @keyframes bm-radar { to { transform: rotate(360deg); } }
                            .ps-marquee { animation: ps-marquee 0.9s linear infinite; }
                            .ps-aim { animation: ps-aim 1.1s ease-in-out infinite; }
                            .ps-aim:hover { fill-opacity: 0.5; }
                            .ps-mass { animation: ps-mass 1.3s linear infinite; }
                            @keyframes ps-mass { to { stroke-dashoffset: -16; } }
                            @keyframes ps-aim { 0%,100% { stroke-opacity: 1; } 50% { stroke-opacity: 0.35; } }
                            @keyframes ps-marquee { to { stroke-dashoffset: -11; } }

                            @media (prefers-reduced-motion: reduce) {
                                .ps-supply, .ps-siege, .ps-cloud-a, .ps-cloud-b, .ps-cloud-c,
                                .bm-smoke, .bm-twinkle, .bm-glow, .bm-spin, .bm-scaffold, .bm-radar, .ps-aim, .ps-mass { animation: none; }
                            }
                        `}</style>
                    </svg>
                    {inOrbit && (
                        <svg viewBox={`0 0 ${BOARD_SIZE} ${BOARD_SIZE}`} className="absolute inset-0 w-full h-full pointer-events-none" style={{ overflow: 'visible' }}>
                            <OrbitLayer planet={planet} side="front" fleets={fleets} nowSeconds={nowSeconds} isOwner={isOwner}
                                onOpenOrbit={isOwner ? () => useUIStore.getState().openPlanetScreen(planet.id, 'ORBITAL') : undefined} />
                        </svg>
                    )}
                    </div>
                </div>

                {/* Aiming banner: what a click on the board will do right now */}
                {planet.siege && aim && (
                    <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 flex items-center gap-3 px-3 py-1.5 rounded border border-amber-400/60 bg-slate-950/95 shadow-xl" role="status">
                        <span className="text-[10px] font-display tracking-[0.12em] text-amber-200 uppercase">
                            {aimLabel(aim)}
                        </span>
                        <span className="text-[10px] text-slate-300">
                            {aimTargets.length ? 'Click a lit district.' : 'Nothing it can reach right now.'}
                        </span>
                        <button onClick={() => setAim(null)} className="text-[9px] font-display tracking-[0.12em] text-slate-400 hover:text-slate-100">CANCEL (ESC)</button>
                    </div>
                )}

                {/* The last battle fought here, told back */}
                {!planet.siege && lastBattle && !storyOpen && (
                    <button onClick={() => setStoryOpen(true)}
                        className="absolute top-3 left-1/2 -translate-x-1/2 z-20 px-3 py-1.5 rounded border border-slate-600 bg-slate-950/95 text-[10px] font-display tracking-[0.14em] text-slate-200 hover:border-amber-400/70 hover:text-amber-200 shadow-xl"
                        title={lastBattle.verdict}>
                        THE LAST BATTLE HERE · {lastBattle.names[lastBattle.winner].toUpperCase()} WON
                    </button>
                )}
                {lastBattle && storyOpen && (
                    <BattleStoryPanel story={lastBattle} viewerFactionId={playerFactionId} onClose={() => setStoryOpen(false)} />
                )}

                {/* Ground-war command bar */}
                {planet.siege && (
                    <WarHud
                        planet={planet}
                        surface={surface}
                        selectedFormations={selectedFormations}
                        redeployMode={redeployMode}
                        aim={aim}
                        setAim={setAim}
                    />
                )}

                {/* Inspector */}
                {selected && (
                    <div className="w-72 border-l border-slate-800/60 bg-slate-950/80 backdrop-blur-md flex-shrink-0 z-10 absolute inset-y-0 right-0 xl:relative xl:inset-auto" style={{ animation: 'inspectorSlide 0.18s ease-out' }}>
                        <SectorInspector
                            planet={planet}
                            surface={surface}
                            sector={selected}
                            occupant={occupancy.get(selected.index) ?? null}
                            onClose={() => setSelectedSector(null)}
                        />
                    </div>
                )}
            </div>

            {/* Piece card: what this formation is and who is giving it orders */}
            {hoverPiece && planet.siege?.districts && (() => {
                const f = (planet.siege.districts.formations ?? []).find((x: Formation) => x.id === hoverPiece.f.id) ?? hoverPiece.f;
                const mySide = planet.siege.attackerEmpireId === playerFactionId ? 'attacker'
                    : planet.siege.defenderEmpireId === playerFactionId ? 'defender' : null;
                const mine = mySide === f.side;
                const org = Math.round(Math.max(0, Math.min(100, f.organization ?? 100)));
                const vet = veteranLevel(f);
                const dest = f.moveTo ?? (f.path?.length ? f.path[f.path.length - 1] : null);
                const doing = !mine ? null
                    : f.redeploying ? `Redeploying by rail to district ${dest ?? '?'}`
                    : dest != null ? `Marching to district ${dest}`
                    : 'Holding district ' + f.sectorIndex;
                const who = !mine ? null
                    : f.planId ? 'On a battle plan you drew'
                    : f.playerHeld ? 'Your order: yours until it arrives'
                    : 'Under your general';
                return (
                    <div
                        className="fixed z-50 pointer-events-none px-2.5 py-1.5 rounded border border-slate-600/80 bg-slate-950/95 shadow-xl min-w-[150px]"
                        style={{ left: Math.min(hoverPiece.x + 14, window.innerWidth - 210), top: Math.max(8, hoverPiece.y - 78) }}
                    >
                        <div className={`text-[9px] font-display tracking-wider uppercase ${mine ? 'text-sky-300' : mySide ? 'text-rose-300' : 'text-slate-200'}`}>
                            {String(f.unitType).replace(/_/g, ' ')}{mySide ? (mine ? '' : ' · enemy') : ` · ${f.side}`}
                        </div>
                        <div className="text-[10px] text-slate-200 font-mono">
                            {mySide && !mine ? 'about ' : ''}{Math.round(f.strength).toLocaleString()} men
                            <span className={org > 60 ? 'text-emerald-300' : org > 30 ? 'text-amber-300' : 'text-rose-300'}> · {org}% organised</span>
                        </div>
                        {vet > 0 && <div className="text-[8px] text-amber-300">{VET_LABEL[vet]}</div>}
                        {f.encircled && <div className="text-[8px] text-amber-300">Cut off from supply</div>}
                        {org <= 30 && <div className="text-[8px] text-rose-300">Close to breaking</div>}
                        {doing && <div className="text-[8px] text-slate-300 mt-0.5">{doing}</div>}
                        {who && <div className="text-[8px] text-slate-500">{who}</div>}
                    </div>
                );
            })()}

            {/* Hover tooltip */}
            {hover && hover.index !== selectedSector && (() => {
                const sec = surface.sectors[hover.index];
                const occ = occupancy.get(sec.index);
                const meta = TERRAIN_META[sec.terrain];
                const region = regionById.get(sec.regionId);
                const def = occ ? BUILDING_BY_ID.get(occ.buildingId) : null;
                return (
                    <div
                        className="fixed z-50 pointer-events-none px-2.5 py-1.5 rounded border border-slate-700/80 bg-slate-950/95 shadow-xl"
                        style={{ left: Math.min(hover.x + 14, window.innerWidth - 190), top: hover.y + 14 }}
                    >
                        <div className="text-[9px] font-display tracking-wider uppercase" style={{ color: meta.color }}>
                            {meta.label}{sec.chokepoint ? ' · chokepoint' : ''}{sec.river ? (sec.lake ? ' · lake' : ' · river') : ''}
                        </div>
                        {sec.deposit && <div className="text-[8px] mt-0.5" style={{ color: DEPOSIT_META[sec.deposit].color }}>{DEPOSIT_META[sec.deposit].label}</div>}
                        <div className="text-[8px] text-slate-400">{region?.name}</div>
                        {def && <div className="text-[8px] text-slate-200 mt-0.5">{def.name}{occ!.state !== 'active' ? ` (${occ!.state.replace('_', ' ')})` : ''}</div>}
                    </div>
                );
            })()}

            <style jsx global>{`
                @keyframes planetRise {
                    from { transform: scale(0.55); opacity: 0; }
                    to   { transform: scale(1);    opacity: 1; }
                }
                @keyframes inspectorSlide {
                    from { transform: translateX(20px); opacity: 0; }
                    to   { transform: translateX(0);    opacity: 1; }
                }
            `}</style>
        </div>
    );
}
