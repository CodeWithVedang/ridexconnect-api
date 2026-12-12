import { createHash } from 'node:crypto';

/** Photo storage on Cloudinary. Used when all three settings are present; otherwise photos stay in the database. */
function settings() {
  // values pasted into a hosting dashboard often carry spaces or quotes
  const read = (name: string) => process.env[name]?.trim().replace(/^["']|["']$/g, '');
  const [cloud, key, secret] = [read('CLOUDINARY_CLOUD_NAME'), read('CLOUDINARY_API_KEY'), read('CLOUDINARY_API_SECRET')];
  return cloud && key && secret ? { cloud, key, secret } : null;
}

export const cloudinaryOn = () => settings() !== null;
const publicId = (id: string) => `ridexconnect/${id}`;
export const cloudinaryUrl = (id: string) => `https://res.cloudinary.com/${settings()!.cloud}/image/upload/${publicId(id)}`;

async function signedPost(action: 'upload' | 'destroy', params: Record<string, string>, file?: Blob) {
  const s = settings();
  if (!s) throw new Error('Cloudinary is not configured');
  const signed: Record<string, string> = { ...params, timestamp: String(Math.floor(Date.now() / 1000)) };
  const toSign = Object.keys(signed).sort().map((k) => `${k}=${signed[k]}`).join('&');
  const form = new FormData();
  for (const [k, v] of Object.entries(signed)) form.set(k, v);
  form.set('api_key', s.key);
  form.set('signature', createHash('sha1').update(toSign + s.secret).digest('hex'));
  if (file) form.set('file', file);
  const res = await fetch(`https://api.cloudinary.com/v1_1/${s.cloud}/image/${action}`, { method: 'POST', body: form });
  if (!res.ok) {
    // Cloudinary's reason ("Invalid Signature", "cloud_name mismatch") goes to the server log only
    const reason = ((await res.json().catch(() => null)) as { error?: { message?: string } } | null)?.error?.message;
    throw new Error(`Image host returned ${res.status}: ${reason ?? res.headers.get('x-cld-error') ?? 'no reason given'}`);
  }
}

export const uploadImage = (id: string, data: Buffer, mimeType: string) =>
  signedPost('upload', { public_id: publicId(id) }, new Blob([new Uint8Array(data)], { type: mimeType }));
/** invalidate also clears the copies cached around the world */
export const deleteImage = (id: string) => signedPost('destroy', { invalidate: 'true', public_id: publicId(id) });
