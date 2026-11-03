import type { Tech } from '@/lib/tech/types';
import { TechTier, TechTreeType } from '@/lib/tech/types';

// One source of truth for node geometry. The tree reads left to right, the way
// a Civilization tree does: eras are column bands, each domain is a lane of
// rows, and an edge always runs from a card's right side into a later column.
export const NODE_W = 176;
export const NODE_H = 72;
export const X_STEP = 236;
export const Y_STEP = 92;
export const PAD = 32;
/** Room above the first lane for the era labels. */
export const HEADER_H = 40;
/** Sticky left gutter that carries the lane (domain) labels beside the canvas. */
export const GUTTER_W = 44;
/** Empty row between two lanes, so a lane boundary reads as one. */
const LANE_GAP_ROWS = 0.5;

export interface GridOffset { x: number; y: number }
export interface Rect { x: number; y: number; w: number; h: number }

export const TIER_NAMES: Record<TechTier, string> = {
    [TechTier.FOUNDATION]: 'Foundation',
    [TechTier.EXPANSION]: 'Expansion',
    [TechTier.SPECIALIZATION]: 'Specialization',
    [TechTier.DOMINANCE]: 'Dominance',
    [TechTier.TRANSFORMATION]: 'Transformation',
};

export const TIER_NUMERALS: Record<TechTier, string> = {
    [TechTier.FOUNDATION]: '0',
    [TechTier.EXPANSION]: 'I',
    [TechTier.SPECIALIZATION]: 'II',
    [TechTier.DOMINANCE]: 'III',
    [TechTier.TRANSFORMATION]: 'IV',
};

/** Lane order, top to bottom: the roots of the web (food, power) first. */
export const LANE_ORDER: TechTreeType[] = [
    TechTreeType.INFRASTRUCTURE,
    TechTreeType.ECONOMY,
    TechTreeType.MILITARY,
    TechTreeType.DIPLOMACY,
    TechTreeType.ESPIONAGE,
];

const px = (t: Tech) => t.position?.x ?? 0;
const py = (t: Tech) => t.position?.y ?? 0;

/** Smallest grid coordinates in the set, so a tree that starts at x=3 still hugs the left edge. */
export function gridOffset(techs: Tech[]): GridOffset {
    if (techs.length === 0) return { x: 0, y: 0 };
    return { x: Math.min(...techs.map(px)), y: Math.min(...techs.map(py)) };
}

export function nodeRect(tech: Tech, offset: GridOffset): Rect {
    return {
        x: PAD + (px(tech) - offset.x) * X_STEP,
        y: PAD + HEADER_H + (py(tech) - offset.y) * Y_STEP,
        w: NODE_W,
        h: NODE_H,
    };
}

export function canvasSize(techs: Tech[], offset: GridOffset = gridOffset(techs)): { w: number; h: number } {
    if (techs.length === 0) return { w: PAD * 2 + NODE_W, h: PAD * 2 + HEADER_H + NODE_H };
    const maxX = Math.max(...techs.map(px)) - offset.x;
    const maxY = Math.max(...techs.map(py)) - offset.y;
    return {
        w: PAD * 2 + maxX * X_STEP + NODE_W,
        h: PAD * 2 + HEADER_H + maxY * Y_STEP + NODE_H,
    };
}

// Half the vertical gap between two rows; the connector layer routes around cards through it.
export const ROW_GAP_HALF = (Y_STEP - NODE_H) / 2;

// ─── The web layout ──────────────────────────────────────────────────────────

/** Pixel extent of one era (column band) or lane (row band) on the canvas. */
export interface EraBand { tier: TechTier; left: number; width: number }
export interface LaneBand { tree: TechTreeType; top: number; height: number }

export interface WebLayout {
    /** The techs with `position` replaced by their place in the web. */
    techs: Tech[];
    eras: EraBand[];
    lanes: LaneBand[];
}

/**
 * Lay the given techs out as one left-to-right web.
 *
 * Columns: a tech sits one column right of its latest prerequisite, and every
 * era starts after the previous era ends, so tiers read as Civilization eras.
 * A tech with slack (its children sit further right) slides to the least
 * crowded column it may use, which keeps a lane from towering over one column.
 * Rows: each domain is a lane; inside it a tech takes the free row nearest its
 * prerequisites' rows, so chains run straight.
 *
 * Prerequisites outside `techs` (a filtered view) are ignored for placement.
 */
export function webLayout(input: readonly Tech[]): WebLayout {
    const byId = new Map(input.map(t => [t.id, t] as const));
    const preOf = (t: Tech) => (t.prerequisites ?? []).filter(p => byId.has(p));
    const children = new Map<string, string[]>();
    for (const t of input) for (const p of preOf(t)) children.set(p, [...(children.get(p) ?? []), t.id]);

    // Topological order (prerequisites first), stable by tier then id.
    const sorted = [...input].sort((a, b) => (a.tier - b.tier) || a.id.localeCompare(b.id, undefined, { numeric: true }));
    const topo: Tech[] = [];
    const seen = new Set<string>();
    const visit = (t: Tech) => {
        if (seen.has(t.id)) return;
        seen.add(t.id);
        for (const p of preOf(t)) visit(byId.get(p)!);
        topo.push(t);
    };
    sorted.forEach(visit);

    // Earliest columns, era by era.
    const col = new Map<string, number>();
    const tiers = [...new Set(input.map(t => t.tier))].sort((a, b) => a - b);
    const eraRange = new Map<TechTier, { start: number; end: number }>();
    let nextStart = 0;
    for (const tier of tiers) {
        let end = nextStart;
        for (const t of topo) {
            if (t.tier !== tier) continue;
            const c = Math.max(nextStart, ...preOf(t).map(p => (col.get(p) ?? -1) + 1));
            col.set(t.id, c);
            end = Math.max(end, c);
        }
        eraRange.set(tier, { start: nextStart, end });
        nextStart = end + 1;
    }

    // Slide techs with slack into the least crowded column of their lane.
    const load = new Map<string, number>();
    const key = (tree: string, c: number) => `${tree}:${c}`;
    for (const t of input) load.set(key(t.tree, col.get(t.id)!), (load.get(key(t.tree, col.get(t.id)!)) ?? 0) + 1);
    for (const t of [...topo].reverse()) {
        const from = col.get(t.id)!;
        const kids = children.get(t.id) ?? [];
        const latest = kids.length
            ? Math.min(...kids.map(k => col.get(k)! - 1))
            : eraRange.get(t.tier)!.end;
        if (latest <= from) continue;
        load.set(key(t.tree, from), load.get(key(t.tree, from))! - 1);
        let best = from;
        for (let c = from + 1; c <= latest; c++) {
            if ((load.get(key(t.tree, c)) ?? 0) < (load.get(key(t.tree, best)) ?? 0)) best = c;
        }
        col.set(t.id, best);
        load.set(key(t.tree, best), (load.get(key(t.tree, best)) ?? 0) + 1);
    }

    // Rows inside each lane.
    const lanes: LaneBand[] = [];
    const rowOf = new Map<string, number>();
    let laneTop = 0;
    const presentLanes = LANE_ORDER.filter(tree => input.some(t => t.tree === tree));
    for (const tree of presentLanes) {
        const own = input.filter(t => t.tree === tree);
        const cols = new Map<number, Tech[]>();
        for (const t of own) cols.set(col.get(t.id)!, [...(cols.get(col.get(t.id)!) ?? []), t]);
        const height = Math.max(...[...cols.values()].map(c => c.length));
        for (const c of [...cols.keys()].sort((a, b) => a - b)) {
            const desired = (t: Tech) => {
                const rows = preOf(t).filter(p => byId.get(p)!.tree === tree).map(p => rowOf.get(p)).filter((r): r is number => r !== undefined);
                return rows.length ? rows.reduce((a, b) => a + b, 0) / rows.length : Infinity;
            };
            const items = cols.get(c)!
                .map(t => ({ t, want: desired(t) }))
                .sort((a, b) => (a.want - b.want) || (a.t.branch ?? '').localeCompare(b.t.branch ?? '') || a.t.id.localeCompare(b.t.id, undefined, { numeric: true }));
            // Nearest free row at or below the wish, then pull the block up if it overflowed.
            const rows: number[] = [];
            for (const { want } of items) {
                const floor = rows.length ? rows[rows.length - 1] + 1 : 0;
                rows.push(Math.max(floor, Number.isFinite(want) ? Math.round(want) : floor));
            }
            for (let i = rows.length - 1; i >= 0; i--) {
                const cap = i === rows.length - 1 ? height - 1 : rows[i + 1] - 1;
                rows[i] = Math.min(rows[i], cap);
            }
            items.forEach(({ t }, i) => rowOf.set(t.id, rows[i]));
        }
        for (const t of own) rowOf.set(t.id, rowOf.get(t.id)! + laneTop);
        lanes.push({ tree, top: laneTop, height });
        laneTop += height + LANE_GAP_ROWS;
    }

    const techs = input.map(t => ({ ...t, position: { x: col.get(t.id)!, y: rowOf.get(t.id)! } }));
    const offset = { x: 0, y: 0 };
    const eras: EraBand[] = tiers.map(tier => {
        const r = eraRange.get(tier)!;
        const left = PAD + r.start * X_STEP - (X_STEP - NODE_W) / 2;
        return { tier, left, width: (r.end - r.start + 1) * X_STEP };
    });
    return {
        techs,
        eras,
        lanes: lanes.map(l => {
            const top = nodeRect({ position: { x: 0, y: l.top } } as Tech, offset).y - ROW_GAP_HALF;
            return { tree: l.tree, top, height: l.height * Y_STEP };
        }),
    };
}
