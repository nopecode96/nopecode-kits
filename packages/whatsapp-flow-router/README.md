# whatsapp-flow-router

**Deterministic conversational state machines for WhatsApp & Telegram bots.**

Zero-dependency TypeScript flow router: typed state transitions, `onEnter` prompts, persistent per-user session context with TTL expiration, unknown-state recovery, and deterministic `globalRules` for instant human handoff.

## Install

```bash
npm install whatsapp-flow-router
# or
pnpm add whatsapp-flow-router
```

## Quick Start (Onboarding + Human Handoff)

```ts
import { createFlowRouter, createMemorySessionStore } from "whatsapp-flow-router";

type State = "welcome" | "collect_email" | "ready" | "handoff";
interface Context {
  email?: string;
}

const router = createFlowRouter<State, Context>({
  initialState: "welcome",
  initialContext: () => ({}),
  store: createMemorySessionStore(),
  sessionTtlMs: 30 * 60 * 1000,
  globalRules: [
    {
      match: /\b(refund|payout|agent|human)\b/i,
      handle: () => ({
        reply: "Routing you to a human support agent now.",
        nextState: "handoff",
        handoff: { reason: "escalation_keyword" },
      }),
    },
  ],
  states: {
    welcome: {
      onMessage: () => ({
        reply: "Hi! Please reply with your work email to get started.",
        nextState: "collect_email",
      }),
    },
    collect_email: {
      onMessage: ({ text }) => ({
        reply: `Saved ${text.trim()}.`,
        nextState: "ready",
        patchContext: { email: text.trim() },
      }),
    },
    ready: {
      onEnter: () => "Your account is ready! Ask a question or type 'agent' for support.",
      onMessage: ({ text }) => ({ reply: `Echo: ${text}` }),
    },
    handoff: {
      onMessage: () => ({ reply: "A support agent will reply here shortly." }),
    },
  },
});

const res = await router.handleIncoming({ userId: "+628123456789", text: "hello" });
if (res.handoff) {
  await notifySupportDesk(res.userId, res.handoff.reason);
}
```

## API Reference

| Export | Kind | Description |
| --- | --- | --- |
| `createFlowRouter(config)` | Function | Returns `{ handleIncoming }` conversational state machine. |
| `createMemorySessionStore()` | Function | Built-in in-memory `SessionStore` with TTL expiration. |
| `FlowRouterError` | Error | Thrown on invalid router configuration or missing `userId`. |
