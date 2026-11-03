// lib/tech/unlocks.ts
// Stars of Dominion — what a technology actually opens, read from the content
// that is gated on it.
//
// The trees describe effects; the gates live with the content (a building's
// techRequired, a hull's techRequired, a module's techPrerequisite, the order
// gate table, unlock flags). This module inverts them so the Research panel can
// show, on the card, the buildings, ships, orders and capabilities a tech
// brings — the way a Civilization tree shows its little unlock icons. Nothing
// here is authoritative; every consumer still checks its own gate.
// Client-safe and pure.

import { BUILDINGS } from '../../data/buildings';
import { SHIP_COMPONENTS, SHIP_HULLS } from '../combat/ship-registry';
import { ORDER_TECH_GATES } from './order-gates';
import { TechEffectType, type Tech } from './types';

export type UnlockKind = 'building' | 'hull' | 'module' | 'order' | 'capability' | 'slot';

export interface TechUnlock {
    kind: UnlockKind;
    id: string;
    name: string;
}

/** Order ids as a player reads them. Only gated orders appear here. */
const ORDER_NAMES: Record<string, string> = {
    MIL_BOMBARD_PLANET: 'Orbital bombardment',
    DIP_SEND_ENVOY: 'Send envoys',
    ESP_RECRUIT_AGENT: 'Recruit agents',
    ESP_ASSIGN_AGENT: 'Assign agents',
    ESP_SABOTAGE_FACILITY: 'Sabotage facilities',
};

/**
 * Flags some system reads (lib/tech/flags.ts consumers), named for the player.
 * A flag no system reads is left out: showing it would promise a mechanic
 * that does not exist.
 */
const LIVE_FLAGS: Record<string, string> = {
    ENABLE_CORPORATE_CHARTERS: 'Corporate charters',
    ENABLE_SHADOW_ECONOMY: 'Shadow-economy operations',
};

function techRefs(tech: Tech): { flags: Set<string>; capabilities: Set<string> } {
    const flags = new Set(tech.unlockFlags ?? []);
    const capabilities = new Set<string>();
    for (const e of tech.effects ?? []) {
        if (e.type === TechEffectType.UNLOCK_ACTION && e.modifierKey) capabilities.add(e.modifierKey);
    }
    return { flags, capabilities };
}

const cache = new Map<string, TechUnlock[]>();

/** Everything `tech` opens, buildings first. Cached per tech id. */
export function unlocksOf(tech: Tech): TechUnlock[] {
    const hit = cache.get(tech.id);
    if (hit) return hit;

    const out: TechUnlock[] = [];
    for (const b of BUILDINGS) {
        if (b.techRequired === tech.id) out.push({ kind: 'building', id: b.id, name: b.name });
    }
    for (const h of SHIP_HULLS) {
        if (h.techRequired === tech.id) out.push({ kind: 'hull', id: h.id, name: h.name });
    }
    for (const c of SHIP_COMPONENTS) {
        if (c.techPrerequisite === tech.id) out.push({ kind: 'module', id: c.id, name: c.name });
    }
    const { flags, capabilities } = techRefs(tech);
    const seenOrders = new Set<string>();
    for (const [actionId, gate] of Object.entries(ORDER_TECH_GATES)) {
        const hitGate = (gate.flag && flags.has(gate.flag)) || (gate.capability && capabilities.has(gate.capability));
        if (!hitGate) continue;
        const name = ORDER_NAMES[actionId] ?? actionId;
        if (seenOrders.has(name)) continue;
        seenOrders.add(name);
        out.push({ kind: 'order', id: actionId, name });
    }
    for (const f of flags) {
        if (LIVE_FLAGS[f]) out.push({ kind: 'capability', id: f, name: LIVE_FLAGS[f] });
    }
    if ((tech.effects ?? []).some(e => e.type === TechEffectType.UNLOCK_RESEARCH_SLOT)) {
        out.push({ kind: 'slot', id: 'research_slot', name: 'Extra research slot' });
    }

    cache.set(tech.id, out);
    return out;
}
