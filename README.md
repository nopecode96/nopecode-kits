# nopecode-kits

Zero-dependency, production-tested TypeScript packages extracted from live systems — AI guardrails, webhook security, and multi-tenant RBAC.

## Packages

| Package | Description | Status |
| --- | --- | --- |
| [`resilient-llm-guard`](./packages/resilient-llm-guard) | Multi-model fallback chains, per-provider timeouts, retries with jitter, JSON extraction, and schema validation for LLM outputs. | Published (`0.1.0`) |
| `webhook-idempotency` | Replay-safe webhook verification and idempotency key store abstractions. | Planned |
| `tenant-rbac` | Lightweight, type-safe multi-tenant role and permission evaluation. | Planned |

## Development

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm build
```
