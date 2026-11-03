"use client";

import React, { useMemo, useState, useRef, useEffect, useLayoutEffect, useCallback } from 'react';
import { useUIStore } from '@/lib/store/ui-store';
import { usePageVisible, useVisibleInterval } from '@/hooks/usePageVisible';
import { categoryForTab } from '@/components/shell/dockConfig';
import { dispatchOrder } from '@/lib/multiplayer/order-client';
import { isFleetOperational } from '@/lib/movement/movement-service';
import { pirateGroundWarning } from '@/lib/piracy/pirate-ground';
import OverlayPicker from './OverlayPicker';
import FleetCommandBar from './FleetCommandBar';
import SystemContextPanel from './SystemContextPanel';
import CrisisBottomTray from './CrisisBottomTray';
import { ReviewPanel } from '../combat/ReviewPanel';
import { PlanetConstructionPanel } from '../construction/PlanetConstructionPanel';
import SystemNode from './SystemNode';
import StellarPhenomenon, { hasPhenomenon } from './StellarPhenomenon';
import { STAR_CLASSES, factionColor } from './starVisuals';
import { formatFleetEta } from '@/lib/movement/eta';
import {
    computeOverlayStyles,
    pingAnchorsFor,
    relayPingDistances,
    chartedPingHint,
    type OverlayInput,
    type OverlayResult,
} from '@/lib/galaxy/overlays';

const HEX_SIZE = 18;
const HEX_WIDTH = Math.sqrt(3) * HEX_SIZE;

/**
 * How far beyond the viewport the map still draws. Dragging moves the camera
 * without re-rendering (see panRef below), so this doubles as the slack that
 * keeps content on screen while the cull is out of date.
 */
const CULL_BUFFER = HEX_WIDTH * 6;
/**
 * Camera drift that forces a re-cull mid-drag. Must stay well under
 * CULL_BUFFER, or a long drag would reach the edge of what is drawn and
 * systems would pop in late.
 */
const PAN_COMMIT_THRESHOLD = HEX_WIDTH * 4;
const HEX_HEIGHT = 2 * HEX_SIZE;

// The viewBox spans the whole galaxy, so a zoom that suits a monitor leaves
// hexes a few pixels wide on a phone. There, the camera works in screen scale:
// map units per CSS pixel, so a hex is about 28px wide wherever it flies to.
// Tablets and a phone turned sideways are wider, but still have no right-click.
const PHONE_MAP_QUERY = '(max-width: 768px), (pointer: coarse)';
const PHONE_FOCUS_UNITS_PER_PX = 1.1;
const PHONE_CLOSEST_UNITS_PER_PX = 0.4;
const MIN_ZOOM = 0.4;
/** A finger wobbles: under this many pixels of travel it is still a tap. */
const TAP_SLOP_PX = 10;
/** A tap between stars lands on the nearest one within this many pixels. */
const TAP_SNAP_PX = 28;
const isPhoneWidth = () => window.matchMedia(PHONE_MAP_QUERY).matches;

/** Convert axial hex coords to pixel center (pointy-top) */
function hexToPixel(q: number, r: number): { x: number; y: number } {
    return {
        x: HEX_SIZE * (Math.sqrt(3) * q + (Math.sqrt(3) / 2) * r),
        y: HEX_SIZE * ((3 / 2) * r),
    };
}

function getHexCorners(size: number): string {
    const pts: string[] = [];
    for (let i = 0; i < 6; i++) {
        const angle = (Math.PI / 180) * (60 * i - 30);
        pts.push(`${size * Math.cos(angle)},${size * Math.sin(angle)}`);
    }
    return pts.join(' ');
}

const HEX_POINTS = getHexCorners(HEX_SIZE - 1);

/** Stable identity so the selector above never churns the render loop. */
const EMPTY_COHESION: Record<string, number> = {};
const EMPTY_HINTS: ReadonlyMap<string, string> = new Map();

/**
 * Staleness in the Stability overlay is measured on the sim clock, but the
 * clock moves every snapshot; quantising it to 5 minutes keeps the overlay
 * memo from recomputing on every poll for a change nobody can see.
 */
const OVERLAY_CLOCK_QUANTUM_SECONDS = 300;

/**
 * A fleet's ETA countdown, and the only thing on the map that needs to know
 * the time of day. It owns its clock, so a tick re-renders one <text> instead
 * of the whole galaxy: the shell used to hold a 1 Hz `nowMs` for this alone,
 * which re-ran 1089 lanes, up to 567 system nodes and the five HUD panels
 * GalaxyShell renders, once a second, forever. Mounted only for fleets
 * actually in transit, so an idle empire runs no timer at all.
 */
function FleetEtaLabel({ etaSeconds, receivedAt, paused, selected }: {
    etaSeconds: number | null | undefined;
    receivedAt: number | null;
    paused: boolean;
    selected: boolean;
}) {
    const [nowMs, setNowMs] = useState(() => Date.now());
    useVisibleInterval(() => { if (!paused) setNowMs(Date.now()); }, 1000);
    const eta = formatFleetEta(etaSeconds, receivedAt === null ? 0 : nowMs - receivedAt);
    if (!eta) return null;
    return (
        <text
            y={-9}
            textAnchor="middle"
            fontSize={4.5}
            fontFamily="monospace"
            fill={selected ? '#c7d2fe' : '#94a3b8'}
            style={{ paintOrder: 'stroke', stroke: '#020617', strokeWidth: 0.7 }}
            pointerEvents="none"
        >
            {eta}
        </text>
    );
}

export default function GalaxyShell() {
    const systems = useUIStore(s => s.systems);
    const regions = useUIStore(s => s.regions);
    const activeOverlay = useUIStore(s => s.activeOverlay);
    // Phase 6.1: systemId → lowest cohesion among our worlds there, for the
    // Stability overlay. Empty until the worker has ticked cohesion once.
    const systemCohesion = useUIStore(s => s.politicsState.government?.systemCohesion) ?? EMPTY_COHESION;
    const planets = useUIStore(s => s.planets);
    const shipyardSystemIds = useUIStore(s => s.shipyardSystemIds);
    const explorationOrders = useUIStore(s => s.explorationOrders);
    const piracyInfluence = useUIStore(s => s.piracyState.view?.influence);
    const corporateSites = useUIStore(s => s.corporateState.sites);
    const nowSecondsTick = useUIStore(s => Math.floor(s.nowSeconds / OVERLAY_CLOCK_QUANTUM_SECONDS) * OVERLAY_CLOCK_QUANTUM_SECONDS);
    const selectedSystemId = useUIStore(s => s.selectedSystemId);
    const setSelectedSystem = useUIStore(s => s.setSelectedSystem);
    const fleets = useUIStore(s => s.fleets);
    const playerFactionId = useUIStore(s => s.playerFactionId);
    const selectedFleetId = useUIStore(s => s.selectedFleetId);
    const setSelectedFleetId = useUIStore(s => s.setSelectedFleetId);
    const inspectedFleetId = useUIStore(s => s.inspectedFleetId);
    const setInspectedFleetId = useUIStore(s => s.setInspectedFleetId);
    const selectedPlanetId = useUIStore(s => s.selectedPlanetId);
    const setSelectedPlanet = useUIStore(s => s.setSelectedPlanet);
    const constructionPlanetId = useUIStore(s => s.constructionPlanetId);
    // The system view (dock SYSTEM button) opens a system without selecting it,
    // so BUILD from its dossier had no system to hand the panel and did nothing.
    const systemViewId = useUIStore(s => s.systemViewId);
    // The world's own system, not the map's selection: the Planet Screen opens from anywhere.
    const constructionSystemId = useUIStore(s => (s.planets as any[]).find(p => p.id === s.constructionPlanetId)?.systemId ?? null);
    const setConstructionPlanet = useUIStore(s => s.setConstructionPlanet);
    const playerState = useUIStore(s => s.playerState);
    const factionVisibility = useUIStore(s => s.factionVisibility);
    const factions = useUIStore(s => s.factions);
    const contestedSystemIds = useUIStore(s => s.contestedSystemIds);
    const forwardBases = useUIStore(s => s.forwardBases);
    const diplomacyState = useUIStore(s => s.diplomacyState);

    // The galaxy is never unmounted — GameShell keeps it rendered underneath
    // every full-screen layer — so the map went on animating behind an opaque
    // panel, and because that panel is backdrop-blurred, every frame the
    // invisible map moved forced a full-viewport re-blur. `frozen` is the one
    // switch for both that and a hidden tab: it pauses ~700-1200 infinite CSS
    // animations and stops the per-fleet ETA clocks.
    const activeTab = useUIStore(s => s.activeTab);
    const floatedTabs = useUIStore(s => s.floatedTabs);
    const surfacePlanetId = useUIStore(s => s.surfacePlanetId);
    const tacticalBattle = useUIStore(s => s.tacticalBattle);
    const pageVisible = usePageVisible();
    // categoryForTab is null exactly for the tabs GameShell has no panel for,
    // so this is the same set as its PANEL_MAP; a floated tab is a window, not
    // a cover. The system view, the planet surface and a tactical battle each
    // paint over the map as well.
    const covered =
        (!!categoryForTab(activeTab) && !(activeTab in floatedTabs))
        || !!systemViewId || !!surfacePlanetId || !!tacticalBattle;
    const frozen = covered || !pageVisible;

    // Friend/foe relationship of every other faction toward the player, derived from
    // rivalries (war = hostile) and mutual-defense treaties (ally).
    const relationshipByFaction = useMemo(() => {
        const rel: Record<string, 'ally' | 'neutral' | 'hostile'> = {};
        const me = playerState?.factionId;
        if (!me) return rel;
        const dip: any = diplomacyState || {};
        for (const r of (dip.rivalries || [])) {
            const other = r.empireAId === me ? r.empireBId : r.empireBId === me ? r.empireAId : null;
            if (!other) continue;
            if ((r.escalationLevel ?? 0) >= 5 && !r.detenteActive) rel[other] = 'hostile';
        }
        for (const t of (dip.treaties || [])) {
            if (t.status !== 'active' || t.type !== 'mutual_defense') continue;
            const sig: string[] = t.signatories || [];
            if (!sig.includes(me)) continue;
            for (const s of sig) if (s !== me && rel[s] !== 'hostile') rel[s] = 'ally';
        }
        return rel;
    }, [playerState, diplomacyState]);

    const systemMap = useMemo(() => {
        const map = new Map<string, any>();
        systems.forEach((s: any) => map.set(s.id, s));
        return map;
    }, [systems]);

    // The active overlay's verdict for every system, computed ONCE per data
    // change — never on pan/zoom — and shared by the map and the picker so a
    // colour on a hex always matches a chip and a count in the legend bar.
    const overlayResult = useMemo<OverlayResult | null>(() => {
        if (!activeOverlay) return null;
        const input: OverlayInput = {
            systems: systems as any,
            visibility: factionVisibility,
            fleets: fleets as any,
            planets,
            factions: factions as any,
            diplomacy: diplomacyState as any,
            shipyardSystemIds,
            explorationOrders,
            systemCohesion,
            contestedSystemIds,
            playerFactionId,
            piracyInfluence,
            corporateSites,
            nowSeconds: nowSecondsTick,
        };
        return computeOverlayStyles(activeOverlay, input);
    }, [activeOverlay, systems, factionVisibility, fleets, planets, factions, diplomacyState, shipyardSystemIds,
        explorationOrders, systemCohesion, contestedSystemIds, playerFactionId, piracyInfluence, corporateSites, nowSecondsTick]);

    // Hover line for uncharted hexes under Charted: the same price the SYSTEM
    // tab's PING button prints and the worker charges, from public geometry.
    const overlayHints = useMemo<ReadonlyMap<string, string>>(() => {
        // Commerce: name the companies behind each painted hex. Only hexes the
        // overlay actually painted get a line, so the fog gate holds here too.
        if (activeOverlay === 'commerce') {
            const out = new Map<string, string>();
            for (const site of corporateSites ?? []) {
                if (overlayResult?.styles.has(site.systemId)) out.set(site.systemId, site.label);
            }
            return out;
        }
        if (activeOverlay !== 'charted') return EMPTY_HINTS;
        const capital = playerFactionId ? (factions as any)[playerFactionId]?.capitalSystemId : undefined;
        const anchors = pingAnchorsFor(shipyardSystemIds, capital);
        const quotes = relayPingDistances(systems as any, anchors);
        const out = new Map<string, string>();
        for (const sys of systems as any[]) {
            if (playerFactionId && sys.ownerId === playerFactionId) continue;
            if ((factionVisibility?.[sys.id]?.revealStage ?? 'unknown') !== 'unknown') continue;
            const q = quotes.get(sys.id);
            if (!q) continue;
            out.set(sys.id, chartedPingHint(q, q.anchorSystemId ? systemMap.get(q.anchorSystemId)?.name : null));
        }
        return out;
    }, [activeOverlay, systems, systemMap, factionVisibility, factions, shipyardSystemIds, playerFactionId, corporateSites, overlayResult]);

    // Which systems are faction capitals (for cinematic treatment).
    const capitalSet = useMemo(() => {
        const set = new Set<string>();
        Object.values(factions || {}).forEach((f: any) => {
            if (f?.capitalSystemId) set.add(f.capitalSystemId);
        });
        return set;
    }, [factions]);

    // Hyperlanes: the real movement graph (`hyperlaneNeighbors`), not a decorative
    // constellation — a line here is a route a fleet can actually fly. Each
    // undirected pair is emitted once, then culled by viewport at render time.
    const lanes = useMemo(() => {
        const arr = systems as any[];
        if (!arr.length) return [] as any[];
        const out: { ax: number; ay: number; bx: number; by: number; key: string; strong: boolean }[] = [];
        const seen = new Set<string>();
        for (const a of arr) {
            const neighbors: string[] = a.hyperlaneNeighbors ?? [];
            if (!neighbors.length) continue;
            const pa = hexToPixel(a.q, a.r);
            for (const nid of neighbors) {
                const b = systemMap.get(nid);
                if (!b) continue;
                const key = a.id < nid ? `${a.id}~${nid}` : `${nid}~${a.id}`;
                if (seen.has(key)) continue;
                seen.add(key);
                const pb = hexToPixel(b.q, b.r);
                // Same-owner only: trade value is intel the player may not
                // have for either end, so it must not brighten a lane.
                const strong = !!a.ownerId && a.ownerId === b.ownerId;
                out.push({ ax: pa.x, ay: pa.y, bx: pb.x, by: pb.y, key, strong });
            }
        }
        return out;
    }, [systems, systemMap]);

    const [isMobile, setIsMobile] = useState(false);
    useEffect(() => {
        setIsMobile(isPhoneWidth());
    }, []);

    const { minQ, maxQ, minR, maxR } = useMemo(() => {
        if (!systems.length) return { minQ: -30, maxQ: 30, minR: -25, maxR: 25 };
        return {
            minQ: Math.min(...systems.map((s: any) => s.q)),
            maxQ: Math.max(...systems.map((s: any) => s.q)),
            minR: Math.min(...systems.map((s: any) => s.r)),
            maxR: Math.max(...systems.map((s: any) => s.r)),
        };
    }, [systems]);

    const pad = 4;
    const svgMinX = hexToPixel(minQ - pad, minR - pad).x;
    const svgMinY = hexToPixel(minQ - pad, minR - pad).y;
    const svgMaxX = hexToPixel(maxQ + pad, maxR + pad).x;
    const svgMaxY = hexToPixel(maxQ + pad, maxR + pad).y;

    // `pan` is the camera the map was last RENDERED at; `panRef` is where the
    // camera actually is. A drag moves the ref every mousemove and repaints by
    // setting the viewBox directly, so React is not involved per frame. State
    // catches up once the drift reaches PAN_COMMIT_THRESHOLD (so the cull stays
    // honest) and again on mouseup.
    const [pan, setPan] = useState({ x: 0, y: 0 });
    const [zoom, setZoom] = useState(1);
    const [dragging, setDragging] = useState(false);
    const hasMoved = useRef(false);
    const lastMouse = useRef({ x: 0, y: 0 });
    const panRef = useRef({ x: 0, y: 0 });
    /** Where the zoom actually is mid-pinch; `zoom` state catches up, as `pan` does. */
    const liveZoomRef = useRef(1);
    const touchRef = useRef<{ startX: number; startY: number; x: number; y: number; dist: number } | null>(null);
    /** Phone: the system a tap picked for the selected fleet, waiting on Send. */
    const [pendingMoveId, setPendingMoveId] = useState<string | null>(null);
    /**
     * The camera the last setPan was issued for. A ref, because `pan` state is
     * stale inside the drag handler until React commits — measuring drift
     * against it made every move past the threshold commit again.
     */
    const committedPanRef = useRef({ x: 0, y: 0 });
    const svgRef = useRef<SVGSVGElement | null>(null);
    const parallaxRef = useRef<HTMLDivElement | null>(null);

    const focusTarget = useUIStore(s => s.focusTarget);
    const setFocusTarget = useUIStore(s => s.setFocusTarget);

    /** The zoom at which one CSS pixel covers this many map units (the width decides in portrait). */
    const zoomForScale = useCallback((unitsPerPx: number) => {
        const width = svgRef.current?.getBoundingClientRect().width || window.innerWidth;
        return (svgMaxX - svgMinX) / (width * unitsPerPx);
    }, [svgMinX, svgMaxX]);

    useEffect(() => {
        if (focusTarget) {
            const px = hexToPixel(focusTarget.x, focusTarget.y);
            const next = {
                x: px.x - (svgMinX + (svgMaxX - svgMinX) / 2),
                y: px.y - (svgMinY + (svgMaxY - svgMinY) / 2),
            };
            panRef.current = next;
            committedPanRef.current = next;
            setPan(next);
            if (focusTarget.zoom) setZoom(isPhoneWidth() ? zoomForScale(PHONE_FOCUS_UNITS_PER_PX) : focusTarget.zoom);
            setFocusTarget(null);
        }
    }, [focusTarget, setFocusTarget, svgMinX, svgMaxX, svgMinY, svgMaxY, zoomForScale]);

    const viewBoxFor = useCallback((camera: { x: number; y: number }, z: number) => {
        const w = (svgMaxX - svgMinX) / z;
        let h = (svgMaxY - svgMinY) / z;
        // Portrait: the galaxy is wide, so "meet" would draw far more above and
        // below the viewBox than the viewBox holds, and the cull would blank it.
        const rect = svgRef.current?.getBoundingClientRect();
        if (rect && rect.width > 0 && isPhoneWidth()) h = w * (rect.height / rect.width);
        const cx = svgMinX + (svgMaxX - svgMinX) / 2 + camera.x;
        const cy = svgMinY + (svgMaxY - svgMinY) / 2 + camera.y;
        return { x: cx - w / 2, y: cy - h / 2, w, h };
    }, [svgMinX, svgMaxX, svgMinY, svgMaxY]);

    const viewBoxObj = useMemo(() => viewBoxFor(pan, zoom), [viewBoxFor, pan, zoom]);

    /**
     * SVG units per screen pixel, as the map is actually drawn right now.
     * The drag used to assume a flat `2 / zoom`, which is not a conversion at
     * all: the viewBox is ~5300 units wide in an element ~820px wide, so the
     * map crawled at about a third of the cursor.
     * preserveAspectRatio is "meet", so the scale is uniform and set by
     * whichever axis has to fit.
     */
    const unitsPerPixel = useCallback(() => {
        const el = svgRef.current;
        const vb = viewBoxFor(panRef.current, liveZoomRef.current);
        const rect = el?.getBoundingClientRect();
        if (!rect || rect.width <= 0 || rect.height <= 0) return 2 / liveZoomRef.current;
        return Math.max(vb.w / rect.width, vb.h / rect.height);
    }, [viewBoxFor]);

    /** Point the camera without re-rendering: the viewBox and the parallax layer. */
    const paintCamera = useCallback(() => {
        const vb = viewBoxFor(panRef.current, liveZoomRef.current);
        svgRef.current?.setAttribute("viewBox", vb.x + " " + vb.y + " " + vb.w + " " + vb.h);
        if (parallaxRef.current) {
            parallaxRef.current.style.transform =
                "translate3d(" + (-panRef.current.x * 0.03) + "px, " + (-panRef.current.y * 0.03) + "px, 0)";
        }
    }, [viewBoxFor]);

    useLayoutEffect(() => { if (!touchRef.current) liveZoomRef.current = zoom; }, [zoom]);

    // A render mid-drag (a sync landing, say) writes the RENDERED camera back
    // into the DOM. Put the live one back, or the map jumps under the cursor.
    useLayoutEffect(() => { if (dragging) paintCamera(); });

    const dynamicVb = `${viewBoxObj.x} ${viewBoxObj.y} ${viewBoxObj.w} ${viewBoxObj.h}`;

    // ─── FRUSTUM CULLING ──────────────────────────────────────────────────────
    const visibleSystems = useMemo(() => {
        const { x: vx, y: vy, w: vw, h: vh } = viewBoxObj;
        const buffer = CULL_BUFFER;
        return systems.filter((sys: any) => {
            const px = hexToPixel(sys.q, sys.r);
            return (
                px.x >= vx - buffer &&
                px.x <= vx + vw + buffer &&
                px.y >= vy - buffer &&
                px.y <= vy + vh + buffer
            );
        });
    }, [systems, viewBoxObj]);

    const handleSelectSystem = useCallback((id: string) => {
        if (!hasMoved.current) {
            const state = useUIStore.getState();
            // No right-click on a phone: with your fleet selected, a tap picks
            // where it goes, and the bar at the top of the map confirms it.
            const fleet = state.fleets.find((f: any) => f.id === state.selectedFleetId);
            if (isPhoneWidth() && fleet && fleet.factionId === state.playerFactionId && fleet.currentSystemId !== id) {
                setPendingMoveId(id);
                return;
            }
            setSelectedSystem(state.selectedSystemId === id ? null : id);
        }
    }, [setSelectedSystem]);

    // ── Movement-order feedback ───────────────────────────────────────────────
    // When a fresh snapshot lands, restart the countdown baseline. The clock
    // itself lives in FleetEtaLabel, one per fleet in transit — holding it here
    // re-rendered the entire map every second.
    // Null until the first snapshot effect runs: the clock is read in the
    // effect, not during render, so re-renders stay pure.
    const [fleetsReceivedAt, setFleetsReceivedAt] = useState<number | null>(null);
    useEffect(() => { setFleetsReceivedAt(Date.now()); }, [fleets]);

    // EaW-style order confirmation ping at the target system.
    const [orderPings, setOrderPings] = useState<Array<{ key: number; x: number; y: number }>>([]);
    const pingKey = useRef(0);
    const spawnOrderPing = useCallback((systemId: string) => {
        const sys = useUIStore.getState().systems.find((s: any) => s.id === systemId);
        if (!sys) return;
        const px = hexToPixel(sys.q, sys.r);
        const key = ++pingKey.current;
        setOrderPings(p => [...p, { key, x: px.x, y: px.y }]);
        setTimeout(() => setOrderPings(p => p.filter(q => q.key !== key)), 1500);
    }, []);

    // Right-click a system: if one of YOUR fleets is selected, order it there
    // directly (RTS-style). Otherwise behaves like a normal select.
    const handleOrderToSystem = useCallback((systemId: string) => {
        const state = useUIStore.getState();
        const fleet = state.fleets.find((f: any) => f.id === state.selectedFleetId);
        if (fleet && fleet.factionId === state.playerFactionId) {
            // Duplicate-order guard: already going there / already there → don't
            // spam orders (repeat clicks used to reset the route display).
            if (fleet.destinationSystemId === systemId) return;
            if (!fleet.destinationSystemId && fleet.currentSystemId === systemId) return;
            // Empty fleets can't move; skip the order so no ghost transit arrow
            // lingers while the worker rejects it.
            if (!isFleetOperational(fleet)) return;
            const target = state.systems.find((s: any) => s.id === systemId);
            const sysName = target?.name ?? systemId;
            // Unarmed ships are seized on pirate ground (lib/piracy/pirate-ground.ts): ask first.
            const warning = pirateGroundWarning(fleet as any, target as any);
            if (warning && !window.confirm(warning)) return;
            dispatchOrder({
                actionId: 'MIL_MOVE_FLEET',
                factionId: state.playerFactionId || 'PLAYER_FACTION',
                payload: { fleetId: fleet.id, destinationId: systemId },
                label: `Fleet en route to ${sysName}`,
            });
            spawnOrderPing(systemId);
        } else {
            const currentSelected = useUIStore.getState().selectedSystemId;
            setSelectedSystem(currentSelected === systemId ? null : systemId);
        }
    }, [setSelectedSystem, spawnOrderPing]);

    const handleWheel = (e: React.WheelEvent) => {
        setZoom((z) => Math.min(8, Math.max(0.4, z * (e.deltaY < 0 ? 1.1 : 0.9))));
    };
    const handleMouseDown = (e: React.MouseEvent) => {
        setDragging(true);
        hasMoved.current = false;
        lastMouse.current = { x: e.clientX, y: e.clientY };
    };
    const handleMouseMove = (e: React.MouseEvent) => {
        if (!dragging) return;
        const scale = unitsPerPixel();
        const dx = (e.clientX - lastMouse.current.x) * scale;
        const dy = (e.clientY - lastMouse.current.y) * scale;
        if (Math.abs(dx) > 1 || Math.abs(dy) > 1) hasMoved.current = true;
        panRef.current = { x: panRef.current.x - dx, y: panRef.current.y - dy };
        lastMouse.current = { x: e.clientX, y: e.clientY };
        paintCamera();
        // Re-cull once the camera has drifted far enough that the edge of what
        // is drawn is coming into view.
        if (Math.abs(panRef.current.x - committedPanRef.current.x) > PAN_COMMIT_THRESHOLD
            || Math.abs(panRef.current.y - committedPanRef.current.y) > PAN_COMMIT_THRESHOLD) {
            committedPanRef.current = { ...panRef.current };
            setPan({ ...panRef.current });
        }
    };

    /** End of a drag: render at wherever the camera actually ended up. */
    const endDrag = () => {
        setDragging(false);
        if (panRef.current.x !== committedPanRef.current.x || panRef.current.y !== committedPanRef.current.y) {
            committedPanRef.current = { ...panRef.current };
            setPan({ ...panRef.current });
        }
    };

    const readTouches = (touches: React.TouchList) => {
        const a = touches[0];
        const b = touches[1];
        if (!b) return { x: a.clientX, y: a.clientY, dist: 0 };
        return {
            x: (a.clientX + b.clientX) / 2,
            y: (a.clientY + b.clientY) / 2,
            dist: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
        };
    };

    const handleTouchStart = (e: React.TouchEvent) => {
        const t = readTouches(e.touches);
        hasMoved.current = e.touches.length > 1;
        touchRef.current = { startX: t.x, startY: t.y, ...t };
        setDragging(true);
    };

    const handleTouchMove = (e: React.TouchEvent) => {
        const g = touchRef.current;
        if (!g) return;
        const t = readTouches(e.touches);
        if (!hasMoved.current && Math.hypot(t.x - g.startX, t.y - g.startY) < TAP_SLOP_PX) return;
        hasMoved.current = true;

        const rect = svgRef.current?.getBoundingClientRect();
        if (!rect) return;
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        const before = unitsPerPixel();
        if (t.dist > 0 && g.dist > 0) {
            liveZoomRef.current = Math.min(zoomForScale(PHONE_CLOSEST_UNITS_PER_PX), Math.max(MIN_ZOOM, liveZoomRef.current * (t.dist / g.dist)));
        }
        const after = unitsPerPixel();
        // Keep the point under the fingers under the fingers, through both the
        // pan and the zoom. With one finger before === after and this is a drag.
        panRef.current = {
            x: panRef.current.x + (g.x - cx) * before - (t.x - cx) * after,
            y: panRef.current.y + (g.y - cy) * before - (t.y - cy) * after,
        };
        touchRef.current = { ...g, ...t };
        paintCamera();

        if (Math.abs(panRef.current.x - committedPanRef.current.x) > PAN_COMMIT_THRESHOLD
            || Math.abs(panRef.current.y - committedPanRef.current.y) > PAN_COMMIT_THRESHOLD) {
            committedPanRef.current = { ...panRef.current };
            setPan({ ...panRef.current });
        }
        // Zooming out reveals systems the cull left out.
        if (Math.abs(Math.log(liveZoomRef.current / zoom)) > 0.25) setZoom(liveZoomRef.current);
    };

    const handleTouchEnd = (e: React.TouchEvent) => {
        if (e.touches.length > 0) {
            // One finger of a pinch lifted: carry on from the one still down.
            const t = readTouches(e.touches);
            touchRef.current = { startX: t.x, startY: t.y, ...t };
            return;
        }
        touchRef.current = null;
        endDrag();
        setZoom(liveZoomRef.current);
    };

    /** A tap that hit no hex: take the nearest star, because fingers are not cursors. */
    const handleMapClick = (e: React.MouseEvent) => {
        if (!isMobile) return;
        const rect = svgRef.current?.getBoundingClientRect();
        if (!rect) return;
        const scale = unitsPerPixel();
        const vb = viewBoxFor(panRef.current, liveZoomRef.current);
        const wx = vb.x + vb.w / 2 + (e.clientX - rect.left - rect.width / 2) * scale;
        const wy = vb.y + vb.h / 2 + (e.clientY - rect.top - rect.height / 2) * scale;
        let nearest: string | null = null;
        let best = TAP_SNAP_PX * scale;
        for (const sys of systems as any[]) {
            const p = hexToPixel(sys.q, sys.r);
            const d = Math.hypot(p.x - wx, p.y - wy);
            if (d < best) { best = d; nearest = sys.id; }
        }
        if (nearest) handleSelectSystem(nearest);
    };

    const playerFaction = factions[playerState.factionId || ''];
    const reserves = playerFaction?.reserves || {};

    // With one of your fleets selected, the map is a targeting surface —
    // crosshair cursor signals "right-click to issue a move order" (EaW-style).
    const selectedFleetObj = fleets.find((f: any) => f.id === selectedFleetId);
    const targetingMode = !!selectedFleetObj && selectedFleetObj.factionId === playerFactionId;
    const pendingMoveSystem = pendingMoveId ? systemMap.get(pendingMoveId) : null;

    return (
        <div
            className={`relative w-full h-full overflow-hidden bg-slate-950 select-none nebula-bg${frozen ? ' gx-frozen' : ''}`}
            style={{ cursor: dragging ? 'grabbing' : targetingMode ? 'crosshair' : 'grab' }}
            onMouseDown={handleMouseDown}
            onMouseMove={handleMouseMove}
            onMouseUp={endDrag}
            onMouseLeave={endDrag}
            onWheel={handleWheel}
        >
            <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,_#0f172a_0%,_#020617_80%)]" />

            {/* Deep-space background: faint nebulae, star clouds and a distant starfield.
                Translated slightly against the camera pan for a parallax depth effect. */}
            <div
                ref={parallaxRef}
                className="absolute inset-0 pointer-events-none gx-parallax"
                style={{ transform: `translate3d(${-pan.x * 0.03}px, ${-pan.y * 0.03}px, 0)` }}
            >
                <div className="absolute inset-0 gx-nebula gx-nebula-1" />
                <div className="absolute inset-0 gx-nebula gx-nebula-2" />
                <div className="absolute inset-0 gx-starfield" />
            </div>

            <svg
                id="galaxy-map-canvas"
                ref={svgRef}
                viewBox={dynamicVb}
                className="absolute inset-0 w-full h-full touch-none"
                preserveAspectRatio="xMidYMid meet"
                onTouchStart={handleTouchStart}
                onTouchMove={handleTouchMove}
                onTouchEnd={handleTouchEnd}
                onTouchCancel={handleTouchEnd}
                onClick={handleMapClick}
            >
                <defs>
                    <filter id="hex-glow" x="-20%" y="-20%" width="140%" height="140%">
                        <feGaussianBlur stdDeviation="2" result="blur" />
                        <feComposite in="SourceGraphic" in2="blur" operator="over" />
                    </filter>

                    {/* Per-star-class glow halos (soft radial fade) */}
                    {STAR_CLASSES.map((c) => (
                        <radialGradient key={c.key} id={`glow-${c.key}`}>
                            <stop offset="0%" stopColor={c.glow} stopOpacity={0.55} />
                            <stop offset="38%" stopColor={c.glow} stopOpacity={0.16} />
                            <stop offset="100%" stopColor={c.glow} stopOpacity={0} />
                        </radialGradient>
                    ))}

                    {/* Soft blur for nebula clouds */}
                    <filter id="nebula-blur" x="-60%" y="-60%" width="220%" height="220%">
                        <feGaussianBlur stdDeviation="4.5" />
                    </filter>

                    {/* OPTIMIZED BACKGROUND GRID: Using a Pattern instead of thousands of polygons */}
                    <pattern id="hex-grid-pattern" width={HEX_WIDTH} height={HEX_HEIGHT * 0.75} patternUnits="userSpaceOnUse" overflow="visible">
                        <polygon
                            points={getHexCorners(HEX_SIZE - 1)}
                            transform={`translate(${HEX_WIDTH / 2}, ${HEX_HEIGHT / 2})`}
                            fill="none"
                            stroke="#334155"
                            strokeWidth={0.5}
                        />
                        <polygon
                            points={getHexCorners(HEX_SIZE - 1)}
                            transform={`translate(0, ${HEX_HEIGHT * 0.75 / 2})`}
                            fill="none"
                            stroke="#334155"
                            strokeWidth={0.5}
                        />
                    </pattern>
                </defs>

                {/* Background Grid Pattern */}
                <rect
                    x={svgMinX} y={svgMinY}
                    width={svgMaxX - svgMinX} height={svgMaxY - svgMinY}
                    fill="url(#hex-grid-pattern)"
                    opacity={0.15}
                    pointerEvents="none"
                />

                {/* Galaxy-wide pulse synced to the ~10s authoritative clock — the whole
                    universe breathes with each tick. */}
                {(() => {
                    const cx = svgMinX + (svgMaxX - svgMinX) / 2;
                    const cy = svgMinY + (svgMaxY - svgMinY) / 2;
                    const maxR = Math.hypot(svgMaxX - svgMinX, svgMaxY - svgMinY) / 2;
                    return (
                        <circle
                            cx={cx} cy={cy} r={maxR}
                            fill="none" stroke="#38bdf8" strokeWidth={0.6}
                            className="gx-galaxy-pulse"
                            style={{ transformOrigin: `${cx}px ${cy}px` }}
                            pointerEvents="none"
                        />
                    );
                })()}

                {/* Constellation / hyperspace lanes (culled to viewport). Lanes
                    inside one faction's territory flow brighter. */}
                {lanes.map((ln: any) => {
                    const { x: vx, y: vy, w: vw, h: vh } = viewBoxObj;
                    const buffer = CULL_BUFFER;
                    const aIn = ln.ax >= vx - buffer && ln.ax <= vx + vw + buffer && ln.ay >= vy - buffer && ln.ay <= vy + vh + buffer;
                    const bIn = ln.bx >= vx - buffer && ln.bx <= vx + vw + buffer && ln.by >= vy - buffer && ln.by <= vy + vh + buffer;
                    if (!aIn && !bIn) return null;
                    return (
                        <line
                            key={ln.key}
                            x1={ln.ax} y1={ln.ay} x2={ln.bx} y2={ln.by}
                            stroke={ln.strong ? '#38bdf8' : '#334155'}
                            strokeWidth={ln.strong ? 0.7 : 0.4}
                            strokeDasharray={ln.strong ? '2 3' : '1 4'}
                            className={ln.strong ? 'gx-lane-flow' : undefined}
                            opacity={ln.strong ? 0.5 : 0.22}
                            pointerEvents="none"
                        />
                    );
                })}

                {/* Stellar phenomena layer (nebulae, black holes, belts…) — behind stars */}
                {visibleSystems.map((sys: any) => {
                    if (!hasPhenomenon(sys.tags)) return null;
                    const p = hexToPixel(sys.q, sys.r);
                    return <StellarPhenomenon key={`phenom-${sys.id}`} sys={sys} x={p.x} y={p.y} zoom={zoom} />;
                })}

                {regions.map((region: any) => region.systemIds.map((sid: any) => {
                    const sys = systemMap.get(sid);
                    if (!sys) return null;
                    const px = hexToPixel(sys.q, sys.r);
                    const { x: vx, y: vy, w: vw, h: vh } = viewBoxObj;
                    const buffer = CULL_BUFFER;
                    const isVisible = (
                        px.x >= vx - buffer &&
                        px.x <= vx + vw + buffer &&
                        px.y >= vy - buffer &&
                        px.y <= vy + vh + buffer
                    );
                    if (!isVisible) return null;
                    return (
                        <polygon
                            key={`region-halo-${sid}`}
                            points={HEX_POINTS}
                            transform={`translate(${px.x}, ${px.y})`}
                            // An overlay owns the hex fill; the region keeps its border.
                            fill={activeOverlay ? 'none' : `${region.color}18`}
                            stroke={region.color}
                            strokeWidth={region.status === 'emerging' ? 0.5 : 1}
                            strokeOpacity={0.5}
                            pointerEvents="none"
                        />
                    );
                }))}

                {visibleSystems.map((sys: any) => {
                    const px = hexToPixel(sys.q, sys.r);
                    const isSelected = selectedSystemId === sys.id;
                    const revealStage = factionVisibility?.[sys.id]?.revealStage || 'unknown';

                    return (
                        <SystemNode
                            key={sys.id}
                            sys={sys}
                            px={px}
                            isSelected={isSelected}
                            revealStage={revealStage}
                            overlay={overlayResult?.styles.get(sys.id) ?? null}
                            overlayHint={overlayHints.get(sys.id) ?? null}
                            contested={contestedSystemIds.has(sys.id)}
                            isMobile={isMobile}
                            hexPoints={HEX_POINTS}
                            onSelect={handleSelectSystem}
                            onOrder={isMobile ? handleSelectSystem : handleOrderToSystem}
                            targeting={targetingMode}
                            isCapital={capitalSet.has(sys.id)}
                            ownerColor={factionColor(sys.ownerId)}
                            relationship={sys.ownerId
                                ? (sys.ownerId === playerState?.factionId ? 'mine' : (relationshipByFaction[sys.ownerId] || 'neutral'))
                                : null}
                            showLabel={zoom > 2.2}
                        />
                    );
                })}

                {/* Forward operating bases — staging points for invasions */}
                {(forwardBases || []).map((base: any) => {
                    const sys = systemMap.get(base.systemId);
                    if (!sys) return null;
                    const p = hexToPixel(sys.q, sys.r);
                    const { x: vx, y: vy, w: vw, h: vh } = viewBoxObj;
                    const buffer = CULL_BUFFER;
                    if (!(p.x >= vx - buffer && p.x <= vx + vw + buffer && p.y >= vy - buffer && p.y <= vy + vh + buffer)) return null;
                    const color = factionColor(base.factionId);
                    const supply = typeof base.supply === 'number' ? base.supply : 1;
                    return (
                        <g key={base.id} transform={`translate(${p.x + 9}, ${p.y - 9})`} pointerEvents="none">
                            {/* staging radius / supply ring (shrinks as the base runs down) */}
                            <circle r={6} fill="none" stroke={color} strokeWidth={0.6}
                                strokeDasharray="2 2" opacity={0.4 + supply * 0.4} className="gx-spin-slow" />
                            {/* base marker: chevron flag */}
                            <polygon points="0,-3 3,0 0,3 0,1.2 -3,1.2 -3,-1.2 0,-1.2" fill={color} stroke="#020617" strokeWidth={0.4} />
                            <text textAnchor="middle" y={11} fontSize={4} fill={color}
                                style={{ paintOrder: 'stroke', stroke: '#020617', strokeWidth: 0.6 }}>FOB</text>
                        </g>
                    );
                })}

                {/* Fleets — clickable, with full in-transit rendering.
                    A moving fleet's currentSystemId is null while between systems,
                    which used to make it VANISH from the map until arrival. Now it
                    glides along its route (interpolated by hop progress), nose
                    pointed at the next system, with a dashed route line showing
                    the remaining path for your own fleets. */}
                {(() => {
                    const perSystemIndex = new Map<string, number>();
                    const sysPx = (id: string) => {
                        const s = systemMap.get(id);
                        return s ? hexToPixel(s.q, s.r) : null;
                    };
                    const inView = (px: { x: number; y: number }) => {
                        const { x: vx, y: vy, w: vw, h: vh } = viewBoxObj;
                        const buffer = CULL_BUFFER;
                        return px.x >= vx - buffer && px.x <= vx + vw + buffer &&
                               px.y >= vy - buffer && px.y <= vy + vh + buffer;
                    };

                    return fleets.map((fleet: any) => {
                        const isMine = fleet.factionId === playerFactionId;
                        const isSelected = selectedFleetId === fleet.id;
                        const color = factionColor(fleet.factionId);

                        let x = 0, y = 0, angle = 0;
                        let routePoints: Array<{ x: number; y: number }> = [];
                        let clickSystemId: string | null = null;
                        const path: string[] = Array.isArray(fleet.plannedPath) ? fleet.plannedPath : [];

                        if (!fleet.currentSystemId && path.length >= 2) {
                            // ── IN TRANSIT: interpolate along the current hop ──
                            const fromPx = sysPx(path[0]);
                            const toPx = sysPx(path[1]);
                            if (!fromPx || !toPx) return null;
                            const t = Math.min(1, Math.max(0, fleet.transitProgress ?? 0));
                            x = fromPx.x + (toPx.x - fromPx.x) * t;
                            y = fromPx.y + (toPx.y - fromPx.y) * t;
                            angle = Math.atan2(toPx.y - fromPx.y, toPx.x - fromPx.x) * 180 / Math.PI + 90;
                            clickSystemId = fleet.destinationSystemId ?? path[path.length - 1];
                            if (isMine || isSelected) {
                                routePoints = [{ x, y }, ...path.slice(1).map(sysPx).filter(Boolean) as any];
                            }
                            if (!inView({ x, y })) return null;
                        } else if (fleet.currentSystemId) {
                            // ── STATIONED (possibly with a queued/optimistic move) ──
                            const px = sysPx(fleet.currentSystemId);
                            if (!px || !inView(px)) return null;
                            const idx = perSystemIndex.get(fleet.currentSystemId) ?? 0;
                            perSystemIndex.set(fleet.currentSystemId, idx + 1);
                            x = px.x + (idx % 3) * 7 - ((idx % 3) ? 3.5 : 0);
                            y = px.y - 6 - Math.floor(idx / 3) * 7;
                            clickSystemId = fleet.currentSystemId;
                            // Departure queued (optimistic or awaiting worker): show intent line
                            if (fleet.destinationSystemId && (isMine || isSelected)) {
                                const destPx = sysPx(fleet.destinationSystemId);
                                if (destPx) routePoints = [{ x, y }, destPx];
                            }
                        } else {
                            return null;
                        }

                        return (
                            <g key={fleet.id}>
                                {/* Route line (own fleets): remaining path, dashed */}
                                {routePoints.length >= 2 && (
                                    <polyline
                                        points={routePoints.map(p => `${p.x},${p.y}`).join(' ')}
                                        fill="none"
                                        stroke={isSelected ? '#a5b4fc' : color}
                                        strokeWidth={isSelected ? 1 : 0.7}
                                        strokeDasharray="3 3"
                                        opacity={0.55}
                                        pointerEvents="none"
                                    >
                                        <animate attributeName="stroke-dashoffset" from="6" to="0" dur="0.8s" repeatCount="indefinite" />
                                    </polyline>
                                )}
                                {/* Waypoint diamonds along the remaining route */}
                                {routePoints.length > 2 && routePoints.slice(1, -1).map((p, i) => (
                                    <polygon
                                        key={`wp-${i}`}
                                        points={`${p.x},${p.y - 2} ${p.x + 2},${p.y} ${p.x},${p.y + 2} ${p.x - 2},${p.y}`}
                                        fill="none"
                                        stroke={isSelected ? '#a5b4fc' : color}
                                        strokeWidth={0.6}
                                        opacity={0.65}
                                        pointerEvents="none"
                                    />
                                ))}
                                {/* Destination reticle — rotating ring + corner ticks (EaW target feel) */}
                                {routePoints.length >= 2 && (() => {
                                    const dest = routePoints[routePoints.length - 1];
                                    const rc = isSelected ? '#a5b4fc' : color;
                                    return (
                                        <g transform={`translate(${dest.x}, ${dest.y})`} pointerEvents="none">
                                            <circle
                                                r={4.5} fill="none" stroke={rc} strokeWidth={0.7}
                                                strokeDasharray="2 2" opacity={0.7} className="gx-spin-slow"
                                            />
                                            <path
                                                d="M -7 0 H -5 M 5 0 H 7 M 0 -7 V -5 M 0 5 V 7"
                                                stroke={rc} strokeWidth={0.8} opacity={0.8}
                                            />
                                            {isSelected && (
                                                <circle r={4.5} fill="none" stroke={rc} strokeWidth={0.6} className="gx-pulse-ring" />
                                            )}
                                        </g>
                                    );
                                })()}
                                <g
                                    style={{
                                        // Style-based transform so it can be CSS-transitioned:
                                        // authoritative positions arrive every ~5s, and the tween
                                        // makes the ship GLIDE along its route between them
                                        // (flight-tracker style) instead of jumping in steps.
                                        transform: `translate(${x}px, ${y}px)`,
                                        transition: !fleet.currentSystemId ? 'transform 5s linear' : undefined,
                                        cursor: 'pointer',
                                    }}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        if (isMine) {
                                            setSelectedFleetId(fleet.id);
                                            // Show the FLEET's battle card, not a stale planet's
                                            setSelectedPlanet(null);
                                        } else {
                                            // Not ours: whose is it? (FleetInspector)
                                            setInspectedFleetId(fleet.id);
                                        }
                                        // A phone's system sheet would cover the map you are about to tap.
                                        if (clickSystemId && !(isMobile && isMine)) setSelectedSystem(clickSystemId);
                                        else if (isMobile && isMine) setSelectedSystem(null);
                                    }}
                                >
                                <g transform={`rotate(${angle})`}>
                                    {/* Invisible hit area so small triangles are easy to click */}
                                    <circle r={7} fill="transparent" />
                                    {/* Selection ring */}
                                    {isSelected && (
                                        <circle r={6} fill="none" stroke="#818cf8" strokeWidth={0.8} className="gx-pulse-ring" />
                                    )}
                                    {inspectedFleetId === fleet.id && (
                                        <circle r={6} fill="none" stroke="#f87171" strokeWidth={0.8} className="gx-pulse-ring" />
                                    )}
                                    {/* Engine glow — brighter while under way */}
                                    <circle r={3.5} fill={color} opacity={fleet.currentSystemId ? 0.35 : 0.55} className="gx-breathe" />
                                    {/* Engine trail while in transit */}
                                    {!fleet.currentSystemId && (
                                        <polygon points="0,4 1.5,8 -1.5,8" fill={color} opacity={0.5} className="gx-breathe" />
                                    )}
                                    <polygon
                                        points="0,-4 3,4 -3,4"
                                        fill={color}
                                        stroke={isSelected ? '#c7d2fe' : '#fff'}
                                        strokeWidth={isSelected ? 1 : 0.5}
                                        filter="url(#hex-glow)"
                                    />
                                </g>
                                {/* ETA countdown — rides with the ship, ticks every second */}
                                {!fleet.currentSystemId && (isMine || isSelected) && (
                                    <FleetEtaLabel
                                        etaSeconds={fleet.etaSeconds}
                                        receivedAt={fleetsReceivedAt}
                                        paused={frozen}
                                        selected={isSelected}
                                    />
                                )}
                                </g>
                            </g>
                        );
                    });
                })()}

                {/* Move-order confirmation pings (EaW-style green pulse at target) */}
                {orderPings.map(ping => (
                    <g key={ping.key} transform={`translate(${ping.x}, ${ping.y})`} pointerEvents="none">
                        <circle r={5} fill="none" stroke="#34d399" strokeWidth={1.2} className="gx-order-ping" />
                        <circle r={5} fill="none" stroke="#6ee7b7" strokeWidth={0.7} className="gx-order-ping gx-order-ping-late" />
                        <path d="M -6 0 H -3.5 M 3.5 0 H 6 M 0 -6 V -3.5 M 0 3.5 V 6"
                            stroke="#34d399" strokeWidth={1} className="gx-order-ping-cross" />
                    </g>
                ))}
            </svg>

            <style>{`
                @keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
                @keyframes breathe {
                    0%, 100% { opacity: 0.8; transform: scale(1); }
                    50%       { opacity: 1;   transform: scale(1.15); }
                }
                @keyframes scanlines { 0% { background-position: 0 0; } 100% { background-position: 0 4px; } }
                .animate-breathe { animation: breathe 3s ease-in-out infinite; }
                .animate-scanlines { animation: scanlines 2s linear infinite; }

                /* ── Galaxy map life ─────────────────────────────────────────── */
                /* SVG elements rotate/scale about their own centre. */
                .gx-spin, .gx-spin-slow, .gx-spin-rev,
                .gx-pulse-ring, .gx-select-ring, .gx-select-ring2 {
                    transform-box: fill-box;
                    transform-origin: center;
                }
                @keyframes gx-breathe { 0%,100% { opacity: 0.6; } 50% { opacity: 1; } }
                .gx-breathe      { animation: gx-breathe 3.5s ease-in-out infinite; }
                .gx-breathe-slow { animation: gx-breathe 6s ease-in-out infinite; }

                .gx-spin      { animation: spin 9s linear infinite; }
                .gx-spin-slow { animation: spin 22s linear infinite; }
                .gx-spin-rev  { animation: spin 30s linear infinite reverse; }

                @keyframes gx-pulse-ring {
                    0%   { transform: scale(1);   opacity: 0.8; }
                    100% { transform: scale(2.1); opacity: 0; }
                }
                .gx-pulse-ring { animation: gx-pulse-ring 2.4s ease-out infinite; }

                @keyframes gx-select {
                    0%   { transform: scale(0.9); opacity: 0.9; }
                    100% { transform: scale(2.4); opacity: 0; }
                }
                .gx-select-ring  { animation: gx-select 1.8s ease-out infinite; }
                .gx-select-ring2 { animation: gx-select 1.8s ease-out infinite; animation-delay: 0.9s; }

                @keyframes gx-lane-flow { to { stroke-dashoffset: -10; } }
                .gx-lane-flow { animation: gx-lane-flow 1.1s linear infinite; }

                /* Move-order confirmation ping */
                .gx-order-ping, .gx-order-ping-late, .gx-order-ping-cross {
                    transform-box: fill-box;
                    transform-origin: center;
                }
                @keyframes gx-order-ping {
                    0%   { transform: scale(0.4); opacity: 0.9; }
                    100% { transform: scale(2.6); opacity: 0; }
                }
                .gx-order-ping { animation: gx-order-ping 1.4s ease-out forwards; }
                .gx-order-ping-late { animation-delay: 0.25s; }
                @keyframes gx-order-ping-cross {
                    0%   { transform: scale(1.6); opacity: 1; }
                    60%  { transform: scale(1);   opacity: 0.9; }
                    100% { transform: scale(1);   opacity: 0; }
                }
                .gx-order-ping-cross { animation: gx-order-ping-cross 1.4s ease-out forwards; }

                /* Whole-galaxy tick pulse (~10s, matches the authoritative clock). */
                .gx-galaxy-pulse { transform-box: view-box; }
                @keyframes gx-galaxy-pulse {
                    0%   { transform: scale(0.02); opacity: 0.18; }
                    100% { transform: scale(1);    opacity: 0; }
                }
                .gx-galaxy-pulse { animation: gx-galaxy-pulse 10s ease-out infinite; }

                /* Deep-space background */
                .gx-parallax { will-change: transform; }
                .gx-nebula { mix-blend-mode: screen; }
                .gx-nebula-1 {
                    background:
                        radial-gradient(40% 30% at 25% 30%, rgba(59,130,246,0.10), transparent 70%),
                        radial-gradient(35% 26% at 75% 65%, rgba(168,85,247,0.09), transparent 70%);
                    animation: gx-drift-a 70s ease-in-out infinite alternate;
                }
                .gx-nebula-2 {
                    background:
                        radial-gradient(30% 22% at 62% 18%, rgba(20,184,166,0.07), transparent 70%),
                        radial-gradient(46% 32% at 14% 82%, rgba(236,72,153,0.06), transparent 70%);
                    animation: gx-drift-b 95s ease-in-out infinite alternate;
                }
                @keyframes gx-drift-a { from { transform: translate(0,0) scale(1); } to { transform: translate(2%, -1.6%) scale(1.05); } }
                @keyframes gx-drift-b { from { transform: translate(0,0) scale(1); } to { transform: translate(-2.2%, 1.5%) scale(1.06); } }
                .gx-starfield {
                    opacity: 0.55;
                    background-image:
                        radial-gradient(1px 1px at 12% 22%, rgba(255,255,255,0.55), transparent),
                        radial-gradient(1px 1px at 28% 68%, rgba(255,255,255,0.4), transparent),
                        radial-gradient(1px 1px at 46% 34%, rgba(255,255,255,0.5), transparent),
                        radial-gradient(1px 1px at 63% 78%, rgba(255,255,255,0.35), transparent),
                        radial-gradient(1px 1px at 78% 26%, rgba(255,255,255,0.5), transparent),
                        radial-gradient(1px 1px at 88% 60%, rgba(255,255,255,0.4), transparent),
                        radial-gradient(1px 1px at 54% 90%, rgba(255,255,255,0.3), transparent),
                        radial-gradient(1px 1px at 8% 84%, rgba(255,255,255,0.35), transparent);
                }
                @media (prefers-reduced-motion: reduce) {
                    .gx-breathe, .gx-breathe-slow, .gx-spin, .gx-spin-slow, .gx-spin-rev,
                    .gx-pulse-ring, .gx-select-ring, .gx-select-ring2, .gx-lane-flow,
                    .gx-galaxy-pulse, .gx-nebula-1, .gx-nebula-2 { animation: none; }
                }
                /* One switch for the whole map: nothing in this subtree animates
                   while it is hidden or covered. A paused animation leaves the
                   browser's active set entirely — no style recalc, no paint, no
                   compositor tick, and nothing for the panel's backdrop-blur to
                   re-blur. animation-play-state does not inherit, hence the
                   descendant selector; !important covers the Tailwind
                   animate-* utilities, whose layer order is not guaranteed
                   against this block. Time-based, so nothing jumps on resume. */
                .gx-frozen, .gx-frozen * { animation-play-state: paused !important; }
            `}</style>

            <div className="absolute inset-0 pointer-events-none z-10 opacity-[0.15] mix-blend-overlay">
                <div className="absolute inset-0 bg-[linear-gradient(rgba(18,16,16,0)_50%,rgba(0,0,0,0.25)_50%),linear-gradient(90deg,rgba(255,0,0,0.06),rgba(0,255,0,0.02),rgba(0,0,255,0.06))] bg-[length:100%_4px,3px_100%] animate-scanlines" />
            </div>

            <OverlayPicker result={overlayResult} />
            {isMobile && targetingMode && (
                <div className="absolute inset-x-2 top-2 z-40 flex items-center gap-2 rounded-xl border border-indigo-500/40 bg-slate-950/95 p-2 pl-3 text-[13px] leading-snug text-slate-200 shadow-2xl pointer-events-auto">
                    <span className="flex-1 min-w-0">
                        {!isFleetOperational(selectedFleetObj)
                            ? `${selectedFleetObj.name ?? 'This fleet'} has no ships and cannot move.`
                            : pendingMoveSystem
                                ? <>Send {selectedFleetObj.name ?? 'fleet'} to <b>{pendingMoveSystem.name}</b>?</>
                                : `Tap a system to send ${selectedFleetObj.name ?? 'this fleet'} there.`}
                    </span>
                    {pendingMoveSystem && isFleetOperational(selectedFleetObj) && (
                        <button
                            onClick={() => { handleOrderToSystem(pendingMoveSystem.id); setPendingMoveId(null); }}
                            className="min-h-[40px] shrink-0 rounded-lg bg-indigo-500/30 border border-indigo-400/50 px-4 text-indigo-100"
                        >
                            Send
                        </button>
                    )}
                    <button
                        onClick={() => {
                            if (pendingMoveSystem) setPendingMoveId(null);
                            else setSelectedFleetId(null);
                        }}
                        className="min-h-[40px] shrink-0 rounded-lg px-3 text-slate-400"
                    >
                        {pendingMoveSystem ? 'Cancel' : 'Done'}
                    </button>
                </div>
            )}
            <FleetCommandBar />
            <SystemContextPanel />
            <CrisisBottomTray />
            <ReviewPanel />

            {constructionPlanetId && constructionSystemId && (
                <PlanetConstructionPanel
                    planetId={constructionPlanetId}
                    systemId={constructionSystemId}
                    factionId={playerState.factionId}
                    factionCredits={reserves['CREDITS'] || 0}
                    factionMetals={reserves['METALS'] || 0}
                    factionChemicals={reserves['CHEMICALS'] || 0}
                    factionEnergy={reserves['ENERGY'] || 0}
                    factionRares={reserves['RARES'] || 0}
                    factionManpower={reserves['FOOD'] || 0}
                    factionMateriel={reserves['MATERIEL']}
                    onClose={() => setConstructionPlanet(null)}
                />
            )}
        </div>
    );
}
