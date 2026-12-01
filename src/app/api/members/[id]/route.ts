import { NextRequest, NextResponse } from 'next/server';
import { requireStaff, getAdminClient } from '@/lib/auth/server';
import {
  MemberFieldError,
  assertIdsBelongToChurch,
  isUuid,
  parseMemberFields,
  getValidMemberIds,
  type ParsedMemberFields,
} from '@/lib/members/validation';

/**
 * The two embeds name their foreign key explicitly and must keep doing so.
 * `member_skills` holds TWO references to `members` -- the owner
 * (`member_id`) and the designated stand-in (`fallback_member_id`) -- so an
 * unqualified `member_skills(...)` embed makes PostgREST reject the whole query
 * with PGRST201, which surfaces as an empty member list rather than an error the
 * caller can act on. Shared with GET /api/members; keep the two in step.
 */
const MEMBER_SELECT =
  '*, roles:member_roles!member_roles_member_id_fkey(*, role:roles(*)), ' +
  'skills:member_skills!member_skills_member_id_fkey(*, instrument:instruments(*))';

interface PriorRole {
  role_id: string;
  skill_level?: string;
  is_preferred?: boolean;
}

interface PriorSkill {
  instrument_id: string;
  skill_level?: string;
  is_primary?: boolean;
  fallback_member_id?: string | null;
}

/**
 * Apply only the relation changes needed to reach `roleIds` / `instrumentIds`.
 * Existing rows are left untouched; new rows use database defaults unless a
 * snapshot is being restored after a failed update. The caller snapshots the
 * prior rows so the parent and child changes can be restored if a later write
 * fails.
 */
async function replaceChildren(
  admin: ReturnType<typeof getAdminClient>,
  memberId: string,
  roleIds: string[],
  instrumentIds: string[],
  roleMeta: Map<string, PriorRole>,
  skillMeta: Map<string, PriorSkill>,
  churchId: string,
): Promise<{ rolesError: unknown; skillsError: unknown }> {
  const [{ data: currentRoles, error: readRolesError }, { data: currentSkills, error: readSkillsError }] = await Promise.all([
    admin.from('member_roles').select('role_id').eq('member_id', memberId),
    admin.from('member_skills').select('instrument_id').eq('member_id', memberId),
  ]);
  if (readRolesError) return { rolesError: readRolesError, skillsError: null };
  if (readSkillsError) return { rolesError: null, skillsError: readSkillsError };

  const currentRoleIds = new Set(((currentRoles ?? []) as { role_id: string }[]).map((row) => row.role_id));
  const desiredRoleIds = new Set(roleIds);
  const rolesToAdd = roleIds.filter((roleId) => !currentRoleIds.has(roleId));
  const rolesToRemove = [...currentRoleIds].filter((roleId) => !desiredRoleIds.has(roleId));
  if (rolesToAdd.length > 0) {
    const { error } = await admin
      .from('member_roles')
      .insert(
        rolesToAdd.map((roleId) => {
          const prior = roleMeta.get(roleId);
          return {
            member_id: memberId,
            role_id: roleId,
            skill_level: prior?.skill_level ?? 'intermediate',
            is_preferred: prior?.is_preferred ?? false,
          };
        }),
      );
    if (error) return { rolesError: error, skillsError: null };
  }
  if (rolesToRemove.length > 0) {
    const { error } = await admin
      .from('member_roles')
      .delete()
      .eq('member_id', memberId)
      .in('role_id', rolesToRemove);
    if (error) return { rolesError: error, skillsError: null };
  }

  const currentInstrumentIds = new Set(((currentSkills ?? []) as { instrument_id: string }[]).map((row) => row.instrument_id));
  const desiredInstrumentIds = new Set(instrumentIds);
  const instrumentsToAdd = instrumentIds.filter((instrumentId) => !currentInstrumentIds.has(instrumentId));
  const instrumentsToRemove = [...currentInstrumentIds].filter((instrumentId) => !desiredInstrumentIds.has(instrumentId));
  if (instrumentsToAdd.length > 0) {
    const fallbackIds = instrumentsToAdd
      .map((instrumentId) => skillMeta.get(instrumentId)?.fallback_member_id)
      .filter((value): value is string => typeof value === 'string');
    const validFallbackIds = await getValidMemberIds(admin, churchId, fallbackIds);

    const { error } = await admin
      .from('member_skills')
      .insert(
        instrumentsToAdd.map((instrumentId) => {
          const prior = skillMeta.get(instrumentId);
          const fallback = prior?.fallback_member_id;
          return {
            member_id: memberId,
            instrument_id: instrumentId,
            skill_level: prior?.skill_level ?? 'intermediate',
            is_primary: prior?.is_primary ?? true,
            fallback_member_id:
              typeof fallback === 'string' && validFallbackIds.has(fallback) ? fallback : null,
          };
        }),
      );
    if (error) return { rolesError: null, skillsError: error };
  }
  if (instrumentsToRemove.length > 0) {
    const { error } = await admin
      .from('member_skills')
      .delete()
      .eq('member_id', memberId)
      .in('instrument_id', instrumentsToRemove);
    if (error) return { rolesError: null, skillsError: error };
  }

  return { rolesError: null, skillsError: null };
}

export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireStaff(request);
  if (auth instanceof Response) return auth;

  const { id: memberId } = await context.params;
  if (!isUuid(memberId)) {
    return NextResponse.json({ error: 'That member could not be found.' }, { status: 404 });
  }

  let fields: ParsedMemberFields;
  try {
    const body = (await request.json()) as Record<string, unknown>;
    fields = parseMemberFields(body);
  } catch (error) {
    if (error instanceof MemberFieldError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: 'The request body must be valid JSON.' }, { status: 400 });
  }

  const admin = getAdminClient();

  // Scoped by church_id, not just id. A 404 rather than a 403, so the response
  // cannot be used to confirm that some other church's member id exists.
  const { data: existing, error: existingError } = await admin
    .from('members')
    .select('*')
    .eq('id', memberId)
    .eq('church_id', auth.churchId)
    .maybeSingle();
  if (existingError) {
    return NextResponse.json({ error: 'Could not load the member.' }, { status: 500 });
  }
  if (!existing) {
    return NextResponse.json({ error: 'That member could not be found.' }, { status: 404 });
  }

  try {
    await assertIdsBelongToChurch(admin, auth.churchId, fields.role_ids, fields.instrument_ids);
  } catch (error) {
    if (error instanceof MemberFieldError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }

  // Snapshot the full prior rows before the first write. `replaceChildren` is a
  // delete-then-insert, so an undo needs the exact prior state -- and so does a
  // successful edit, which must not reset skill levels it is not touching.
  const [priorRoles, priorSkills] = await Promise.all([
    admin.from('member_roles').select('*').eq('member_id', memberId),
    admin.from('member_skills').select('*').eq('member_id', memberId),
  ]);
  const previousRoleRows = (priorRoles.data ?? []) as PriorRole[];
  const previousSkillRows = (priorSkills.data ?? []) as PriorSkill[];
  if (priorRoles.error || priorSkills.error) {
    return NextResponse.json({ error: 'Could not load the member’s current roles and instruments.' }, { status: 500 });
  }
  const previousRoleIds = previousRoleRows.map((row) => row.role_id);
  const previousInstrumentIds = previousSkillRows.map((row) => row.instrument_id);
  const roleMeta = new Map(previousRoleRows.map((row) => [row.role_id, row]));
  const skillMeta = new Map(previousSkillRows.map((row) => [row.instrument_id, row]));

  const { error: updateError } = await admin
    .from('members')
    .update({
      full_name: fields.full_name,
      login_name: fields.login_name,
      nickname: fields.nickname,
      phone: fields.phone,
      gender: fields.gender,
      status: fields.status,
    })
    .eq('id', memberId)
    .eq('church_id', auth.churchId);
  if (updateError) {
    // 23505 is the unique violation on (church_id, login_name).
    if (updateError.code === '23505') {
      return NextResponse.json(
        { error: `The login name "${fields.login_name}" is already used by another member.` },
        { status: 409 },
      );
    }
    return NextResponse.json({ error: 'Could not save the member.' }, { status: 500 });
  }

  const { rolesError, skillsError } = await replaceChildren(
    admin,
    memberId,
    fields.role_ids,
    fields.instrument_ids,
    roleMeta,
    skillMeta,
    auth.churchId,
  );
  if (rolesError || skillsError) {
    // Put the member back the way it was. Without this a failed role insert
    // would leave a coordinator looking at a renamed member who has silently
    // lost every role, and no way to tell that from an intentional edit.
    await admin
      .from('members')
      .update({
        full_name: existing.full_name,
        login_name: existing.login_name,
        nickname: existing.nickname,
        phone: existing.phone,
        gender: existing.gender,
        status: existing.status,
      })
      .eq('id', memberId)
      .eq('church_id', auth.churchId);
    await replaceChildren(admin, memberId, previousRoleIds, previousInstrumentIds, roleMeta, skillMeta, auth.churchId);

    return NextResponse.json(
      {
        error: rolesError
          ? 'Could not assign the selected roles, so no changes were saved.'
          : 'Could not assign the selected instruments, so no changes were saved.',
      },
      { status: 500 },
    );
  }

  // Re-read through the same select the GET route uses so the updated member is
  // shaped identically to every other card on the page.
  const { data: member, error: reloadError } = await admin
    .from('members')
    .select(MEMBER_SELECT)
    .eq('id', memberId)
    .eq('church_id', auth.churchId)
    .single();
  if (reloadError || !member) {
    return NextResponse.json({ error: 'The member was saved but could not be reloaded. Refresh the list.' }, { status: 500 });
  }

  return NextResponse.json({ member });
}
