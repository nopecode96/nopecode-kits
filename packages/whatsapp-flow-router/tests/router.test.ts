import { describe, expect, it, vi } from "vitest";
import {
  createFlowRouter,
  createMemorySessionStore,
  FlowRouterError,
  type SessionStore,
} from "../src/index.js";

type BotState = "welcome" | "ask_name" | "menu" | "handoff";
interface BotContext extends Record<string, unknown> {
  name?: string;
  selectedPlan?: string;
}

function createTestRouter(store?: SessionStore<BotState, BotContext>, sessionTtlMs = 60_000) {
  return createFlowRouter<BotState, BotContext>({
    initialState: "welcome",
    initialContext: () => ({}),
    store,
    sessionTtlMs,
    globalRules: [
      {
        match: /\b(refund|payout|agent)\b/i,
        handle: () => ({
          reply: "Connecting you to a human specialist now.",
          nextState: "handoff",
          handoff: { reason: "sensitive_keyword" },
        }),
      },
    ],
    states: {
      welcome: {
        onMessage: () => ({
          reply: "Welcome! What is your name?",
          nextState: "ask_name",
        }),
      },
      ask_name: {
        onMessage: ({ text }) => ({
          reply: `Nice to meet you, ${text.trim()}!`,
          nextState: "menu",
          patchContext: { name: text.trim() },
        }),
      },
      menu: {
        onEnter: () => "Reply 1 for Starter or 2 for Pro.",
        onMessage: ({ text, context }) => {
          const plan = text.trim() === "2" ? "Pro" : "Starter";
          return {
            reply: `Got it ${context.name ?? "friend"}, selected ${plan}.`,
            patchContext: { selectedPlan: plan },
          };
        },
      },
      handoff: {
        onMessage: () => ({
          reply: "A human agent is already assigned to your ticket.",
        }),
      },
    },
  });
}

describe("createFlowRouter", () => {
  it("handles multi-step onboarding transitions, onEnter hooks, and persistent context", async () => {
    const router = createTestRouter();

    const step1 = await router.handleIncoming({ userId: "wa_1", text: "hi" });
    expect(step1.previousState).toBe("welcome");
    expect(step1.state).toBe("ask_name");
    expect(step1.reply).toBe("Welcome! What is your name?");

    const step2 = await router.handleIncoming({ userId: "wa_1", text: "Ayu" });
    expect(step2.state).toBe("menu");
    expect(step2.context.name).toBe("Ayu");
    expect(step2.reply).toBe("Nice to meet you, Ayu!\nReply 1 for Starter or 2 for Pro.");

    const step3 = await router.handleIncoming({ userId: "wa_1", text: "2" });
    expect(step3.state).toBe("menu");
    expect(step3.context).toEqual({ name: "Ayu", selectedPlan: "Pro" });
    expect(step3.reply).toBe("Got it Ayu, selected Pro.");
  });

  it("intercepts messages with global human-handoff rules before state handlers", async () => {
    const router = createTestRouter();
    await router.handleIncoming({ userId: "wa_2", text: "hi" });

    const handoffRes = await router.handleIncoming({
      userId: "wa_2",
      text: "I need a refund for my order",
    });

    expect(handoffRes.state).toBe("handoff");
    expect(handoffRes.handoff).toEqual({ reason: "sensitive_keyword" });
    expect(handoffRes.reply).toBe("Connecting you to a human specialist now.");
  });

  it("resets expired sessions after sessionTtlMs", async () => {
    vi.useFakeTimers();
    try {
      const store = createMemorySessionStore<BotState, BotContext>();
      const router = createTestRouter(store, 5_000);

      await router.handleIncoming({ userId: "wa_ttl", text: "hi" });
      await router.handleIncoming({ userId: "wa_ttl", text: "Budi" });

      vi.advanceTimersByTime(5_001);

      const afterExpiry = await router.handleIncoming({ userId: "wa_ttl", text: "hello again" });
      expect(afterExpiry.previousState).toBe("welcome");
      expect(afterExpiry.state).toBe("ask_name");
      expect(afterExpiry.context).toEqual({});
    } finally {
      vi.useRealTimers();
    }
  });

  it("recovers gracefully when a stored session has an unknown state", async () => {
    const store = createMemorySessionStore<BotState, BotContext>();
    await store.set("wa_stale", {
      state: "deprecated_state" as BotState,
      context: { name: "Old" },
      updatedAt: Date.now(),
      expiresAt: Date.now() + 60_000,
    });

    const router = createTestRouter(store);
    const res = await router.handleIncoming({ userId: "wa_stale", text: "hi" });

    expect(res.sessionReset).toBe(true);
    expect(res.previousState).toBe("welcome");
    expect(res.state).toBe("ask_name");
    expect(res.context).toEqual({});
  });

  it("throws FlowRouterError on invalid initial state or empty userId", async () => {
    expect(() =>
      createFlowRouter({
        initialState: "missing" as BotState,
        initialContext: {},
        states: {
          welcome: { onMessage: () => ({ reply: "hi" }) },
          ask_name: { onMessage: () => ({ reply: "name" }) },
          menu: { onMessage: () => ({ reply: "menu" }) },
          handoff: { onMessage: () => ({ reply: "handoff" }) },
        },
      }),
    ).toThrow(FlowRouterError);

    const router = createTestRouter();
    await expect(router.handleIncoming({ userId: "", text: "hi" })).rejects.toThrow(FlowRouterError);
  });
});
