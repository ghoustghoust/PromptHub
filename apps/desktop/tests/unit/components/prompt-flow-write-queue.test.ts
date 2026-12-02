import { describe, expect, it, vi } from "vitest";
import { createPromptFlow } from "@prompthub/core/prompt-flow";
import { parsePromptFlowTemplate } from "@prompthub/core/prompt-flow-template";
import type {
  PromptFlow,
  PromptSessionIPCReply,
} from "@prompthub/shared/types";
import { PromptFlowWriteQueue } from "../../../src/renderer/components/prompt/prompt-flow-write-queue";

const template = parsePromptFlowTemplate({
  id: "queue-demo",
  title: "Queue demo",
  version: 1,
  steps: [{ id: "a", title: "A", kind: "text", dependsOn: [] }],
});

const flow = createPromptFlow(template);

type SaveReply = PromptSessionIPCReply<PromptFlow>;

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
}

function deferred<T>(): Deferred<T> {
  let settle: (value: T) => void = () => undefined;
  const promise = new Promise<T>((resolve) => {
    settle = resolve;
  });
  return { promise, resolve: settle };
}

/** Lets every pending microtask run, so a settled write has updated the queue. */
function settleMicrotasks(): Promise<void> {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

/** A queue whose writes are answered by hand, plus the callbacks it drives. */
function createQueue(
  saveFlow: (flow: PromptFlow, owner: string | null) => Promise<SaveReply>,
) {
  const onError = vi.fn<(message: string) => void>();
  const onSavingChange = vi.fn<(saving: boolean) => void>();
  const queue = new PromptFlowWriteQueue(
    { saveFlow },
    { onError, onSavingChange },
  );
  return { queue, onError, onSavingChange };
}

/** Answers each queued write with the reply the test supplies, in call order. */
function createReplyGate() {
  const replies: Deferred<SaveReply>[] = [];
  const saveFlow = vi.fn(
    (_flow: PromptFlow, _owner: string | null): Promise<SaveReply> => {
      const next = deferred<SaveReply>();
      replies.push(next);
      return next.promise;
    },
  );
  return { replies, saveFlow };
}

describe("PromptFlowWriteQueue", () => {
  it("returns the stored flow and reports saving around an awaited save", async () => {
    const reply = deferred<SaveReply>();
    const { queue, onError, onSavingChange } = createQueue(() => reply.promise);
    expect(queue.saving()).toBe(false);

    const saving = queue.save(flow, "s1", queue.generation());
    expect(queue.saving()).toBe(true);

    reply.resolve({ ok: true, data: flow });
    expect(await saving).toBe(flow);
    expect(queue.saving()).toBe(false);
    expect(onSavingChange.mock.calls).toEqual([[true], [false]]);
    expect(onError).not.toHaveBeenCalled();
  });

  it("reports a failed write and clears saving", async () => {
    const { queue, onError } = createQueue(async () => ({
      ok: false,
      error: { code: "session-flow-save", message: "flow write failed" },
    }));

    const stored = await queue.save(flow, "s1", queue.generation());

    expect(stored).toBeNull();
    expect(onError).toHaveBeenCalledWith("flow write failed");
    expect(queue.saving()).toBe(false);
  });

  it("reports a rejected write instead of leaving saving open", async () => {
    const { queue, onError } = createQueue(async () => {
      throw new Error("ipc channel closed");
    });

    const stored = await queue.save(flow, "s1", queue.generation());

    expect(stored).toBeNull();
    expect(onError).toHaveBeenCalledWith("ipc channel closed");
    expect(queue.saving()).toBe(false);
  });

  it("keeps saving while two saves of one scope are open", async () => {
    const gate = createReplyGate();
    const { queue } = createQueue(gate.saveFlow);

    const token = queue.generation();
    const saving = Promise.all([
      queue.save(flow, "s1", token),
      queue.save(flow, "s1", token),
    ]);
    expect(queue.saving()).toBe(true);

    gate.replies[0]?.resolve({ ok: true, data: flow });
    await settleMicrotasks();
    expect(queue.saving()).toBe(true);

    gate.replies[1]?.resolve({ ok: true, data: flow });
    await saving;
    expect(queue.saving()).toBe(false);
  });

  it("drops a reply for a scope the caller already left", async () => {
    const reply = deferred<SaveReply>();
    const { queue, onError, onSavingChange } = createQueue(() => reply.promise);

    const oldToken = queue.generation();
    const saving = queue.save(flow, "s1", oldToken);
    expect(queue.saving()).toBe(true);

    // The hook leaves this owner while the write is still open.
    const nextToken = queue.bump();
    expect(nextToken).not.toBe(oldToken);
    expect(queue.isCurrent(oldToken)).toBe(false);
    expect(queue.saving()).toBe(false);

    reply.resolve({ ok: true, data: flow });
    expect(await saving).toBeNull();
    expect(onError).not.toHaveBeenCalled();
    // The bump cleared the flag; the late reply must not raise it again.
    expect(queue.saving()).toBe(false);
    expect(onSavingChange.mock.calls.at(-1)).toEqual([false]);
  });

  it("reports an error only while the scope is still current", async () => {
    const reply = deferred<SaveReply>();
    const { queue, onError } = createQueue(() => reply.promise);

    const saving = queue.save(flow, "s1", queue.generation());
    queue.bump();
    reply.resolve({
      ok: false,
      error: { code: "session-flow-save", message: "late failure" },
    });
    await saving;

    expect(onError).not.toHaveBeenCalled();
  });

  it("does not raise saving for a fire-and-forget write but still flushes it", async () => {
    const reply = deferred<SaveReply>();
    const { queue } = createQueue(() => reply.promise);

    queue.persist(flow, "s1", queue.generation());
    expect(queue.saving()).toBe(false);

    let flushed = false;
    const flushing = queue.flush().then(() => {
      flushed = true;
    });
    await settleMicrotasks();
    expect(flushed).toBe(false);

    reply.resolve({ ok: true, data: flow });
    await flushing;
    expect(flushed).toBe(true);
  });

  it("waits for a write queued after the flush started", async () => {
    const gate = createReplyGate();
    const { queue } = createQueue(gate.saveFlow);
    const token = queue.generation();

    queue.persist(flow, "s1", token);
    let flushed = false;
    const flushing = queue.flush().then(() => {
      flushed = true;
    });

    // The queue keeps waiting while another write joins it.
    queue.persist(flow, "s1", token);
    gate.replies[0]?.resolve({ ok: true, data: flow });
    await settleMicrotasks();
    expect(flushed).toBe(false);

    gate.replies[1]?.resolve({ ok: true, data: flow });
    await flushing;
    expect(flushed).toBe(true);
    expect(gate.saveFlow).toHaveBeenCalledTimes(2);
  });
});
