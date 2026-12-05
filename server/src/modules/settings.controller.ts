import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, Patch, Post } from '@nestjs/common';
import { tx } from '../db/db';
import { Auth, CurrentAuth, Perm, audit, hashPassword } from '../core/auth';
import { ALL_KEYS, PERMISSIONS } from '../core/permissions';

@Controller('api')
export class SettingsController {
  // ---- lookups every screen needs
  @Get('lookups')
  lookups(@CurrentAuth() a: Auth) {
    return tx(a, async (q) => ({
      rooms: await q('select id, branch_id, name, name_ar, specialty from rooms where deleted_at is null order by sort, name'),
      visitTypes: await q('select id, name, name_ar, color, minutes from visit_types where deleted_at is null order by name'),
      doctors: await q('select u.id, u.name, u.name_ar, m.branch_ids from memberships m join users u on u.id = m.user_id where m.is_doctor and m.deleted_at is null and u.disabled_at is null order by u.name'),
      staff: await q('select u.id, u.name from memberships m join users u on u.id = m.user_id where m.deleted_at is null order by u.name'),
    }));
  }

  // ---- branches and rooms
  @Perm('settings.branches.view') @Get('branches')
  branches(@CurrentAuth() a: Auth) { return tx(a, (q) => q('select id, name, name_ar, code, created_at, updated_at from branches where deleted_at is null order by name')); }

  @Perm('settings.branches.manage') @Post('branches')
  createBranch(@CurrentAuth() a: Auth, @Body() b: any) {
    if (!b.name || !b.code) throw new BadRequestException('Name and code are required');
    return tx(a, async (q) => {
      const [r] = await q('insert into branches(org_id, name, name_ar, code, created_by) values ($1,$2,$3,$4,$5) returning id', [a.orgId, b.name, b.name_ar ?? null, b.code, a.userId]);
      await audit(q, a, 'create', 'branch', r.id, b.name); return r;
    });
  }
  @Perm('settings.branches.manage') @Patch('branches/:id')
  updateBranch(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) {
    return tx(a, async (q) => {
      const r = await q('update branches set name = coalesce($2,name), name_ar = coalesce($3,name_ar), code = coalesce($4,code), updated_at = now() where id = $1 and deleted_at is null returning id', [id, b.name, b.name_ar, b.code]);
      if (!r.length) throw new NotFoundException(); await audit(q, a, 'update', 'branch', id, b.name); return r[0];
    });
  }
  @Perm('settings.branches.manage') @Post('rooms')
  createRoom(@CurrentAuth() a: Auth, @Body() b: any) {
    if (!b.name || !b.branch_id) throw new BadRequestException('Name and branch are required');
    return tx(a, async (q) => { const [r] = await q('insert into rooms(org_id, branch_id, name, name_ar, specialty, sort) values ($1,$2,$3,$4,$5,$6) returning id', [a.orgId, b.branch_id, b.name, b.name_ar ?? null, b.specialty ?? null, b.sort ?? 0]); await audit(q, a, 'create', 'room', r.id, b.name); return r; });
  }

  // ---- permission groups
  @Get('permissions') catalogue() { return PERMISSIONS; }

  @Perm('settings.groups.view') @Get('permission-groups')
  groups(@CurrentAuth() a: Auth) {
    return tx(a, (q) => q(`select g.id, g.name, g.permissions, g.created_at, g.updated_at, g.require_2fa, g.require_2fa_since, g.require_2fa_grace_days,
      (select count(*)::int from memberships m where g.id = any(m.group_ids) and m.deleted_at is null) as users,
      (select count(*)::int from memberships m join users u on u.id = m.user_id where g.id = any(m.group_ids) and m.deleted_at is null and u.disabled_at is null and not u.totp_enabled) as without_2fa
      from permission_groups g where g.deleted_at is null order by g.name`));
  }
  /**
   * The rule "two factor login required" for one group, with optional grace days. After the deadline (switch on time plus grace days) a member without
   * two factor gets a limited session that opens only the set up steps. Whoever switches it on for a group they are in must already have two factor on,
   * so an administrator never finds out about the rule by being stopped.
   */
  @Perm('settings.groups.manage') @Post('permission-groups/:id/two-factor')
  groupTwoFactor(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) {
    const on = !!b?.required, grace = on ? Math.round(Number(b?.grace_days ?? 0)) : 0;
    if (!Number.isFinite(grace) || grace < 0 || grace > 30) throw new BadRequestException('Grace days must be between 0 and 30');
    return tx(a, async (q) => {
      const [g] = await q('select id, name, require_2fa, require_2fa_grace_days from permission_groups where id = $1 and deleted_at is null for update', [id]); if (!g) throw new NotFoundException();
      if (on) {
        const [me] = await q('select u.totp_enabled, $2::uuid = any(m.group_ids) as member from memberships m join users u on u.id = m.user_id where m.user_id = $1 and m.org_id = $3 and m.deleted_at is null', [a.userId, id, a.orgId]);
        if (me?.member && !me.totp_enabled) throw new BadRequestException('You are in this group. Turn on two factor login for your own account first (My account), then switch the rule on.');
      }
      // The clock of the grace period starts when the rule is switched on, and starts again only when it was off before.
      await q(`update permission_groups set require_2fa = $2, require_2fa_grace_days = $3, require_2fa_since = case when not $2 then null when require_2fa then require_2fa_since else now() end, updated_at = now() where id = $1`, [id, on, grace]);
      const [n] = await q(`select count(*)::int as users, count(*) filter (where not u.totp_enabled)::int as without from memberships m join users u on u.id = m.user_id where $1 = any(m.group_ids) and m.deleted_at is null and u.disabled_at is null`, [id]);
      await audit(q, a, 'update', 'two_factor_rule', id, on ? `two factor required for the group ${g.name}: on, ${grace} grace days; ${n.without} of ${n.users} members have not set it up yet` : `two factor required for the group ${g.name}: off`);
      const [row] = await q('select id, name, require_2fa, require_2fa_since, require_2fa_grace_days from permission_groups where id = $1', [id]);
      return { ...row, users: n.users, without_2fa: n.without };
    });
  }
  @Perm('settings.groups.manage') @Post('permission-groups')
  createGroup(@CurrentAuth() a: Auth, @Body() b: any) {
    const perms = (b.permissions ?? []).filter((k: string) => ALL_KEYS.includes(k));
    if (!b.name) throw new BadRequestException('Name is required');
    return tx(a, async (q) => { const [r] = await q('insert into permission_groups(org_id, name, permissions, created_by) values ($1,$2,$3,$4) returning id', [a.orgId, b.name, perms, a.userId]); await audit(q, a, 'create', 'permission_group', r.id, b.name); return r; });
  }
  @Perm('settings.groups.manage') @Patch('permission-groups/:id')
  updateGroup(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) {
    const perms = b.permissions ? b.permissions.filter((k: string) => ALL_KEYS.includes(k)) : null;
    return tx(a, async (q) => {
      const r = await q('update permission_groups set name = coalesce($2,name), permissions = coalesce($3,permissions), updated_at = now() where id = $1 and deleted_at is null returning id, name', [id, b.name ?? null, perms]);
      if (!r.length) throw new NotFoundException(); await audit(q, a, 'update', 'permission_group', id, r[0].name); return r[0];
    });
  }
  @Perm('settings.groups.manage') @Delete('permission-groups/:id')
  deleteGroup(@CurrentAuth() a: Auth, @Param('id') id: string) {
    return tx(a, async (q) => {
      const used = await q('select 1 from memberships where $1 = any(group_ids) and deleted_at is null limit 1', [id]);
      if (used.length) throw new BadRequestException('Move its users to another group first');
      await q('update permission_groups set deleted_at = now() where id = $1', [id]); await audit(q, a, 'delete', 'permission_group', id); return { ok: true };
    });
  }

  // ---- users
  @Perm('settings.users.view') @Get('users')
  users(@CurrentAuth() a: Auth) {
    return tx(a, (q) => q(`select u.id, u.email, u.name, u.name_ar, u.disabled_at, u.totp_enabled as two_factor, m.id as membership_id, m.branch_ids, m.group_ids, m.is_doctor, m.job_title, m.created_at, m.updated_at
      from memberships m join users u on u.id = m.user_id where m.deleted_at is null order by u.name`));
  }
  @Perm('settings.users.manage') @Post('users')
  createUser(@CurrentAuth() a: Auth, @Body() b: any) {
    const email = String(b.email ?? '').trim().toLowerCase();
    if (!email || !b.name || String(b.password ?? '').length < 8) throw new BadRequestException('Email, name and a password of 8 characters or more are required');
    return tx(a, async (q) => {
      let [u] = await q('select id from users where email = $1', [email]);
      if (!u) [u] = await q('insert into users(email, name, name_ar, password_hash) values ($1,$2,$3,$4) returning id', [email, b.name, b.name_ar ?? null, hashPassword(b.password)]);
      const dup = await q('select 1 from memberships where user_id = $1 and deleted_at is null', [u.id]);
      if (dup.length) throw new BadRequestException('This person is already a user here');
      await q('insert into memberships(org_id, user_id, branch_ids, group_ids, is_doctor, job_title, created_by) values ($1,$2,$3,$4,$5,$6,$7)', [a.orgId, u.id, b.branch_ids ?? [], b.group_ids ?? [], !!b.is_doctor, b.job_title ?? null, a.userId]);
      await audit(q, a, 'create', 'user', u.id, b.name); return { id: u.id };
    });
  }
  @Perm('settings.users.manage') @Patch('users/:id')
  updateUser(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) {
    return tx(a, async (q) => {
      const r = await q(`update memberships set branch_ids = coalesce($2, branch_ids), group_ids = coalesce($3, group_ids), is_doctor = coalesce($4, is_doctor), job_title = coalesce($5, job_title), updated_at = now()
        where user_id = $1 and deleted_at is null returning id`, [id, b.branch_ids ?? null, b.group_ids ?? null, b.is_doctor ?? null, b.job_title ?? null]);
      if (!r.length) throw new NotFoundException();
      if (b.name) await q('update users set name = $2, name_ar = coalesce($3, name_ar) where id = $1', [id, b.name, b.name_ar ?? null]);
      if (b.password) { if (String(b.password).length < 8) throw new BadRequestException('Password needs 8 characters or more'); await q('update users set password_hash = $2 where id = $1', [id, hashPassword(b.password)]); }
      if (b.disabled !== undefined) await q('update users set disabled_at = $2 where id = $1', [id, b.disabled ? new Date() : null]);
      await audit(q, a, 'update', 'user', id, b.name); return { ok: true };
    });
  }
}
