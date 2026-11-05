// lib/combat/fleet-power-repair.ts
// Stars of Dominion — one-off repair: fleets still carrying the old shell rating.
//
// An empty fleet shell (MIL_BUILD_FLEET) used to rate 100 power. That was free
// toughness, and under power-vs-power damage free firepower too, so it was cut
// to FLEET_SHELL_POWER (10). Fleets commissioned before the cut kept the other
// 90: every AI belt picket (3 corvettes and a destroyer, worth ~74) fought at
// 152, and an empty task force with no ships at all fought at 100.
//
// Combat reads fleet.basePower, so the books are what matters. This rates each
// fleet from what is actually aboard (its designs, standard patterns for the
// rest, plus the shell) and lowers any fleet whose stored power sits more than
// SHELL_SURPLUS above that. It never raises a fleet, never touches one whose
// ships it cannot rate (pirate interceptors and other classes outside the ship
// registry, designs retired while in service), and runs once per world: the id
// is recorded in world.appliedRepairs, which rides the snapshot.

import { FLEET_SHELL_POWER } from '../ai/ai-fleet-orders';
import { rosterByHull, type DesignLookup, type FleetBooks } from './fleet-roster';
import { defaultDesignFor, getHull, normalizeComposition, resolveDesign, summarizeDesign } from './ship-registry';
import type { ShipDesign } from './ship-types';

export const FLEET_POWER_REPAIR_ID = 'fleet-shell-power-2026-11';
/** How far above its rating a fleet must sit to carry the old shell (100 - 10 = 90). */
export const SHELL_SURPLUS = 60;

/** Power the ships aboard are worth, plus the shell; null when something aboard cannot be rated. */
export function ratedFleetPower(fleet: FleetBooks, lookup: DesignLookup): number | null {
    const comp = normalizeComposition(fleet.composition ?? {});
    if (Object.keys(comp).some(k => (Number(comp[k]) || 0) > 0 && !getHull(k))) return null;
    const roster = rosterByHull(fleet, lookup);
    if (roster.orphanIds.length > 0) return null;
    let power = FLEET_SHELL_POWER;
    for (const [hullId, hull] of Object.entries(roster.hulls)) {
        const standard = defaultDesignFor(hullId);
        const standardPower = standard ? summarizeDesign(standard, null).power : 0;
        // Books that over-claim are not trusted: every hull rates as standard.
        if (hull.inconsistent) { power += hull.total * standardPower; continue; }
        for (const [designId, n] of Object.entries(hull.byDesign)) {
            const design = lookup(designId);
            power += n * (design ? summarizeDesign(design, null).power : standardPower);
        }
        power += hull.unregistered * standardPower;
    }
    return power;
}

export interface FleetPowerRepairReport {
    applied: boolean;
    fixed: { fleetId: string; name: string; from: number; to: number }[];
}

interface RepairWorld {
    appliedRepairs?: string[];
    movement: { fleets: Map<string, any> };
    shipDesigns?: Map<string, ShipDesign>;
}

/** Lower every fleet still carrying the old shell rating. Idempotent per world. */
export function repairFleetShellPower(world: RepairWorld): FleetPowerRepairReport {
    if (!Array.isArray(world.appliedRepairs)) world.appliedRepairs = [];
    if (world.appliedRepairs.includes(FLEET_POWER_REPAIR_ID)) return { applied: false, fixed: [] };
    world.appliedRepairs.push(FLEET_POWER_REPAIR_ID);

    const designs = world.shipDesigns instanceof Map ? [...world.shipDesigns.values()] : [];
    const fixed: FleetPowerRepairReport['fixed'] = [];
    for (const fleet of world.movement.fleets.values()) {
        const lookup: DesignLookup = id => resolveDesign(id, fleet.factionId, designs);
        const rated = ratedFleetPower(fleet, lookup);
        const stored = Number(fleet.basePower) || 0;
        if (rated === null || stored <= rated + SHELL_SURPLUS) continue;
        fleet.basePower = rated;
        fixed.push({ fleetId: fleet.id, name: fleet.name ?? fleet.id, from: stored, to: rated });
    }
    return { applied: true, fixed };
}
