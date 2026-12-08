# nopecode-kits

Zero-dependency, production-tested TypeScript packages extracted from live systems — AI guardrails, webhook security, and multi-tenant RBAC.

## Packages

| Package | Description | Status |
| --- | --- | --- |
| [`resilient-llm-guard`](./packages/resilient-llm-guard) | Multi-model fallback chains, per-provider timeouts, retries with jitter, JSON extraction, and schema validation for LLM outputs. | Published (`0.1.0`) |
| [`webhook-idempotency`](./packages/webhook-idempotency) | Constant-time HMAC signature verification, replay-window checks, in-flight locking, and idempotent webhook execution. | Published (`0.1.0`) |
| [`tenant-rbac`](./packages/tenant-rbac) | Tenant-scoped RBAC & ABAC policy engine with strict cross-tenant isolation, wildcards, and conditional rules. | Published (`0.1.0`) |

## Development

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm build
```
