# tenant-rbac

**Two companies, one codebase. Every permission scoped by tenant.**

Zero-dependency TypeScript RBAC & ABAC policy engine for multi-tenant B2B SaaS: strict compile-time autocomplete for roles, actions, and resources, automatic cross-tenant isolation, wildcard grants, conditional `when` predicates, and structured denial errors.

## Install

```bash
npm install tenant-rbac
# or
pnpm add tenant-rbac
```

## Quick Start

```ts
import { defineTenantPolicy, TenantAccessDeniedError } from "tenant-rbac";

type Role = "super_admin" | "owner" | "member" | "viewer";
type Action = "read" | "create" | "update" | "delete";
type Resource = "project" | "invoice";

export const policy = defineTenantPolicy<Role, Action, Resource>({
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

const actor = { id: "user_1", tenantId: "tenant_a", role: "member" as const };
const resource = { type: "project" as const, tenantId: "tenant_a", ownerId: "user_1" };

if (policy.can(actor, "update", resource)) {
  // allowed
}

try {
  policy.assertCan(actor, "delete", resource);
} catch (err) {
  if (err instanceof TenantAccessDeniedError) {
    console.error(err.reason, err.details);
  }
}
```

## API Reference

| Export | Kind | Description |
| --- | --- | --- |
| `defineTenantPolicy(config)` | Function | Creates a typed policy with `can`, `assertCan`, and `listAllowedActions`. |
| `policy.can(actor, action, resource)` | Method | Returns `boolean` after checking tenant boundary, role, wildcards, and `when`. |
| `policy.assertCan(actor, action, resource)` | Method | Throws `TenantAccessDeniedError` with structured `reason` and `details` if denied. |
| `policy.listAllowedActions(actor, resource)` | Method | Returns all allowed actions for `(actor, resource)`. |
| `TenantAccessDeniedError` | Error | Typed error with `reason`: `"cross_tenant" \| "unknown_role" \| "forbidden"`. |
