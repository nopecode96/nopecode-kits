import { describe, expect, it } from "vitest";
import { defineTenantPolicy, TenantAccessDeniedError } from "../src/index.js";

type Role = "super_admin" | "owner" | "member" | "viewer";
type Action = "read" | "create" | "update" | "delete";
type Resource = "project" | "invoice";

const policy = defineTenantPolicy<Role, Action, Resource>({
  actions: ["read", "create", "update", "delete"],
  roles: {
    super_admin: {
      global: true,
      permissions: [{ action: "*", resource: "*" }],
    },
    owner: {
      permissions: [{ action: "*", resource: "*" }],
    },
    member: {
      permissions: [
        { action: "read", resource: "*" },
        { action: "create", resource: "project" },
        {
          action: "update",
          resource: "project",
          when: (actor, resource) => resource.ownerId === actor.id,
        },
      ],
    },
    viewer: {
      permissions: [{ action: "read", resource: "project" }],
    },
  },
});

describe("defineTenantPolicy", () => {
  it("evaluates role permissions and wildcard grants within the same tenant", () => {
    const owner = { id: "u1", tenantId: "t_acme", role: "owner" as const };
    const viewer = { id: "u2", tenantId: "t_acme", role: "viewer" as const };

    expect(policy.can(owner, "delete", { type: "invoice", tenantId: "t_acme" })).toBe(true);
    expect(policy.can(viewer, "read", { type: "project", tenantId: "t_acme" })).toBe(true);
    expect(policy.can(viewer, "read", { type: "invoice", tenantId: "t_acme" })).toBe(false);
    expect(policy.can(viewer, "create", { type: "project", tenantId: "t_acme" })).toBe(false);
  });

  it("enforces strict cross-tenant isolation even for tenant owners", () => {
    const acmeOwner = { id: "u1", tenantId: "t_acme", role: "owner" as const };
    const betaProject = { type: "project" as const, tenantId: "t_beta" };

    expect(policy.can(acmeOwner, "read", betaProject)).toBe(false);

    let caught: unknown;
    try {
      policy.assertCan(acmeOwner, "read", betaProject);
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(TenantAccessDeniedError);
    const err = caught as TenantAccessDeniedError;
    expect(err.reason).toBe("cross_tenant");
    expect(err.details).toEqual({
      reason: "cross_tenant",
      actorId: "u1",
      actorRole: "owner",
      actorTenantId: "t_acme",
      action: "read",
      resourceType: "project",
      resourceTenantId: "t_beta",
    });
  });

  it("allows global super-admin roles across tenants", () => {
    const supportAdmin = { id: "admin_1", tenantId: "t_internal", role: "super_admin" as const };
    const customerInvoice = { type: "invoice" as const, tenantId: "t_customer" };

    expect(policy.can(supportAdmin, "read", customerInvoice)).toBe(true);
    expect(() => policy.assertCan(supportAdmin, "delete", customerInvoice)).not.toThrow();
  });

  it("evaluates conditional ABAC `when` predicates", () => {
    const member = { id: "u_member", tenantId: "t_acme", role: "member" as const };
    const ownProject = { type: "project" as const, tenantId: "t_acme", ownerId: "u_member" };
    const otherProject = { type: "project" as const, tenantId: "t_acme", ownerId: "u_other" };

    expect(policy.can(member, "update", ownProject)).toBe(true);
    expect(policy.can(member, "update", otherProject)).toBe(false);
  });

  it("lists allowed actions for an actor on a specific resource", () => {
    const member = { id: "u_member", tenantId: "t_acme", role: "member" as const };
    const ownProject = { type: "project" as const, tenantId: "t_acme", ownerId: "u_member" };
    const otherProject = { type: "project" as const, tenantId: "t_acme", ownerId: "u_other" };

    expect(policy.listAllowedActions(member, ownProject)).toEqual(["read", "create", "update"]);
    expect(policy.listAllowedActions(member, otherProject)).toEqual(["read", "create"]);
    expect(policy.listAllowedActions(member, { type: "project", tenantId: "t_other" })).toEqual([]);
  });

  it("throws structured TenantAccessDeniedError for forbidden and unknown roles", () => {
    const viewer = { id: "u2", tenantId: "t_acme", role: "viewer" as const };

    try {
      policy.assertCan(viewer, "delete", { type: "project", tenantId: "t_acme" });
      expect.unreachable("Expected assertCan to throw");
    } catch (err) {
      expect(err).toBeInstanceOf(TenantAccessDeniedError);
      expect((err as TenantAccessDeniedError).reason).toBe("forbidden");
    }

    const unknownActor = {
      id: "u9",
      tenantId: "t_acme",
      role: "ghost" as unknown as Role,
    };

    try {
      policy.assertCan(unknownActor, "read", { type: "project", tenantId: "t_acme" });
      expect.unreachable("Expected assertCan to throw");
    } catch (err) {
      expect(err).toBeInstanceOf(TenantAccessDeniedError);
      expect((err as TenantAccessDeniedError).reason).toBe("unknown_role");
    }
  });
});
