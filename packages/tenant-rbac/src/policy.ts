export interface TenantActor<TRole extends string = string> {
  id: string;
  tenantId: string;
  role: TRole;
  global?: boolean;
}

export interface TenantResource<TResource extends string = string> {
  type: TResource;
  tenantId: string;
  ownerId?: string;
  [key: string]: unknown;
}

export type AccessDeniedReason = "cross_tenant" | "unknown_role" | "forbidden";

export interface AccessDeniedDetails {
  reason: AccessDeniedReason;
  actorId: string;
  actorRole: string;
  actorTenantId: string;
  action: string;
  resourceType: string;
  resourceTenantId: string;
}

export class TenantAccessDeniedError extends Error {
  readonly reason: AccessDeniedReason;
  readonly details: AccessDeniedDetails;

  constructor(details: AccessDeniedDetails) {
    const message =
      details.reason === "cross_tenant"
        ? `Cross-tenant access denied: actor "${details.actorId}" (tenant "${details.actorTenantId}") cannot "${details.action}" "${details.resourceType}" in tenant "${details.resourceTenantId}"`
        : details.reason === "unknown_role"
          ? `Access denied: unknown role "${details.actorRole}" for actor "${details.actorId}"`
          : `Access denied: role "${details.actorRole}" cannot "${details.action}" "${details.resourceType}"`;

    super(message);
    this.name = "TenantAccessDeniedError";
    this.reason = details.reason;
    this.details = details;
  }
}

export interface PermissionRule<
  TAction extends string,
  TResource extends string,
  TActor extends TenantActor = TenantActor,
  TResourceObj extends TenantResource<TResource> = TenantResource<TResource>,
> {
  action: TAction | "*";
  resource: TResource | "*";
  when?: (actor: TActor, resource: TResourceObj) => boolean;
}

export interface RoleDefinition<
  TAction extends string,
  TResource extends string,
  TActor extends TenantActor = TenantActor,
  TResourceObj extends TenantResource<TResource> = TenantResource<TResource>,
> {
  global?: boolean;
  permissions: ReadonlyArray<PermissionRule<TAction, TResource, TActor, TResourceObj>>;
}

export interface TenantPolicyConfig<
  TRole extends string,
  TAction extends string,
  TResource extends string,
  TActor extends TenantActor<TRole> = TenantActor<TRole>,
  TResourceObj extends TenantResource<TResource> = TenantResource<TResource>,
> {
  roles: Record<TRole, RoleDefinition<TAction, TResource, TActor, TResourceObj>>;
  actions?: ReadonlyArray<TAction>;
}

export interface TenantPolicy<
  TRole extends string,
  TAction extends string,
  TResource extends string,
  TActor extends TenantActor<TRole> = TenantActor<TRole>,
  TResourceObj extends TenantResource<TResource> = TenantResource<TResource>,
> {
  can: (actor: TActor, action: TAction, resource: TResourceObj) => boolean;
  assertCan: (actor: TActor, action: TAction, resource: TResourceObj) => void;
  listAllowedActions: (actor: TActor, resource: TResourceObj) => TAction[];
}

function collectKnownActions<
  TRole extends string,
  TAction extends string,
  TResource extends string,
  TActor extends TenantActor<TRole>,
  TResourceObj extends TenantResource<TResource>,
>(
  config: TenantPolicyConfig<TRole, TAction, TResource, TActor, TResourceObj>,
): ReadonlyArray<TAction> {
  if (config.actions) return config.actions;

  const set = new Set<TAction>();
  for (const roleDef of Object.values(config.roles) as Array<
    RoleDefinition<TAction, TResource, TActor, TResourceObj>
  >) {
    for (const rule of roleDef.permissions) {
      if (rule.action !== "*") {
        set.add(rule.action);
      }
    }
  }
  return Array.from(set);
}

/**
 * Defines a tenant-scoped RBAC/ABAC policy with strict TypeScript autocomplete
 * for roles, actions, and resources, plus automatic cross-tenant isolation.
 */
export function defineTenantPolicy<
  TRole extends string,
  TAction extends string,
  TResource extends string,
  TActor extends TenantActor<TRole> = TenantActor<TRole>,
  TResourceObj extends TenantResource<TResource> = TenantResource<TResource>,
>(
  config: TenantPolicyConfig<TRole, TAction, TResource, TActor, TResourceObj>,
): TenantPolicy<TRole, TAction, TResource, TActor, TResourceObj> {
  const knownActions = collectKnownActions(config);

  const evaluate = (
    actor: TActor,
    action: TAction,
    resource: TResourceObj,
  ): { allowed: true } | { allowed: false; reason: AccessDeniedReason } => {
    const roleDef = Object.prototype.hasOwnProperty.call(config.roles, actor.role)
      ? config.roles[actor.role]
      : undefined;

    if (!roleDef) {
      return { allowed: false, reason: "unknown_role" };
    }

    const isGlobal = Boolean(roleDef.global || actor.global);
    if (!isGlobal && actor.tenantId !== resource.tenantId) {
      return { allowed: false, reason: "cross_tenant" };
    }

    for (const rule of roleDef.permissions) {
      const actionMatch = rule.action === "*" || rule.action === action;
      const resourceMatch = rule.resource === "*" || rule.resource === resource.type;
      if (!actionMatch || !resourceMatch) continue;

      if (!rule.when || rule.when(actor, resource)) {
        return { allowed: true };
      }
    }

    return { allowed: false, reason: "forbidden" };
  };

  return {
    can(actor: TActor, action: TAction, resource: TResourceObj): boolean {
      return evaluate(actor, action, resource).allowed;
    },

    assertCan(actor: TActor, action: TAction, resource: TResourceObj): void {
      const result = evaluate(actor, action, resource);
      if (!result.allowed) {
        throw new TenantAccessDeniedError({
          reason: result.reason,
          actorId: actor.id,
          actorRole: actor.role,
          actorTenantId: actor.tenantId,
          action,
          resourceType: resource.type,
          resourceTenantId: resource.tenantId,
        });
      }
    },

    listAllowedActions(actor: TActor, resource: TResourceObj): TAction[] {
      return knownActions.filter((action) => evaluate(actor, action, resource).allowed);
    },
  };
}
