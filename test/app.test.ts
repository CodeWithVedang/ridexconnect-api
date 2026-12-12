import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { db, pool } from '../src/db/client';
import * as s from '../src/db/schema';
import { wipe } from './wipe';

const codes = new Map<string, string>();
const app = () => createApp({ sendCode: async (e, c) => void codes.set(e, c) });
let server = app();

async function call(cookie: string, method: string, path: string, body?: unknown) {
  const res = await server.request(`/v1${path}`, { method, headers: { origin: 'http://localhost:5173', 'content-type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: (await res.json()) as any };
}

async function rider(name: string) {
  server = app(); // fresh per-address limiter
  const email = `${name}@example.com`;
  await call('', 'POST', '/auth/request-code', { email });
  const res = await server.request('/v1/auth/verify', { method: 'POST', headers: { origin: 'http://localhost:5173', 'content-type': 'application/json' }, body: JSON.stringify({ email, code: codes.get(email) }) });
  const cookie = res.headers.get('set-cookie')!.split(';')[0];
  const me = await call(cookie, 'PUT', '/me/profile', { displayName: name, username: name, homeCity: 'Ratnagiri', preferredRideTypes: ['motorcycle'] });
  return { cookie, id: me.data.id as string };
}

const rideBody = (over: object = {}) => ({
  title: 'Coast run', description: 'An easy morning ride along the coast.', rideType: 'motorcycle', visibility: 'public', joinPolicy: 'instant',
  startsAt: new Date(Date.now() + 86_400_000).toISOString(), timezone: 'Asia/Kolkata', area: 'Ratnagiri',
  meetingPointName: 'Fuel station, gate 2', meetingPointLat: 16.99412, meetingPointLng: 73.30028, ...over,
});

async function publishedRide(cookie: string, over: object = {}) {
  const made = await call(cookie, 'POST', '/rides', rideBody(over));
  expect(made.status).toBe(201);
  expect((await call(cookie, 'POST', `/rides/${made.data.id}/publish`)).status).toBe(200);
  return made.data.id as string;
}

beforeEach(async () => {
  await wipe();
  codes.clear();
});
afterAll(() => pool.end());

describe('rides', () => {
  it('hides drafts and exact meeting points from people who have not joined', async () => {
    const org = await rider('org'), other = await rider('other');
    const draft = await call(org.cookie, 'POST', '/rides', rideBody());
    expect((await call(other.cookie, 'GET', `/rides/${draft.data.id}`)).status).toBe(404);
    const id = await publishedRide(org.cookie);
    const anon = await call('', 'GET', `/rides/${id}`);
    expect(anon.status).toBe(200);
    expect(anon.data.exact).toBeNull();
    expect(JSON.stringify(anon.data)).not.toContain('gate 2');
    expect((await call('', 'GET', `/rides/${id}/participants`)).status).toBe(401);
    expect((await call(other.cookie, 'GET', `/rides/${id}/participants`)).status).toBe(403);
    await call(other.cookie, 'POST', `/rides/${id}/join`);
    expect((await call(other.cookie, 'GET', `/rides/${id}`)).data.exact.meetingPointName).toContain('gate 2');
  });

  it('never overbooks when riders join at the same time', async () => {
    const org = await rider('org');
    const id = await publishedRide(org.cookie, { capacity: 2 });
    const people = [];
    for (const n of ['r1x', 'r2x', 'r3x', 'r4x', 'r5x']) people.push(await rider(n));
    const results = await Promise.all(people.map((p) => call(p.cookie, 'POST', `/rides/${id}/join`)));
    expect(results.filter((r) => r.status === 200)).toHaveLength(2);
    expect(results.filter((r) => r.status === 409)).toHaveLength(3);
    expect((await call(org.cookie, 'GET', `/rides/${id}`)).data).toMatchObject({ participants: 2, full: true });
  });

  it('runs the approval flow and tells the right people', async () => {
    const org = await rider('org'), a = await rider('asha'), b = await rider('bala');
    const id = await publishedRide(org.cookie, { joinPolicy: 'approval' });
    expect((await call(a.cookie, 'POST', `/rides/${id}/join`)).data.status).toBe('pending');
    expect((await call(a.cookie, 'POST', `/rides/${id}/join`)).status).toBe(409);
    expect((await call(b.cookie, 'POST', `/rides/${id}/participants/${a.id}/approve`)).status).toBe(403);
    expect((await call(org.cookie, 'POST', `/rides/${id}/participants/${a.id}/approve`)).status).toBe(200);
    await call(org.cookie, 'POST', `/rides/${id}/announcements`, { body: 'Bring a rain jacket' });
    await call(org.cookie, 'POST', `/rides/${id}/cancel`);
    const types = (await call(a.cookie, 'GET', '/notifications')).data.items.map((n: any) => n.type);
    expect(types).toEqual(expect.arrayContaining(['join_approved', 'announcement_published', 'ride_cancelled']));
    expect((await call(b.cookie, 'GET', '/notifications')).data.items).toHaveLength(0);
  });

  it('keeps private rides to invited riders and drops access on removal', async () => {
    const org = await rider('org'), a = await rider('asha'), b = await rider('bala');
    const id = await publishedRide(org.cookie, { visibility: 'private' });
    expect((await call(a.cookie, 'GET', `/rides/${id}`)).status).toBe(404);
    expect((await call(a.cookie, 'POST', `/rides/${id}/join`)).status).toBe(404);
    await call(org.cookie, 'POST', `/rides/${id}/invitations`, { username: 'asha' });
    expect((await call(a.cookie, 'POST', `/rides/${id}/join`)).data.status).toBe('accepted');
    expect((await call(b.cookie, 'GET', `/rides/${id}`)).status).toBe(404);
    expect((await call('', 'GET', '/rides')).data.items).toHaveLength(0);
    await call(org.cookie, 'POST', `/rides/${id}/participants/${a.id}/remove`);
    expect((await call(a.cookie, 'GET', `/rides/${id}`)).status).toBe(404);
  });

  it('guards lifecycle and editing', async () => {
    const org = await rider('org'), a = await rider('asha'), b = await rider('bala');
    const id = await publishedRide(org.cookie);
    await call(a.cookie, 'POST', `/rides/${id}/join`);
    await call(b.cookie, 'POST', `/rides/${id}/join`);
    expect((await call(a.cookie, 'PATCH', `/rides/${id}`, rideBody())).status).toBe(403);
    expect((await call(org.cookie, 'PATCH', `/rides/${id}`, rideBody({ capacity: 1 }))).status).toBe(409);
    expect((await call(org.cookie, 'POST', `/rides/${id}/complete`)).status).toBe(409);
    await call(org.cookie, 'POST', `/rides/${id}/start`);
    expect((await call(org.cookie, 'POST', `/rides/${id}/complete`)).status).toBe(200);
    expect((await call(org.cookie, 'POST', `/rides/${id}/cancel`)).status).toBe(409);
    expect((await call(org.cookie, 'POST', `/rides/${id}/participants/${b.id}/no-show`)).status).toBe(200);
    expect((await call(a.cookie, 'GET', '/rides/mine')).data.items[0].status).toBe('completed');
  });

  it('filters discovery', async () => {
    const org = await rider('org');
    await publishedRide(org.cookie);
    await publishedRide(org.cookie, { title: 'Pune cycle loop', area: 'Pune', rideType: 'bicycle', meetingPointLat: 18.52, meetingPointLng: 73.85, capacity: 5 });
    const count = async (q: string) => (await call('', 'GET', `/rides?${q}`)).data.items.length;
    expect(await count('')).toBe(2);
    expect(await count('type=bicycle')).toBe(1);
    expect(await count('search=cycle')).toBe(1);
    expect(await count('search=%25')).toBe(0);
    expect(await count('lat=18.5&lng=73.8&km=50')).toBe(1);
    expect(await count('available=1')).toBe(2);
  });

  it('passes alerts between the riders of a ride on the road', async () => {
    const org = await rider('org'), stranger = await rider('spy');
    const id = await publishedRide(org.cookie);
    expect((await call(org.cookie, 'POST', `/rides/${id}/alerts`, { kind: 'fuel' })).status).toBe(409);
    await call(org.cookie, 'POST', `/rides/${id}/start`);
    expect((await call(stranger.cookie, 'POST', `/rides/${id}/alerts`, { kind: 'emergency' })).status).toBe(403);
    expect((await call(org.cookie, 'POST', `/rides/${id}/alerts`, { kind: 'party' })).status).toBe(400);
    await call(org.cookie, 'POST', `/rides/${id}/alerts`, { kind: 'fuel' });
    const sent = await call(org.cookie, 'POST', `/rides/${id}/alerts`, { kind: 'emergency', lat: 1, lng: 2 });
    expect(sent.data).toMatchObject([{ kind: 'emergency', lat: 1, lng: 2, me: true }]);
    await call(org.cookie, 'DELETE', `/rides/${id}/alerts`);
    expect((await call(org.cookie, 'GET', `/rides/${id}/alerts`)).data).toHaveLength(0);
  });

  it('shares live positions only while the ride is on the road, and only with its riders', async () => {
    const org = await rider('org');
    const id = await publishedRide(org.cookie);
    expect((await call(org.cookie, 'PUT', `/rides/${id}/live`, { lat: 1, lng: 2 })).status).toBe(409);
    await call(org.cookie, 'POST', `/rides/${id}/start`);
    const stranger = await rider('spy');
    expect((await call(org.cookie, 'PUT', `/rides/${id}/live`, { lat: 1, lng: 2 })).status).toBe(200);
    expect((await call(stranger.cookie, 'GET', `/rides/${id}/live`)).status).toBe(403);
    expect((await call(org.cookie, 'GET', `/rides/${id}/live`)).data).toHaveLength(1);
    await call(org.cookie, 'DELETE', `/rides/${id}/live`);
    expect((await call(org.cookie, 'GET', `/rides/${id}/live`)).data).toHaveLength(0);
  });
});

describe('communities', () => {
  it('controls membership, roles and ownership', async () => {
    const owner = await rider('owner'), a = await rider('asha'), b = await rider('bala');
    const { data } = await call(owner.cookie, 'POST', '/communities', { name: 'Rovers', slug: 'rovers', visibility: 'private' });
    const id = data.id;
    expect((await call('', 'GET', '/communities')).data.items).toHaveLength(0);
    expect((await call(a.cookie, 'POST', `/communities/${id}/join`)).data.status).toBe('pending');
    expect((await call(b.cookie, 'POST', `/communities/${id}/members/${a.id}/approve`)).status).toBe(403);
    await call(owner.cookie, 'POST', `/communities/${id}/members/${a.id}/approve`);
    expect((await call(a.cookie, 'POST', '/rides', rideBody({ communityId: id }))).status).toBe(403);
    expect((await call(owner.cookie, 'DELETE', `/communities/${id}/membership`)).status).toBe(409);
    expect((await call(owner.cookie, 'DELETE', '/me')).status).toBe(409);
    await call(owner.cookie, 'POST', `/communities/${id}/members/${a.id}/make-owner`);
    expect((await call(owner.cookie, 'DELETE', `/communities/${id}/membership`)).status).toBe(200);
  });

  it('shows community rides to members only, and admin of one is not admin of another', async () => {
    const one = await rider('one'), two = await rider('two'), a = await rider('asha');
    const c1 = (await call(one.cookie, 'POST', '/communities', { name: 'First', slug: 'first', visibility: 'public' })).data.id;
    const c2 = (await call(two.cookie, 'POST', '/communities', { name: 'Second', slug: 'second', visibility: 'public' })).data.id;
    const id = await publishedRide(one.cookie, { communityId: c1, visibility: 'community' });
    expect((await call(a.cookie, 'GET', `/rides/${id}`)).status).toBe(404);
    await call(a.cookie, 'POST', `/communities/${c1}/join`);
    expect((await call(a.cookie, 'GET', `/rides/${id}`)).status).toBe(200);
    expect((await call(one.cookie, 'PATCH', `/communities/${c2}`, { name: 'Taken', slug: 'taken', visibility: 'public' })).status).toBe(403);
  });
});

describe('safety and privacy', () => {
  it('lets only administrators act on reports', async () => {
    const admin = await rider('admin1'), org = await rider('org'), a = await rider('asha');
    await db.update(s.users).set({ isAdmin: true }).where(eq(s.users.id, admin.id));
    const id = await publishedRide(org.cookie);
    await call(a.cookie, 'POST', '/reports', { targetType: 'ride', targetId: id, category: 'spam', description: 'This looks like spam to me' });
    expect((await call(a.cookie, 'GET', '/admin/reports')).status).toBe(403);
    const [report] = (await call(admin.cookie, 'GET', '/admin/reports')).data;
    await call(admin.cookie, 'POST', `/admin/reports/${report.id}/act`);
    await call(admin.cookie, 'PATCH', `/admin/reports/${report.id}`, { status: 'resolved', resolutionNote: 'Removed' });
    expect((await call('', 'GET', `/rides/${id}`)).status).toBe(404);
    expect((await call(a.cookie, 'GET', '/reports/mine')).data[0].status).toBe('resolved');
    expect((await call(admin.cookie, 'GET', '/admin/audit')).data.length).toBeGreaterThan(1);
  });

  it('keeps profiles private by default and erases an account on request', async () => {
    const a = await rider('asha'), b = await rider('bala');
    expect((await call(b.cookie, 'GET', '/users/asha')).status).toBe(404);
    await call(a.cookie, 'PUT', '/me/privacy', { profileVisibility: 'public', showHistory: false });
    const seen = await call(b.cookie, 'GET', '/users/asha');
    expect(seen.status).toBe(200);
    expect(JSON.stringify(seen.data)).not.toContain('example.com');
    expect((await call(a.cookie, 'DELETE', '/me')).status).toBe(200);
    expect((await call(a.cookie, 'GET', '/me')).status).toBe(401);
    expect((await db.select().from(s.users).where(eq(s.users.id, a.id)))[0].email).not.toContain('asha');
  });

  it('stores photos on Cloudinary when configured, and deletes them with the account', async () => {
    const a = await rider('asha');
    const calls: string[] = [];
    vi.stubEnv('CLOUDINARY_CLOUD_NAME', 'demo');
    vi.stubEnv('CLOUDINARY_API_KEY', 'test-key');
    vi.stubEnv('CLOUDINARY_API_SECRET', 'test-secret');
    vi.stubGlobal('fetch', async (url: string) => { calls.push(url); return new Response('{}'); });
    try {
      const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);
      const res = await server.request('/v1/media', { method: 'POST', headers: { origin: 'http://localhost:5173', cookie: a.cookie, 'content-type': 'image/png' }, body: png });
      expect(res.status).toBe(201);
      const { id } = (await res.json()) as { id: string };
      const shown = await server.request(`/v1/media/${id}`);
      expect(shown.status).toBe(302);
      expect(shown.headers.get('location')).toBe(`https://res.cloudinary.com/demo/image/upload/ridexconnect/${id}`);
      expect((await call(a.cookie, 'DELETE', '/me')).status).toBe(200);
      expect(calls).toEqual(['https://api.cloudinary.com/v1_1/demo/image/upload', 'https://api.cloudinary.com/v1_1/demo/image/destroy']);
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });

  it('accepts only real images', async () => {
    const a = await rider('asha');
    const upload = (data: Buffer) => server.request('/v1/media', { method: 'POST', headers: { origin: 'http://localhost:5173', cookie: a.cookie, 'content-type': 'image/png' }, body: new Uint8Array(data) });
    expect((await upload(Buffer.from('<svg onload=alert(1)>'))).status).toBe(400);
    const ok = await upload(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]));
    expect(ok.status).toBe(201);
    expect((await upload(Buffer.alloc(1024 * 1024 + 1))).status).toBe(413);
  });
});
