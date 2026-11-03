// lib/push/push-alerts.ts
// Worker side of push alerts: urgent notes go to the phones of the players who
// rule the faction. Runs in the game loop, and never holds it up or breaks it:
// the loop does not await this, and with no VAPID keys set it does nothing.

import webpush from 'web-push';
import { prisma } from '../db';
import type { GameNotification } from '../time/time-types';
import { alertFor, wakesPhone } from './push-rules';

/** At most one buzz per empire in this long; the rest are held and counted. */
const MIN_GAP_MS = 5 * 60_000;
const SEND_TIMEOUT_MS = 10_000;
/** A push service that is gone drops nothing important: alerts are also in the feed. */
const ALERT_TTL_SECONDS = 6 * 60 * 60;

const held = new Map<string, GameNotification[]>();
const lastSent = new Map<string, number>();

let configured: boolean | null = null;

function ready(): boolean {
    if (configured !== null) return configured;
    const publicKey = process.env.VAPID_PUBLIC_KEY;
    const privateKey = process.env.VAPID_PRIVATE_KEY;
    configured = !!publicKey && !!privateKey;
    if (configured) {
        webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'https://starsofdominion.com', publicKey!, privateKey!);
    }
    return configured;
}

/** @param notes this loop's drained notes, @param allFactions targets of an 'all' broadcast */
export async function sendPushAlerts(notes: GameNotification[], allFactions: string[]): Promise<void> {
    if (!ready()) return;

    for (const note of notes) {
        if (!wakesPhone(note)) continue;
        for (const factionId of note.factionId === 'all' ? allFactions : [note.factionId]) {
            const queue = held.get(factionId) ?? [];
            queue.push(note);
            held.set(factionId, queue);
        }
    }

    const now = Date.now();
    const due = [...held.keys()].filter(id => now - (lastSent.get(id) ?? 0) >= MIN_GAP_MS);
    if (!due.length) return;

    const rulers = await prisma.playerProfile.findMany({
        where: { factionId: { in: due } },
        select: { userId: true, factionId: true },
    });
    const ruled = new Set(rulers.map(r => r.factionId));
    for (const id of due) if (!ruled.has(id)) held.delete(id); // AI empires

    await Promise.all(rulers.map(async ({ userId, factionId }) => {
        const queue = held.get(factionId);
        if (!queue?.length) return;
        held.delete(factionId);
        lastSent.set(factionId, now);
        const payload = JSON.stringify(alertFor(factionId, queue));
        const phones = await prisma.pushSubscription.findMany({ where: { userId } });
        await Promise.all(phones.map(phone => sendTo(phone, payload)));
    }));
}

async function sendTo(phone: { id: string; endpoint: string; p256dh: string; auth: string }, payload: string) {
    try {
        await webpush.sendNotification(
            { endpoint: phone.endpoint, keys: { p256dh: phone.p256dh, auth: phone.auth } },
            payload,
            { TTL: ALERT_TTL_SECONDS, timeout: SEND_TIMEOUT_MS },
        );
    } catch (e: any) {
        // 404/410: the player uninstalled or turned alerts off at the OS level.
        if (e?.statusCode === 404 || e?.statusCode === 410) {
            await prisma.pushSubscription.delete({ where: { id: phone.id } }).catch(() => undefined);
        } else {
            console.error('[Push] send failed:', e?.statusCode ?? e?.message);
        }
    }
}
