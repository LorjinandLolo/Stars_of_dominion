'use client';

// components/construction/WorldSwitcher.tsx
// The Planet Screen's bar for moving between your worlds: Previous and Next walk
// them system by system, and All worlds opens the whole empire as a list, so a
// world in another system is one click away.

import React, { useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronLeft, ChevronRight, Globe, Hammer, Star } from 'lucide-react';

export interface WorldGroup {
    systemId: string;
    systemName: string;
    worlds: any[];
}

/** Your worlds by system, the capital's system first, then by name. */
export function groupWorlds(worlds: any[], systems: any[]): WorldGroup[] {
    const groups = new Map<string, WorldGroup>();
    for (const p of worlds) {
        const systemId = String(p.systemId);
        const group: WorldGroup = groups.get(systemId)
            ?? { systemId, systemName: systems.find(s => s.id === systemId)?.name ?? 'Unknown system', worlds: [] };
        group.worlds.push(p);
        groups.set(systemId, group);
    }
    const isCapital = (p: any) => p.planetType === 'capital';
    for (const group of groups.values()) {
        group.worlds.sort((a, b) => Number(isCapital(b)) - Number(isCapital(a)) || String(a.name).localeCompare(String(b.name)));
    }
    return [...groups.values()].sort((a, b) =>
        Number(b.worlds.some(isCapital)) - Number(a.worlds.some(isCapital)) || a.systemName.localeCompare(b.systemName));
}

function WorldRow({ world, current, onPick }: { world: any; current: boolean; onPick: () => void }) {
    const trouble = world.siege ? 'Under siege' : (world.unrest ?? 0) > 50 ? 'Unrest' : null;
    const building = (world.buildQueue ?? []).length;
    return (
        <button onClick={onPick} aria-current={current ? 'true' : undefined}
            className={`w-full flex items-center gap-2 px-3 py-2 min-h-[40px] rounded-lg text-left text-xs transition-colors ${current ? 'bg-sky-500/20 border border-sky-500/50' : 'border border-transparent hover:bg-slate-800'}`}>
            {world.planetType === 'capital'
                ? <Star className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                : <Globe className="w-3.5 h-3.5 text-slate-500 shrink-0" />}
            <span className="flex-1 min-w-0 truncate font-semibold text-slate-100">{world.name}</span>
            {trouble && <span className="flex items-center gap-1 text-[10px] text-red-300 shrink-0"><AlertTriangle className="w-3 h-3" />{trouble}</span>}
            {building > 0 && <span className="flex items-center gap-1 text-[10px] text-cyan-300 shrink-0"><Hammer className="w-3 h-3" />{building}</span>}
            <span className="font-mono text-[10px] text-slate-400 shrink-0">{Math.round(world.population ?? 0)}M</span>
        </button>
    );
}

export default function WorldSwitcher({ groups, planetId, onPick }: { groups: WorldGroup[]; planetId: string; onPick: (id: string) => void }) {
    const [open, setOpen] = useState(false);
    const flat = groups.flatMap(g => g.worlds);
    const index = flat.findIndex(p => p.id === planetId);
    if (flat.length < 2 || index < 0) return null;

    const step = (delta: number) => onPick(flat[(index + delta + flat.length) % flat.length].id);
    const here = groups.find(g => g.worlds.some(p => p.id === planetId));
    const stepClass = 'flex items-center gap-1 px-3 min-h-[40px] rounded-lg border border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/25 text-xs font-semibold text-sky-200';

    return (
        <div className="relative shrink-0 flex items-center gap-2 px-4 py-2 border-b border-slate-800 bg-slate-950/70">
            <button onClick={() => step(-1)} title={`Previous: ${flat[(index - 1 + flat.length) % flat.length].name}`} className={stepClass}>
                <ChevronLeft className="w-4 h-4" /> <span className="hidden sm:inline">Previous</span>
            </button>
            <div className="flex-1 min-w-0 text-center text-xs text-slate-300 truncate">
                World <span className="font-mono font-bold text-white">{index + 1}</span> of {flat.length}
                {groups.length > 1 && <span className="text-slate-500"> · {here?.systemName} · {groups.length} systems</span>}
            </div>
            <button onClick={() => step(1)} title={`Next: ${flat[(index + 1) % flat.length].name}`} className={stepClass}>
                <span className="hidden sm:inline">Next</span> <ChevronRight className="w-4 h-4" />
            </button>
            <button onClick={() => setOpen(o => !o)} aria-expanded={open} className={stepClass}>
                All worlds <ChevronDown className={`w-4 h-4 transition-transform ${open ? 'rotate-180' : ''}`} />
            </button>

            {open && (
                <div className="absolute z-20 top-full right-4 left-4 sm:left-auto sm:w-96 max-h-[55vh] overflow-y-auto custom-scrollbar p-2 rounded-xl border border-slate-700 bg-slate-950 shadow-2xl shadow-black/60">
                    {groups.map(group => (
                        <div key={group.systemId} className="mb-2 last:mb-0">
                            <div className="px-3 py-1 text-[10px] font-bold tracking-widest uppercase text-slate-500">{group.systemName}</div>
                            {group.worlds.map(world => (
                                <WorldRow key={world.id} world={world} current={world.id === planetId}
                                    onPick={() => { onPick(world.id); setOpen(false); }} />
                            ))}
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}
