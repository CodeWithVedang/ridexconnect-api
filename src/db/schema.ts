import { sql } from 'drizzle-orm';
import { boolean, char, customType, datetime, double, index, int, json, mysqlEnum, mysqlTable, text, unique, varchar } from 'drizzle-orm/mysql-core';

// All timestamps are UTC.
const uuid = (name: string) => char(name, { length: 36 });
const id = () => uuid('id').primaryKey().$defaultFn(() => crypto.randomUUID());
const at = (name: string) => datetime(name, { mode: 'date', fsp: 3 });
const createdAt = () => at('created_at').notNull().default(sql`CURRENT_TIMESTAMP(3)`);
const updatedAt = () => at('updated_at').notNull().default(sql`CURRENT_TIMESTAMP(3)`).$onUpdate(() => new Date());

const blob = customType<{ data: Buffer }>({ dataType: () => 'mediumblob' });
const visibility = ['public', 'unlisted', 'community', 'private'] as const;

export const users = mysqlTable('users', {
  id: id(),
  email: varchar('email', { length: 254 }).notNull().unique(),
  emailVerifiedAt: at('email_verified_at'),
  status: mysqlEnum('status', ['active', 'restricted', 'deleted']).notNull().default('active'),
  isAdmin: boolean('is_admin').notNull().default(false),
  // notification groups the user switched off
  mutedNotifications: json('muted_notifications').$type<string[]>(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const mediaAssets = mysqlTable('media_assets', {
  id: id(),
  ownerUserId: uuid('owner_user_id').notNull().references(() => users.id),
  data: blob('data').notNull(),
  mimeType: varchar('mime_type', { length: 100 }).notNull(),
  sizeBytes: int('size_bytes').notNull(),
  width: int('width'),
  height: int('height'),
  createdAt: createdAt(),
  deletedAt: at('deleted_at'),
});

export const userProfiles = mysqlTable('user_profiles', {
  userId: uuid('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  username: varchar('username', { length: 30 }).notNull().unique(),
  displayName: varchar('display_name', { length: 60 }).notNull(),
  bio: varchar('bio', { length: 300 }),
  avatarAssetId: uuid('avatar_asset_id').references(() => mediaAssets.id),
  homeCity: varchar('home_city', { length: 80 }).notNull(),
  homeRegion: varchar('home_region', { length: 80 }),
  countryCode: char('country_code', { length: 2 }),
  preferredRideTypes: json('preferred_ride_types').$type<string[]>().notNull(),
  profileVisibility: mysqlEnum('profile_visibility', ['public', 'private']).notNull().default('private'),
  showHistory: boolean('show_history').notNull().default(false),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const authOtps = mysqlTable('auth_otps', {
  id: id(),
  email: varchar('email', { length: 254 }).notNull(),
  otpHash: char('otp_hash', { length: 64 }).notNull(),
  purpose: mysqlEnum('purpose', ['sign_in']).notNull().default('sign_in'),
  expiresAt: at('expires_at').notNull(),
  consumedAt: at('consumed_at'),
  attemptCount: int('attempt_count').notNull().default(0),
  createdAt: createdAt(),
}, (t) => [index('auth_otps_email_created_idx').on(t.email, t.createdAt)]);

export const sessions = mysqlTable('sessions', {
  id: id(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  sessionTokenHash: char('session_token_hash', { length: 64 }).notNull().unique(),
  expiresAt: at('expires_at').notNull(),
  revokedAt: at('revoked_at'),
  createdAt: createdAt(),
  lastSeenAt: at('last_seen_at'),
});

export const communities = mysqlTable('communities', {
  id: id(),
  ownerUserId: uuid('owner_user_id').notNull().references(() => users.id),
  name: varchar('name', { length: 80 }).notNull(),
  slug: varchar('slug', { length: 80 }).notNull().unique(),
  description: text('description'),
  coverAssetId: uuid('cover_asset_id').references(() => mediaAssets.id),
  homeRegion: varchar('home_region', { length: 80 }),
  rideTypes: json('ride_types').$type<string[]>(),
  visibility: mysqlEnum('visibility', ['public', 'private']).notNull().default('public'),
  status: mysqlEnum('status', ['active', 'restricted', 'deleted']).notNull().default('active'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const communityMembers = mysqlTable('community_members', {
  id: id(),
  communityId: uuid('community_id').notNull().references(() => communities.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  role: mysqlEnum('role', ['owner', 'admin', 'member']).notNull().default('member'),
  status: mysqlEnum('status', ['invited', 'pending', 'accepted', 'rejected', 'left', 'removed']).notNull().default('pending'),
  joinedAt: at('joined_at'),
}, (t) => [unique('community_members_unique').on(t.communityId, t.userId)]);

export const rides = mysqlTable('rides', {
  id: id(),
  organiserUserId: uuid('organiser_user_id').notNull().references(() => users.id),
  communityId: uuid('community_id').references(() => communities.id),
  title: varchar('title', { length: 120 }).notNull(),
  description: text('description').notNull(),
  rideType: varchar('ride_type', { length: 40 }).notNull(),
  // "full" is not stored: it is derived from capacity and accepted members
  status: mysqlEnum('status', ['draft', 'published', 'in_progress', 'completed', 'cancelled']).notNull().default('draft'),
  visibility: mysqlEnum('visibility', visibility).notNull().default('private'),
  joinPolicy: mysqlEnum('join_policy', ['instant', 'approval']).notNull().default('approval'),
  startsAt: at('starts_at').notNull(),
  endsAt: at('ends_at'),
  timezone: varchar('timezone', { length: 64 }).notNull(),
  capacity: int('capacity'),
  // broad location, safe to show to anyone
  area: varchar('area', { length: 80 }).notNull(),
  meetingPointName: varchar('meeting_point_name', { length: 160 }).notNull(),
  meetingPointLat: double('meeting_point_lat'),
  meetingPointLng: double('meeting_point_lng'),
  meetingPointInstructions: text('meeting_point_instructions'),
  destinationName: varchar('destination_name', { length: 160 }),
  destinationLat: double('destination_lat'),
  destinationLng: double('destination_lng'),
  routeGeometry: json('route_geometry'),
  routeDistanceM: int('route_distance_m'),
  estimatedDurationS: int('estimated_duration_s'),
  coverAssetId: uuid('cover_asset_id').references(() => mediaAssets.id),
  requirements: text('requirements'),
  locationSharingEnabled: boolean('location_sharing_enabled').notNull().default(false),
  publishedAt: at('published_at'),
  cancelledAt: at('cancelled_at'),
  completedAt: at('completed_at'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index('rides_discovery_idx').on(t.visibility, t.status, t.startsAt)]);

export const rideMembers = mysqlTable('ride_members', {
  id: id(),
  rideId: uuid('ride_id').notNull().references(() => rides.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  role: mysqlEnum('role', ['organiser', 'rider']).notNull().default('rider'),
  status: mysqlEnum('status', ['pending', 'accepted', 'rejected', 'withdrawn', 'left', 'removed', 'attended', 'no_show']).notNull().default('pending'),
  requestedAt: createdAt(),
  decidedAt: at('decided_at'),
  decidedByUserId: uuid('decided_by_user_id').references(() => users.id),
  joinedAt: at('joined_at'),
  leftAt: at('left_at'),
}, (t) => [unique('ride_members_unique').on(t.rideId, t.userId)]);

export const rideInvitations = mysqlTable('ride_invitations', {
  id: id(),
  rideId: uuid('ride_id').notNull().references(() => rides.id, { onDelete: 'cascade' }),
  invitedByUserId: uuid('invited_by_user_id').notNull().references(() => users.id),
  invitedUserId: uuid('invited_user_id').references(() => users.id),
  inviteTokenHash: char('invite_token_hash', { length: 64 }),
  status: mysqlEnum('status', ['pending', 'accepted', 'declined', 'revoked']).notNull().default('pending'),
  expiresAt: at('expires_at').notNull(),
  createdAt: createdAt(),
});

export const rideAnnouncements = mysqlTable('ride_announcements', {
  id: id(),
  rideId: uuid('ride_id').notNull().references(() => rides.id, { onDelete: 'cascade' }),
  authorUserId: uuid('author_user_id').notNull().references(() => users.id),
  body: text('body').notNull(),
  linkUrl: varchar('link_url', { length: 500 }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  deletedAt: at('deleted_at'),
});

export const notifications = mysqlTable('notifications', {
  id: id(),
  recipientUserId: uuid('recipient_user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  type: varchar('type', { length: 60 }).notNull(),
  resourceType: varchar('resource_type', { length: 40 }).notNull(),
  resourceId: uuid('resource_id').notNull(),
  payload: json('payload'),
  readAt: at('read_at'),
  createdAt: createdAt(),
}, (t) => [index('notifications_recipient_idx').on(t.recipientUserId, t.createdAt)]);

export const reports = mysqlTable('reports', {
  id: id(),
  reporterUserId: uuid('reporter_user_id').notNull().references(() => users.id),
  targetType: mysqlEnum('target_type', ['user', 'ride', 'community', 'announcement']).notNull(),
  targetId: uuid('target_id').notNull(),
  category: varchar('category', { length: 40 }).notNull(),
  description: text('description').notNull(),
  status: mysqlEnum('status', ['open', 'reviewing', 'resolved', 'dismissed']).notNull().default('open'),
  assignedAdminUserId: uuid('assigned_admin_user_id').references(() => users.id),
  resolutionNote: text('resolution_note'),
  createdAt: createdAt(),
  resolvedAt: at('resolved_at'),
});

export const auditLogs = mysqlTable('audit_logs', {
  id: id(),
  actorUserId: uuid('actor_user_id').references(() => users.id),
  action: varchar('action', { length: 80 }).notNull(),
  resourceType: varchar('resource_type', { length: 40 }).notNull(),
  resourceId: uuid('resource_id'),
  metadata: json('metadata'),
  createdAt: createdAt(),
});

export const events = mysqlTable('analytics_events', {
  id: id(),
  name: varchar('name', { length: 60 }).notNull(),
  userId: uuid('user_id'),
  resourceId: uuid('resource_id'),
  occurredAt: createdAt(),
}, (t) => [index('analytics_events_name_idx').on(t.name, t.occurredAt)]);
