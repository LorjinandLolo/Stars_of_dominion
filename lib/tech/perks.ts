// lib/tech/perks.ts
//
// Technologies that change the ground war and the development ladder. Most of
// the tree was written as description only; this table is where a tech gets a
// real consequence in a system that exists.
//
// One row per perk: the tech that grants it and what the player is told. On
// registration (techData.ts) each row becomes an unlock flag on its tech and
// replaces the tech's `mechanicalEffect` line, so the tree, the inspector and
// the readers cannot drift apart. Readers ask for the flag (lib/tech/flags.ts)
// through lib/tech/perk-readers.ts, never for a tech id.
//
// Pure data: imports nothing, so the trees and the client can both load it.

export interface Perk {
    /** The tech that grants it. Several perks may sit on one tech; several techs may grant one perk. */
    techs: string[];
    /** What the player reads on the tech. Says exactly what the code does. */
    text: string;
}

export const PERKS = {
    // ── The development ladder (lib/development/ladder.ts) ───────────────────
    DEV_RUNGS_7: { techs: ['inf_t1_3'], text: 'Worlds can be raised past Township, as far as Developed World (rung 7).' },
    DEV_RUNGS_10: { techs: ['inf_t3_4'], text: 'Worlds can be raised past Developed World, as far as Megacity World (rung 10).' },
    DEV_RUNGS_13: { techs: ['inf_t4_mac_1', 'inf_t4_uto_1', 'inf_t4_hyp_1'], text: 'Worlds can be raised past Megacity World, all the way to City-Planet (rung 13).' },
    DEV_EASY_FILL: { techs: ['inf_t1_6'], text: 'A world can be raised a rung with its housing half full, down from 60%.' },
    DEV_CHEAP_UPKEEP: { techs: ['inf_t1_7'], text: 'Built-up worlds cost 20% less upkeep.' },
    DEV_CHEAP_RAISE: { techs: ['inf_t2_ind_1'], text: 'Raising a world a rung costs 20% less credits and metals.' },
    DEV_CALM: { techs: ['inf_t2_wel_4'], text: 'Built-up worlds lose only half the stability their rung costs.' },
    DEV_OUTPUT: { techs: ['inf_t2_spc_1'], text: "A built-up world's output bonus from its rung is a quarter larger." },
    DEV_FAST_RAISE: { techs: ['inf_t3_6'], text: 'The works that raise a world a rung take 25% less time.' },
    DEV_FOOD: { techs: ['inf_t3_9'], text: 'City worlds lose only half as much of their food growing as their rung would cost them.' },

    // ── The ground war (lib/combat/siege) ───────────────────────────────────
    WAR_FOURTH_POINT: { techs: ['mil_t3_9'], text: 'A fourth command point every round of a ground battle.' },
    WAR_SCOUTS: { techs: ['mil_t1_10'], text: 'Scouts read a massing right 90% of the time, up from 80%.' },
    WAR_VEIL: { techs: ['mil_t3_10'], text: 'Enemy scouts read your massings 15 points less reliably.' },
    WAR_FREE_SCOUT: { techs: ['mil_t2_pre_1'], text: 'The first scouting report of every round costs no command point.' },
    WAR_QUICK_RESERVE: { techs: ['mil_t1_6'], text: 'A reserve can be committed the same round it was pulled back: no round to form up.' },
    WAR_BIG_RESERVE: { techs: ['mil_t2_adp_4'], text: 'Up to half the army may be held in reserve, up from 35%.' },
    WAR_SUPPLY: { techs: ['mil_t1_4'], text: 'A beachhead cut off from orbit lasts one more round before it starts to starve.' },
    WAR_SAPPERS: { techs: ['mil_t3_4'], text: 'Your sappers bring down a shield or fortress one round sooner.' },
    WAR_HARD_WORKS: { techs: ['inf_t3_7'], text: 'Enemy sappers need one more round to bring down your shields and fortresses.' },
    WAR_STREETS: { techs: ['mil_t2_ovr_2'], text: 'The enemy gets only half its city-fighting bonus against your troops.' },
    WAR_ATTRITION: { techs: ['mil_t2_ovr_4'], text: 'Every round that is fought costs the enemy one more point of will.' },
    WAR_MORALE: { techs: ['mil_t3_6'], text: "The enemy's losses cost them 25% more will." },
    WAR_RESOLVE: { techs: ['inf_t3_5'], text: 'Your worlds open a defence with 6 more will.' },
    WAR_DISCIPLINE: { techs: ['mil_t1_9'], text: 'Your garrisons open a defence with 4 more will.' },
} as const satisfies Record<string, Perk>;

export type PerkId = keyof typeof PERKS;

/** The flag a perk travels as on its tech. */
export const perkFlag = (id: PerkId): string => `PERK_${id}`;

/** The tech a player should research for this perk (the first listed), by id. */
export const perkTech = (id: PerkId): string => PERKS[id].techs[0];

/**
 * Writes the table onto the tech definitions: the flag, and the line the
 * player reads. Called once, before the techs are registered.
 */
export function applyPerks<T extends { id: string; unlockFlags?: string[]; mechanicalEffect?: string }>(techs: T[]): T[] {
    const byId = new Map(techs.map(t => [t.id, t]));
    const lines = new Map<string, string[]>();
    for (const id of Object.keys(PERKS) as PerkId[]) {
        for (const techId of PERKS[id].techs) {
            const tech = byId.get(techId);
            if (!tech) throw new Error(`[perks] ${id} names a tech that does not exist: ${techId}`);
            const flag = perkFlag(id);
            if (!(tech.unlockFlags ??= []).includes(flag)) tech.unlockFlags.push(flag);
            lines.set(techId, [...(lines.get(techId) ?? []), PERKS[id].text]);
        }
    }
    for (const [techId, text] of lines) byId.get(techId)!.mechanicalEffect = text.join(' ');
    return techs;
}
