// app/api/push/route.ts
// Stars of Dominion — Push Alert Subscriptions
// GET hands the client the public key (null = alerts are not set up on this
// server, and the toggle stays hidden). POST and DELETE add and remove this
// device. Identity comes from the session cookie.

import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { resolveCallerFaction } from '@/lib/multiplayer/caller-faction';
import { isPushEndpoint, isPushKey } from '@/lib/push/push-rules';

export const dynamic = 'force-dynamic';

export async function GET() {
    return NextResponse.json({ publicKey: process.env.VAPID_PUBLIC_KEY || null });
}

export async function POST(req: NextRequest) {
    const { userId } = await resolveCallerFaction(req);
    if (!userId) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 });

    const body = await req.json().catch(() => null);
    const endpoint = body?.endpoint;
    const p256dh = body?.keys?.p256dh;
    const auth = body?.keys?.auth;
    if (!isPushEndpoint(endpoint) || !isPushKey(p256dh) || !isPushKey(auth)) {
        return NextResponse.json({ error: 'Not a push subscription.' }, { status: 400 });
    }

    // Same endpoint, new user: a shared phone that changed accounts.
    await prisma.pushSubscription.upsert({
        where: { endpoint },
        create: { userId, endpoint, p256dh, auth },
        update: { userId, p256dh, auth },
    });
    return NextResponse.json({ ok: true });
}

export async function DELETE(req: NextRequest) {
    const { userId } = await resolveCallerFaction(req);
    if (!userId) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 });

    const body = await req.json().catch(() => null);
    if (typeof body?.endpoint !== 'string') {
        return NextResponse.json({ error: 'No endpoint.' }, { status: 400 });
    }
    await prisma.pushSubscription.deleteMany({ where: { userId, endpoint: body.endpoint } });
    return NextResponse.json({ ok: true });
}
