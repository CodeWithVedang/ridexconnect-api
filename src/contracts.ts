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
