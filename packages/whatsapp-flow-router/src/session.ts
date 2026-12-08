export interface SessionRecord<TState extends string = string, TContext = Record<string, unknown>> {
  state: TState;
  context: TContext;
  updatedAt: number;
  expiresAt: number;
}

export interface SessionStore<TState extends string = string, TContext = Record<string, unknown>> {
  get: (
    userId: string,
  ) => Promise<SessionRecord<TState, TContext> | null> | SessionRecord<TState, TContext> | null;
  set: (userId: string, session: SessionRecord<TState, TContext>) => Promise<void> | void;
  delete: (userId: string) => Promise<void> | void;
}

/**
 * Creates an in-memory `SessionStore` with automatic TTL expiration on read.
 */
export function createMemorySessionStore<
  TState extends string = string,
  TContext = Record<string, unknown>,
>(): SessionStore<TState, TContext> {
  const sessions = new Map<string, SessionRecord<TState, TContext>>();

  return {
    get(userId: string): SessionRecord<TState, TContext> | null {
      const record = sessions.get(userId);
      if (!record) return null;

      if (record.expiresAt <= Date.now()) {
        sessions.delete(userId);
        return null;
      }

      return record;
    },

    set(userId: string, session: SessionRecord<TState, TContext>): void {
      sessions.set(userId, session);
    },

    delete(userId: string): void {
      sessions.delete(userId);
    },
  };
}
