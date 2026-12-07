import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Partner portal routes are only for users with an active `supplier_profiles` row.
 * Travelers use the main site + `consumer_profiles`; they must not see the supplier shell.
 * An archived row is a closed partner account, not a missing one — callers must not
 * recreate it with an upsert.
 */

export type SupplierProfileAccess = 'active' | 'archived' | 'missing' | 'unknown';

export function classifySupplierProfileAccess(
  row: { archived_at?: string | null } | null,
  hadError: boolean
): SupplierProfileAccess {
  if (hadError) return 'unknown';
  if (!row) return 'missing';
  if (row.archived_at) return 'archived';
  return 'active';
}

export async function supplierProfileAccess(
  client: SupabaseClient,
  userId: string
): Promise<SupplierProfileAccess> {
  const { data, error } = await client
    .from('supplier_profiles')
    .select('id, archived_at')
    .eq('id', userId)
    .maybeSingle();
  return classifySupplierProfileAccess(
    data as { archived_at?: string | null } | null,
    Boolean(error)
  );
}

/**
 * @returns `true` for an active supplier row, `false` when missing or archived,
 * `null` on error (do not treat a transport failure as “no profile”).
 */
export async function userHasSupplierProfile(client: SupabaseClient, userId: string): Promise<boolean | null> {
  const access = await supplierProfileAccess(client, userId);
  if (access === 'unknown') return null;
  return access === 'active';
}

/**
 * Phase 1201: true when this JWT is on a supplier_team_members row (owner or invited teammate).
 * RLS (014) allows members to SELECT their supplier's team rows.
 */
export async function userIsSupplierTeamMember(
  client: SupabaseClient,
  userId: string
): Promise<boolean | null> {
  const { data, error } = await client
    .from('supplier_team_members')
    .select('supplier_id')
    .eq('user_id', userId)
    .limit(1)
    .maybeSingle();
  if (error) return null;
  return data != null;
}

/**
 * Phase 1201: partner shell access — own supplier_profiles OR team membership on an owner account.
 * Do not invent a supplier_profiles row for team-only JWTs (that would fork a second supplier).
 */
export async function userCanAccessPartnerPortal(
  client: SupabaseClient,
  userId: string
): Promise<boolean | null> {
  const access = await supplierProfileAccess(client, userId);
  if (access === 'active') return true;
  if (access === 'unknown') return null;
  // A closed supplier row must not fall through to team membership or a new profile.
  if (access === 'archived') return false;
  return userIsSupplierTeamMember(client, userId);
}

/** True if this user already has at least one listing as supplier (RLS: own rows). Used to repair a missing `supplier_profiles` row. */
export async function supplierOwnsAnyListing(client: SupabaseClient, userId: string): Promise<boolean | null> {
  const { data, error } = await client.from('listings').select('id').eq('supplier_id', userId).limit(1).maybeSingle();
  if (error) return null;
  return data != null;
}
