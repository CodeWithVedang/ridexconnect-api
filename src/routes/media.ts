import { and, count, eq, gt, isNull } from 'drizzle-orm';
import { Hono } from 'hono';
import { db } from '../db/client';
import { mediaAssets } from '../db/schema';
import { cloudinaryOn, cloudinaryUrl, uploadImage } from '../lib/cloudinary';
import { ApiError, requireUser, uuidParam, type Auth } from '../lib/http';

export const MAX_IMAGE = 1024 * 1024;

/** Trust the file's own bytes, not the content type the client claims. */
function sniff(b: Buffer) {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

// An empty data column means the image is on Cloudinary.
export const mediaRoutes = new Hono<Auth>()
  .post('/', requireUser, async (c) => {
    const data = Buffer.from(await c.req.arrayBuffer());
    if (data.length > MAX_IMAGE) throw new ApiError(413, 'too_large', 'Images must be under 1 MB');
    const mimeType = sniff(data);
    if (!mimeType) throw new ApiError(400, 'invalid_input', 'Use a JPG, PNG or WebP image');
    const [today] = await db.select({ n: count() }).from(mediaAssets).where(and(eq(mediaAssets.ownerUserId, c.get('userId')), gt(mediaAssets.createdAt, new Date(Date.now() - 86_400_000))));
    if (today.n >= 20) throw new ApiError(429, 'too_many_requests', 'Upload limit reached for today');
    const id = crypto.randomUUID();
    const remote = cloudinaryOn();
    if (remote) await uploadImage(id, data, mimeType);
    await db.insert(mediaAssets).values({ id, ownerUserId: c.get('userId'), data: remote ? Buffer.alloc(0) : data, mimeType, sizeBytes: data.length });
    return c.json({ id }, 201);
  })
  // ids are random and unguessable
  .get('/:id', async (c) => {
    const [a] = await db.select().from(mediaAssets).where(and(eq(mediaAssets.id, uuidParam(c)), isNull(mediaAssets.deletedAt)));
    if (!a) throw new ApiError(404, 'not_found', 'Image not found');
    if (!a.data.length && cloudinaryOn()) return c.redirect(cloudinaryUrl(a.id), 302);
    c.header('content-type', a.mimeType);
    c.header('cache-control', 'private, max-age=86400');
    c.header('cross-origin-resource-policy', 'same-site');
    return c.body(new Uint8Array(a.data));
  });
