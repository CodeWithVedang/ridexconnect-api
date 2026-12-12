// Request rules of the API. The web app keeps a matching copy in src/contracts.ts.
import { z } from 'zod';

export const rideTypes = ['motorcycle', 'bicycle', 'car', 'other'] as const;

export const emailInput = z.object({ email: z.string().trim().toLowerCase().max(254).email() });
export const verifyInput = emailInput.extend({ code: z.string().regex(/^\d{6}$/) });

export const profileInput = z.object({
  displayName: z.string().trim().min(2).max(60),
  username: z.string().trim().toLowerCase().regex(/^[a-z0-9_]{3,30}$/, 'Use 3 to 30 letters, numbers or underscores'),
  homeCity: z.string().trim().min(2).max(80),
  homeRegion: z.string().trim().max(80).optional(),
  preferredRideTypes: z.array(z.enum(rideTypes)).min(1, 'Pick at least one ride type'),
  bio: z.string().trim().max(300).optional(),
});

const opt = (max: number) => z.string().trim().max(max).optional().nullable();
const lat = z.number().min(-90).max(90).nullable().optional();
const lng = z.number().min(-180).max(180).nullable().optional();
const id = z.string().uuid();

export const rideInput = z.object({
  title: z.string().trim().min(3).max(120),
  description: z.string().trim().min(10).max(4000),
  rideType: z.enum(rideTypes),
  visibility: z.enum(['public', 'unlisted', 'community', 'private']),
  joinPolicy: z.enum(['instant', 'approval']),
  startsAt: z.coerce.date(),
  timezone: z.string().max(64).refine((tz) => { try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; } }, 'Unknown timezone'),
  capacity: z.number().int().min(1).max(1000).nullable().optional(),
  area: z.string().trim().min(2).max(80),
  meetingPointName: z.string().trim().min(2).max(160),
  meetingPointLat: lat,
  meetingPointLng: lng,
  meetingPointInstructions: opt(1000),
  destinationName: opt(160),
  destinationLat: lat,
  destinationLng: lng,
  requirements: opt(1000),
  communityId: id.nullable().optional(),
  coverAssetId: id.nullable().optional(),
  locationSharingEnabled: z.boolean().default(false),
});

export const communityInput = z.object({
  name: z.string().trim().min(3).max(80),
  slug: z.string().trim().toLowerCase().regex(/^[a-z0-9-]{3,80}$/, 'Use 3 to 80 letters, numbers or hyphens'),
  description: z.string().trim().max(2000).optional(),
  homeRegion: z.string().trim().max(80).optional(),
  rideTypes: z.array(z.enum(rideTypes)).default([]),
  visibility: z.enum(['public', 'private']),
  coverAssetId: id.nullable().optional(),
});

export const alertKinds = ['emergency', 'fuel', 'wait', 'break', 'breakdown'] as const;
export const alertInput = z.object({
  kind: z.enum(alertKinds),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
});

export const announcementInput = z.object({
  body: z.string().trim().min(2).max(2000),
  linkUrl: z.string().url().max(500).regex(/^https?:\/\//, 'Use an http or https link').optional(),
});

export const reportInput = z.object({
  targetType: z.enum(['user', 'ride', 'community', 'announcement']),
  targetId: id,
  category: z.enum(['harassment', 'unsafe_riding', 'spam', 'impersonation', 'privacy', 'other']),
  description: z.string().trim().min(10).max(2000),
});

export const usernameInput = z.object({ username: z.string().trim().toLowerCase().min(3).max(30) });
export const locationInput = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), accuracy: z.number().min(0).max(100_000).optional() });
