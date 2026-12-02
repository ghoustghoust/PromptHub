/**
 * Write bookkeeping for the v2 session flow of one workspace.
 *
 * Three things must not be owned by the hook itself: which replies still belong
 * to the flow on screen (a generation counter), whether a save the user is
 * waiting for is open (a count scoped to that generation, so leaving a flow
 * cannot leave a spinner behind), and the writes a move to another owner has to
 * wait for. Keeping them here lets the hook orchestrate without holding a
 * promise set, a token and a saving flag of its own.
 */

import type { PromptFlow, PromptSessionIPCReply } from "@prompthub/shared/types";

/** Owner a flow is stored under: a saved session id, or null for the draft. */
export type PromptFlowOwner = string | null;

/** The one write the queue performs; the hook binds it to the preload API. */
export interface PromptFlowWritePort {
  saveFlow(
    flow: PromptFlow,
    owner: PromptFlowOwner,
  ): Promise<PromptSessionIPCReply<PromptFlow>>;
}

export interface PromptFlowWriteQueueHandlers {
  /** A write that failed inside the current scope, with the message to show. */
  onError: (message: string) => void;
  /** Whether an awaited save of the current scope is open. */
  onSavingChange: (saving: boolean) => void;
}

function messageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

export class PromptFlowWriteQueue {
  private readonly port: PromptFlowWritePort;
  private readonly handlers: PromptFlowWriteQueueHandlers;
  /** Scope the queue is in; a reply captured under an older one is dropped. */
  private token = 0;
  /** Scope the open saves belong to; `bump` moves it and closes them. */
  private savingToken = 0;
  private openSaves = 0;
  private lastSaving = false;
  private readonly pending = new Set<Promise<unknown>>();

  constructor(
    port: PromptFlowWritePort,
    handlers: PromptFlowWriteQueueHandlers,
  ) {
    this.port = port;
    this.handlers = handlers;
  }

  /** Scope token a caller captures before a read or a write. */
  generation(): number {
    return this.token;
  }

  /**
   * Leaves the current scope: replies still in flight are dropped and no save
   * stays open, so the next flow never shows the previous one's spinner.
   */
  bump(): number {
    this.token += 1;
    this.savingToken = this.token;
    this.openSaves = 0;
    this.notifySaving();
    return this.token;
  }

  isCurrent(token: number): boolean {
    return token === this.token;
  }

  saving(): boolean {
    return this.savingToken === this.token && this.openSaves > 0;
  }

  /**
   * Saves a flow for the scope the caller captured and resolves the stored
   * document, or null when the reply no longer belongs to the current scope.
   * The failure is reported through `onError` instead of a rejection, because a
   * lost write is a message on screen, not an exception the UI must catch.
   */
  async save(
    flow: PromptFlow,
    owner: PromptFlowOwner,
    token: number,
  ): Promise<PromptFlow | null> {
    this.beginSave(token);
    try {
      return await this.track(this.write(flow, owner, token));
    } finally {
      this.endSave(token);
    }
  }

  /** Stores a flow without reporting it as a save the user waits for. */
  persist(flow: PromptFlow, owner: PromptFlowOwner, token: number): void {
    void this.track(this.write(flow, owner, token));
  }

  /**
   * Waits until every write has landed, including writes queued while waiting.
   * A flow is only handed to another owner after its draft row was written, so
   * this must not answer early.
   */
  async flush(): Promise<void> {
    while (this.pending.size > 0) {
      await Promise.allSettled([...this.pending]);
    }
  }

  private async write(
    flow: PromptFlow,
    owner: PromptFlowOwner,
    token: number,
  ): Promise<PromptFlow | null> {
    let reply: PromptSessionIPCReply<PromptFlow>;
    try {
      reply = await this.port.saveFlow(flow, owner);
    } catch (cause) {
      if (this.isCurrent(token)) this.handlers.onError(messageOf(cause));
      return null;
    }
    if (!this.isCurrent(token)) return null;
    if (reply.ok !== true) {
      this.handlers.onError(reply.error.message);
      return null;
    }
    return reply.data;
  }

  private track<T>(write: Promise<T>): Promise<T> {
    this.pending.add(write);
    const forget = (): void => {
      this.pending.delete(write);
    };
    void write.then(forget, forget);
    return write;
  }

  private beginSave(token: number): void {
    if (this.savingToken !== token) {
      this.savingToken = token;
      this.openSaves = 0;
    }
    this.openSaves += 1;
    this.notifySaving();
  }

  private endSave(token: number): void {
    // The scope moved while this save was open, so the counter already reset.
    if (this.savingToken !== token) return;
    this.openSaves = Math.max(0, this.openSaves - 1);
    this.notifySaving();
  }

  private notifySaving(): void {
    const next = this.saving();
    if (next === this.lastSaving) return;
    this.lastSaving = next;
    this.handlers.onSavingChange(next);
  }
}
