import { createMemorySessionStore, type SessionStore } from "./session.js";

const DEFAULT_SESSION_TTL_MS = 30 * 60 * 1000;

export class FlowRouterError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FlowRouterError";
  }
}

export interface FlowMessageContext<TState extends string, TContext> {
  userId: string;
  text: string;
  state: TState;
  context: TContext;
  metadata?: Record<string, unknown>;
}

export interface HandoffSignal {
  reason: string;
}

export interface StateTransitionResult<TState extends string, TContext> {
  reply: string;
  nextState?: TState;
  patchContext?: Partial<TContext>;
  handoff?: HandoffSignal;
}

export interface StateHandler<TState extends string, TContext> {
  onEnter?: (
    ctx: FlowMessageContext<TState, TContext>,
  ) => Promise<string | void> | string | void;
  onMessage: (
    ctx: FlowMessageContext<TState, TContext>,
  ) => Promise<StateTransitionResult<TState, TContext>> | StateTransitionResult<TState, TContext>;
}

export interface GlobalRule<TState extends string, TContext> {
  match: RegExp | ((text: string, ctx: FlowMessageContext<TState, TContext>) => boolean);
  handle: (
    ctx: FlowMessageContext<TState, TContext>,
  ) => Promise<StateTransitionResult<TState, TContext>> | StateTransitionResult<TState, TContext>;
}

export interface FlowRouterConfig<TState extends string, TContext extends Record<string, unknown>> {
  initialState: TState;
  initialContext: TContext | (() => TContext);
  store?: SessionStore<TState, TContext>;
  sessionTtlMs?: number;
  globalRules?: ReadonlyArray<GlobalRule<TState, TContext>>;
  states: Record<TState, StateHandler<TState, TContext>>;
}

export interface IncomingMessage {
  userId: string;
  text: string;
  metadata?: Record<string, unknown>;
}

export interface FlowResponse<TState extends string, TContext> {
  userId: string;
  state: TState;
  previousState: TState;
  reply: string;
  context: TContext;
  sessionReset: boolean;
  handoff?: HandoffSignal;
}

export interface FlowRouter<TState extends string, TContext> {
  handleIncoming: (message: IncomingMessage) => Promise<FlowResponse<TState, TContext>>;
}

function hasState<TState extends string, TContext>(
  states: Record<TState, StateHandler<TState, TContext>>,
  state: string,
): state is TState {
  return Object.prototype.hasOwnProperty.call(states, state);
}

/**
 * Creates a deterministic conversational state machine with TTL sessions,
 * global override rules (e.g. human handoff), and typed state transitions.
 */
export function createFlowRouter<TState extends string, TContext extends Record<string, unknown>>(
  config: FlowRouterConfig<TState, TContext>,
): FlowRouter<TState, TContext> {
  if (!hasState(config.states, config.initialState)) {
    throw new FlowRouterError(`Initial state "${config.initialState}" is not defined in states`);
  }

  const store = config.store ?? createMemorySessionStore<TState, TContext>();
  const sessionTtlMs = config.sessionTtlMs ?? DEFAULT_SESSION_TTL_MS;

  const createInitialContext = (): TContext =>
    typeof config.initialContext === "function"
      ? (config.initialContext as () => TContext)()
      : { ...config.initialContext };

  return {
    async handleIncoming(message: IncomingMessage): Promise<FlowResponse<TState, TContext>> {
      const { userId, text, metadata } = message;
      if (!userId || userId.trim().length === 0) {
        throw new FlowRouterError("Incoming message userId must be a non-empty string");
      }

      const now = Date.now();
      const existing = await store.get(userId);
      const isExpired = existing !== null && existing.expiresAt <= now;
      const isUnknownState = existing !== null && !hasState(config.states, existing.state);

      let state: TState;
      let context: TContext;
      let sessionReset = false;

      if (!existing || isExpired || isUnknownState) {
        state = config.initialState;
        context = createInitialContext();
        sessionReset = existing !== null;
      } else {
        state = existing.state;
        context = existing.context;
      }

      const msgCtx: FlowMessageContext<TState, TContext> = {
        userId,
        text,
        state,
        context,
        metadata,
      };

      let result: StateTransitionResult<TState, TContext> | undefined;

      if (config.globalRules) {
        for (const rule of config.globalRules) {
          const matched =
            rule.match instanceof RegExp ? rule.match.test(text) : rule.match(text, msgCtx);
          if (matched) {
            result = await rule.handle(msgCtx);
            break;
          }
        }
      }

      if (!result) {
        const handler = config.states[state];
        result = await handler.onMessage(msgCtx);
      }

      const nextState = result.nextState ?? state;
      if (!hasState(config.states, nextState)) {
        throw new FlowRouterError(`Transition target state "${nextState}" is not defined`);
      }

      const nextContext: TContext = result.patchContext
        ? { ...context, ...result.patchContext }
        : context;

      let reply = result.reply;
      if (nextState !== state) {
        const enterHook = config.states[nextState].onEnter;
        if (enterHook) {
          const enterMsg = await enterHook({
            ...msgCtx,
            state: nextState,
            context: nextContext,
          });
          if (typeof enterMsg === "string" && enterMsg.length > 0) {
            reply = reply.length > 0 ? `${reply}\n${enterMsg}` : enterMsg;
          }
        }
      }

      const updatedNow = Date.now();
      await store.set(userId, {
        state: nextState,
        context: nextContext,
        updatedAt: updatedNow,
        expiresAt: updatedNow + sessionTtlMs,
      });

      return {
        userId,
        state: nextState,
        previousState: state,
        reply,
        context: nextContext,
        sessionReset,
        ...(result.handoff ? { handoff: result.handoff } : {}),
      };
    },
  };
}
