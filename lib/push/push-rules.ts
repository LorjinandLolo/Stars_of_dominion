// lib/push/push-rules.ts
// The pure half of push alerts: which endpoints we will ever send to, and which
// notes are worth waking a phone for. No database, no network, so the probe can
// run it directly (scripts/push-probe.ts).

import type { GameNotification } from '../time/time-types';

/**
 * The browsers' own push services. The server POSTs to whatever endpoint a
 * client registers, so without this list any signed-in player could point the
 * worker at an address on the home network.
 */
const PUSH_HOSTS = [
    /^fcm\.googleapis\.com$/,
    /^web\.push\.apple\.com$/,
    /^([a-z0-9-]+\.)*push\.services\.mozilla\.com$/,
    /^([a-z0-9-]+\.)*notify\.windows\.com$/,
];

const MAX_ENDPOINT = 1024;
const MAX_KEY = 256;

export function isPushEndpoint(endpoint: unknown): endpoint is string {
    if (typeof endpoint !== 'string' || endpoint.length > MAX_ENDPOINT) return false;
    try {
        const url = new URL(endpoint);
        return url.protocol === 'https:' && !url.port && PUSH_HOSTS.some(host => host.test(url.hostname));
    } catch {
        return false;
    }
}

export function isPushKey(key: unknown): key is string {
    return typeof key === 'string' && key.length > 0 && key.length <= MAX_KEY && /^[A-Za-z0-9_-]+=*$/.test(key);
}

/** A phone buzzes for urgent news only. Everything else waits in the feed. */
export function wakesPhone(note: GameNotification): boolean {
    return note.priority === 'urgent';
}

export interface PushPayload {
    title: string;
    body: string;
    tag: string;
    url: string;
}

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** One buzz however much went wrong: several reports become a count. */
export function alertFor(factionId: string, notes: GameNotification[]): PushPayload {
    const [first] = notes;
    return {
        title: clip(notes.length > 1 ? `${notes.length} urgent reports` : first.title, 80),
        body: clip(first.body, 180),
        tag: `alert-${factionId}`,
        url: '/',
    };
}
