import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  LEGACY_FLOW_TEMPLATE,
  createPromptFlow,
} from "@prompthub/core/prompt-flow";
import { parsePromptFlowTemplate } from "@prompthub/core/prompt-flow-template";
import { FLOW_OWNER_CONFLICT_CODE } from "@prompthub/shared/constants/prompt-script-flow";
import {
  PROMPT_FLOW_SCHEMA_VERSION,
  type PromptFlow,
  type PromptFlowTemplate,
  type PromptFlowVersion,
  type PromptSessionIPCReply,
  type PromptUnitMaterials,
} from "@prompthub/shared/types";
import { usePromptFlow } from "../../../src/renderer/components/prompt/usePromptFlow";
import { installWindowMocks } from "../../helpers/window";

const STORED_AT = "2026-12-02T00:00:00.000Z";

/** The brief's two-step template: one required step, one optional dependent. */
const template = parsePromptFlowTemplate({
  id: "demo",
  title: "Demo",
  version: 1,
  steps: [
    { id: "a", title: "A", kind: "text", dependsOn: [] },
    { id: "b", title: "B", kind: "text", optional: true, dependsOn: ["a"] },
  ],
});

/** A linear template with a step behind the optional one, for run gating. */
const chainTemplate = parsePromptFlowTemplate({
  id: "chain",
  title: "Chain",
  version: 1,
  steps: [
    { id: "a", title: "A", kind: "text", dependsOn: [] },
    { id: "b", title: "B", kind: "text", optional: true, dependsOn: ["a"] },
    { id: "c", title: "C", kind: "text", dependsOn: ["b"] },
  ],
});

/** A one-step unit flow: the only kind that carries materials into a version. */
const unitTemplate = parsePromptFlowTemplate({
  id: "unit-demo",
  title: "Unit demo",
  version: 1,
  steps: [{ id: "u", title: "U", kind: "unit", dependsOn: [] }],
});

type FlowReply = PromptSessionIPCReply<PromptFlow | null>;
type SaveReply = PromptSessionIPCReply<PromptFlow>;
type TemplateReply = PromptSessionIPCReply<PromptFlowTemplate | null>;

const getFlow = vi.fn<(id?: string | null) => Promise<FlowReply>>();
const saveFlow = vi.fn<(flow: PromptFlow, id?: string | null) => Promise<SaveReply>>();
const attachFlow = vi.fn<(id: string, ownerSkillId?: string) => Promise<FlowReply>>();
const bindFlowOwner =
  vi.fn<(id: string | null, skillId: string) => Promise<SaveReply>>();
const deleteFlow =
  vi.fn<(id?: string | null) => Promise<PromptSessionIPCReply<{ removed: boolean }>>>();
const flowTemplate = vi.fn<(packId: string) => Promise<TemplateReply>>();

/** A stored flow with one committed first step and its scene settings. */
function storedFlow(
  flowTemplateValue: PromptFlowTemplate,
  text: string,
): PromptFlow {
  const versions: Record<string, PromptFlowVersion[]> = {};
  for (const step of flowTemplateValue.steps) versions[step.id] = [];
  versions[flowTemplateValue.steps[0].id] = [
    { version: 1, text, createdAt: STORED_AT },
  ];
  return {
    schemaVersion: PROMPT_FLOW_SCHEMA_VERSION,
    template: flowTemplateValue,
    versions,
    settings: { [flowTemplateValue.steps[0].id]: { shotCount: 3 } },
  };
}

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

beforeEach(() => {
  vi.clearAllMocks();
  // Every id starts empty; each case adds the row it needs.
  getFlow.mockImplementation(async () => ({ ok: true, data: null }));
  saveFlow.mockImplementation(async (flow: PromptFlow) => ({ ok: true, data: flow }));
  attachFlow.mockImplementation(async () => ({ ok: true, data: null }));
  bindFlowOwner.mockImplementation(async () => ({
    ok: true,
    data: createPromptFlow(template, "skill-a"),
  }));
  deleteFlow.mockImplementation(async () => ({ ok: true, data: { removed: false } }));
  flowTemplate.mockImplementation(async () => ({ ok: true, data: null }));
  installWindowMocks({
    api: {
      promptSession: {
        getFlow,
        saveFlow,
        attachFlow,
        bindFlowOwner,
        deleteFlow,
        flowTemplate,
      },
    },
  });
});

describe("usePromptFlow", () => {
  it("creates an N-step flow from a template and saves under the session id", async () => {
    const { result } = renderHook(() => usePromptFlow("s1"));
    await waitFor(() => expect(getFlow).toHaveBeenCalledWith("s1"));
    await waitFor(() => expect(result.current.loadFailed).toBe(false));

    act(() => result.current.createFromTemplate(template));
    expect(result.current.template?.steps).toHaveLength(2);
    expect(result.current.stepId).toBe("a");
    await waitFor(() =>
      expect(saveFlow).toHaveBeenCalledWith(
        expect.objectContaining({ schemaVersion: PROMPT_FLOW_SCHEMA_VERSION }),
        "s1",
      ),
    );

    act(() => result.current.setStep("a"));
    act(() => result.current.setDraft("A text"));
    await act(async () => {
      await result.current.saveVersion();
    });

    const call = saveFlow.mock.calls.at(-1);
    const saved = call?.[0];
    expect(call?.[1]).toBe("s1");
    expect(saved?.versions.a).toHaveLength(1);
    expect(saved?.versions.a[0]?.text).toBe("A text");
    expect(result.current.versions("a")).toHaveLength(1);
    expect(result.current.draft).toBe("A text");
    expect(result.current.saving).toBe(false);
  });

  it("bumps the flow instance when the flow is created from a template again", async () => {
    const { result } = renderHook(() => usePromptFlow(null));
    await waitFor(() => expect(getFlow).toHaveBeenCalledWith(null));
    const readEpoch = result.current.flowEpoch;

    act(() => result.current.createFromTemplate(template));
    // A run started on the previous instance must not report into this one.
    expect(result.current.flowEpoch).toBeGreaterThan(readEpoch);
    const createdEpoch = result.current.flowEpoch;

    await act(async () => {
      await result.current.reset();
    });
    expect(result.current.flowEpoch).toBeGreaterThan(createdEpoch);
  });

  it("reads an unsaved session from the draft owner", async () => {
    const { result } = renderHook(() => usePromptFlow(null));
    await waitFor(() => expect(getFlow).toHaveBeenCalledWith(null));

    expect(result.current.flow).toBeNull();
    expect(result.current.loading).toBe(false);
    expect(result.current.template).toBeNull();
    expect(result.current.stepId).toBe("");
    expect(result.current.step).toBeNull();
    expect(result.current.draft).toBe("");
    expect(result.current.versions("a")).toEqual([]);
    expect(result.current.settings("a")).toEqual({});
    expect(result.current.canRun("a")).toBe(false);
    expect(result.current.nextStep).toBeNull();
  });

  it("shows the stored flow, its versions, settings and next step", async () => {
    getFlow.mockImplementation(async () => ({
      ok: true,
      data: storedFlow(chainTemplate, "stored a"),
    }));
    const { result } = renderHook(() => usePromptFlow("s1"));
    await waitFor(() => expect(result.current.flow).not.toBeNull());

    expect(result.current.template?.id).toBe("chain");
    expect(result.current.stepId).toBe("a");
    expect(result.current.step?.title).toBe("A");
    expect(result.current.versions("a")[0]?.text).toBe("stored a");
    expect(result.current.versions("b")).toEqual([]);
    expect(result.current.settings("a")).toEqual({ shotCount: 3 });
    expect(result.current.settings("b")).toEqual({});
    expect(result.current.nextStep).toBe("b");
  });

  it("clears the previous flow when the session changes and drops a stale reply", async () => {
    const slowS2 = deferred<FlowReply>();
    getFlow.mockImplementation(async (id?: string | null) => {
      if (id === "s1") return { ok: true, data: storedFlow(chainTemplate, "first a") };
      if (id === "s2") return slowS2.promise;
      return { ok: true, data: storedFlow(chainTemplate, "third a") };
    });
    const { result, rerender } = renderHook(
      ({ id }: { id: string | null }) => usePromptFlow(id),
      { initialProps: { id: "s1" } },
    );
    await waitFor(() => expect(result.current.flow).not.toBeNull());
    act(() => result.current.setDraft("typed on the first session"));
    expect(result.current.draft).toBe("typed on the first session");

    rerender({ id: "s2" });
    await waitFor(() => expect(getFlow).toHaveBeenCalledWith("s2"));
    // The next session starts from its own stored flow, not the earlier draft.
    expect(result.current.flow).toBeNull();
    expect(result.current.draft).toBe("");
    expect(result.current.stepId).toBe("");

    rerender({ id: "s3" });
    await waitFor(() => expect(result.current.flow).not.toBeNull());
    expect(result.current.versions("a")[0]?.text).toBe("third a");

    // The abandoned read answers after the hook moved on; it must not be shown.
    await act(async () => {
      slowS2.resolve({ ok: true, data: storedFlow(chainTemplate, "late second a") });
    });
    expect(result.current.versions("a")[0]?.text).toBe("third a");
  });

  it("freezes writes while the stored flow cannot be read and reload clears the freeze", async () => {
    getFlow.mockImplementation(async () => ({
      ok: true,
      data: storedFlow(chainTemplate, "stored a"),
    }));
    const { result } = renderHook(() => usePromptFlow("s1"));
    await waitFor(() => expect(result.current.flow).not.toBeNull());
    saveFlow.mockClear();

    getFlow.mockImplementation(async () => ({
      ok: false,
      error: { code: "session-flow-read", message: "flow unreadable" },
    }));
    await act(async () => {
      await result.current.reload();
    });
    expect(result.current.loadFailed).toBe(true);
    expect(result.current.error).toBe("flow unreadable");

    act(() => result.current.setStepSettings("a", { shotCount: 5 }));
    act(() => result.current.skipStep("b"));
    await act(async () => {
      await result.current.saveVersion("new a");
    });
    expect(saveFlow).not.toHaveBeenCalled();
    expect(result.current.error).toBe("flow unreadable");
    // Nothing the frozen period offered was adopted either.
    expect(result.current.settings("a")).toEqual({ shotCount: 3 });
    expect(result.current.flow?.skipped).toBeUndefined();
    expect(result.current.versions("a")).toHaveLength(1);

    getFlow.mockImplementation(async () => ({
      ok: true,
      data: storedFlow(chainTemplate, "stored a"),
    }));
    await act(async () => {
      await result.current.reload();
    });
    expect(result.current.loadFailed).toBe(false);
    expect(result.current.error).toBe("");

    act(() => result.current.setStepSettings("a", { shotCount: 5 }));
    await waitFor(() => expect(saveFlow).toHaveBeenCalled());
    expect(saveFlow.mock.calls.at(-1)?.[0].settings?.a?.shotCount).toBe(5);
  });

  it("saves the captured step and leaves another step's draft untouched", async () => {
    getFlow.mockImplementation(async () => ({
      ok: true,
      data: createPromptFlow(chainTemplate),
    }));
    const { result } = renderHook(() => usePromptFlow("s1"));
    await waitFor(() => expect(result.current.flow).not.toBeNull());

    act(() => result.current.setStep("a"));
    act(() => result.current.setDraft("A text"));
    await act(async () => {
      await result.current.saveVersion();
    });
    expect(result.current.versions("a")).toHaveLength(1);

    act(() => result.current.setStep("b"));
    act(() => result.current.setDraft("B text"));
    const slowSave = deferred<SaveReply>();
    saveFlow.mockImplementationOnce(() => slowSave.promise);
    let inFlight: Promise<void> = Promise.resolve();
    act(() => {
      inFlight = result.current.saveVersion();
    });
    expect(result.current.saving).toBe(true);

    // The user moves on while the write is still open.
    act(() => result.current.setStep("a"));
    act(() => result.current.setDraft("A typed again"));
    const writing = saveFlow.mock.calls.at(-1)?.[0];
    await act(async () => {
      slowSave.resolve({ ok: true, data: writing ?? createPromptFlow(chainTemplate) });
      await inFlight;
    });

    expect(result.current.saving).toBe(false);
    expect(result.current.versions("b")).toHaveLength(1);
    expect(result.current.versions("b")[0]?.text).toBe("B text");
    expect(result.current.draft).toBe("A typed again");

    act(() => result.current.setStep("b"));
    expect(result.current.draft).toBe("B text");
  });

  it("refuses a save while a dependency has no version", async () => {
    getFlow.mockImplementation(async () => ({
      ok: true,
      data: createPromptFlow(chainTemplate),
    }));
    const { result } = renderHook(() => usePromptFlow("s1"));
    await waitFor(() => expect(result.current.flow).not.toBeNull());
    saveFlow.mockClear();

    act(() => result.current.setStep("b"));
    act(() => result.current.setDraft("B text"));
    await act(async () => {
      await result.current.saveVersion();
    });

    expect(saveFlow).not.toHaveBeenCalled();
    expect(result.current.error).toContain("unfinished dependencies");
    expect(result.current.versions("b")).toEqual([]);
  });

  it("skips an optional step, runs its dependent, and puts the step back", async () => {
    getFlow.mockImplementation(async () => ({
      ok: true,
      data: createPromptFlow(chainTemplate),
    }));
    const { result } = renderHook(() => usePromptFlow("s1"));
    await waitFor(() => expect(result.current.flow).not.toBeNull());

    expect(result.current.canRun("a")).toBe(true);
    expect(result.current.canRun("c")).toBe(false);
    expect(result.current.nextStep).toBe("a");

    act(() => result.current.setStep("a"));
    act(() => result.current.setDraft("A text"));
    await act(async () => {
      await result.current.saveVersion();
    });

    act(() => result.current.skipStep("a"));
    expect(result.current.error).toContain("cannot be skipped");
    expect(result.current.flow?.skipped).toBeUndefined();

    act(() => result.current.skipStep("b"));
    expect(result.current.error).toBe("");
    expect(result.current.flow?.skipped).toEqual(["b"]);
    expect(result.current.canRun("c")).toBe(true);
    expect(result.current.nextStep).toBe("c");
    await waitFor(() =>
      expect(saveFlow.mock.calls.at(-1)?.[0].skipped).toEqual(["b"]),
    );

    act(() => result.current.setStep("c"));
    act(() => result.current.setDraft("C text"));
    await act(async () => {
      await result.current.saveVersion();
    });
    // A skipped dependency is left out of what the step was written from.
    expect(result.current.versions("c")[0]?.basedOn).toEqual({});

    act(() => result.current.unskipStep("b"));
    expect(result.current.flow?.skipped).toBeUndefined();
    expect(result.current.nextStep).toBe("b");
    await waitFor(() =>
      expect(saveFlow.mock.calls.at(-1)?.[0].skipped).toBeUndefined(),
    );
  });

  it("merges step settings and records unit settings into the version", async () => {
    getFlow.mockImplementation(async () => ({
      ok: true,
      data: createPromptFlow(unitTemplate),
    }));
    const { result } = renderHook(() => usePromptFlow("s1"));
    await waitFor(() => expect(result.current.flow).not.toBeNull());

    const materials: PromptUnitMaterials = {
      mode: "references",
      referenceCount: 2,
      slots: [
        { kind: "reference", index: 1, fileName: "ref-1.png", label: "ref 1" },
        { kind: "reference", index: 2 },
      ],
    };
    act(() => result.current.setStepSettings("u", { durationSeconds: 6 }));
    act(() => result.current.setStepSettings("u", { materials }));
    expect(result.current.settings("u").durationSeconds).toBe(6);
    await waitFor(() =>
      expect(saveFlow.mock.calls.at(-1)?.[0].settings?.u?.durationSeconds).toBe(6),
    );

    act(() => result.current.setDraft("unit text"));
    await act(async () => {
      await result.current.saveVersion();
    });

    const saved = saveFlow.mock.calls.at(-1)?.[0];
    expect(saved?.settings?.u?.materials?.mode).toBe("references");
    expect(saved?.versions.u[0]?.text).toBe("unit text");
    expect(saved?.versions.u[0]?.materials?.slots).toHaveLength(2);
    expect(result.current.versions("u")[0]?.materials?.mode).toBe("references");
  });

  it("offers the skill template until a flow brings its own", async () => {
    flowTemplate.mockImplementation(async () => ({ ok: true, data: template }));
    const { result } = renderHook(() => usePromptFlow(null));
    await waitFor(() => expect(getFlow).toHaveBeenCalledWith(null));

    let loaded: PromptFlowTemplate | null = null;
    await act(async () => {
      loaded = await result.current.loadTemplate("pack-1");
    });
    expect(flowTemplate).toHaveBeenCalledWith("pack-1");
    expect(loaded?.id).toBe("demo");
    expect(result.current.template?.id).toBe("demo");

    flowTemplate.mockImplementation(async () => ({
      ok: false,
      error: { code: "skill-flow-template", message: "flow.json is invalid" },
    }));
    await act(async () => {
      loaded = await result.current.loadTemplate("pack-2");
    });
    expect(loaded).toBeNull();
    expect(result.current.error).toBe("flow.json is invalid");
    expect(result.current.templateFailed).toBe(true);
    // The broken Skill must not keep offering the previous Skill's steps.
    expect(result.current.template).toBeNull();

    // A stored flow keeps the template it was written with.
    getFlow.mockImplementation(async () => ({
      ok: true,
      data: storedFlow(chainTemplate, "stored a"),
    }));
    await act(async () => {
      await result.current.reload();
    });
    expect(result.current.template?.id).toBe("chain");
    // The successful read replaced the failed template read's reason.
    expect(result.current.templateFailed).toBe(false);
    expect(result.current.error).toBe("");
  });

  it("clears the template reason once the Skill's template reads again", async () => {
    flowTemplate.mockImplementation(async () => ({
      ok: false,
      error: { code: "skill-flow-template", message: "flow.json is invalid" },
    }));
    const { result } = renderHook(() => usePromptFlow(null));
    await waitFor(() => expect(getFlow).toHaveBeenCalledWith(null));

    await act(async () => {
      await result.current.loadTemplate("pack-1");
    });
    expect(result.current.templateFailed).toBe(true);
    expect(result.current.error).toBe("flow.json is invalid");

    flowTemplate.mockImplementation(async () => ({ ok: true, data: template }));
    await act(async () => {
      await result.current.loadTemplate("pack-1");
    });
    expect(result.current.templateFailed).toBe(false);
    expect(result.current.error).toBe("");
    expect(result.current.template?.id).toBe("demo");
  });

  it("names a later save failure instead of the template reason", async () => {
    flowTemplate.mockImplementation(async () => ({
      ok: false,
      error: { code: "skill-flow-template", message: "flow.json is invalid" },
    }));
    const { result } = renderHook(() => usePromptFlow(null));
    await waitFor(() => expect(getFlow).toHaveBeenCalledWith(null));
    await act(async () => {
      await result.current.loadTemplate("pack-1");
    });
    expect(result.current.templateFailed).toBe(true);

    saveFlow.mockImplementation(async () => ({
      ok: false,
      error: { code: "flow-save", message: "the flow row could not be written" },
    }));
    act(() => result.current.createFromTemplate(chainTemplate));
    act(() => result.current.setDraft("A text"));
    await act(async () => {
      await result.current.saveVersion();
    });

    // The save failed after the template did, so the banner must name the save.
    expect(result.current.templateFailed).toBe(false);
    expect(result.current.error).toBe("the flow row could not be written");
  });

  it("drops the previous Skill's template while the next one is read", async () => {
    flowTemplate.mockImplementationOnce(async () => ({
      ok: true,
      data: template,
    }));
    const { result } = renderHook(() => usePromptFlow(null));
    await waitFor(() => expect(getFlow).toHaveBeenCalledWith(null));
    await act(async () => {
      await result.current.loadTemplate("pack-1");
    });
    expect(result.current.template?.id).toBe("demo");

    const switched = deferred<TemplateReply>();
    flowTemplate.mockImplementationOnce(() => switched.promise);
    let pending: Promise<PromptFlowTemplate | null> = Promise.resolve(null);
    act(() => {
      pending = result.current.loadTemplate("pack-2");
    });
    // The new selection owns the offer at the request, not when it answers.
    expect(result.current.template).toBeNull();

    await act(async () => {
      switched.resolve({ ok: true, data: chainTemplate });
      await pending;
    });
    expect(result.current.template?.id).toBe("chain");
  });

  it("moves the draft flow to the saved session id", async () => {
    getFlow.mockImplementation(async () => ({
      ok: true,
      data: createPromptFlow(chainTemplate),
    }));
    const { result } = renderHook(() => usePromptFlow(null));
    await waitFor(() => expect(result.current.flow).not.toBeNull());
    attachFlow.mockImplementation(async () => ({
      ok: true,
      data: storedFlow(chainTemplate, "moved a"),
    }));

    let attached = false;
    await act(async () => {
      attached = await result.current.attachToSession(" s9 ");
    });

    expect(attached).toBe(true);
    expect(attachFlow).toHaveBeenCalledWith("s9");
    // The adopted owner is visible in this render, not only in the next prop.
    expect(result.current.flowId).toBe("s9");
    expect(result.current.flow?.versions.a[0]?.text).toBe("moved a");
    expect(result.current.stepId).toBe("a");
    // The move reply carried the flow; the new owner is not read a second time.
    expect(getFlow).not.toHaveBeenCalledWith("s9");
  });

  it("waits for a pending settings write before moving the draft", async () => {
    getFlow.mockImplementation(async () => ({
      ok: true,
      data: createPromptFlow(chainTemplate),
    }));
    const { result } = renderHook(() => usePromptFlow(null));
    await waitFor(() => expect(result.current.flow).not.toBeNull());

    const slowWrite = deferred<SaveReply>();
    saveFlow.mockImplementationOnce(() => slowWrite.promise);
    attachFlow.mockImplementation(async () => ({
      ok: true,
      data: createPromptFlow(chainTemplate),
    }));
    act(() => result.current.setStepSettings("a", { shotCount: 7 }));

    let attaching: Promise<boolean> = Promise.resolve(false);
    act(() => {
      attaching = result.current.attachToSession("s9");
    });
    expect(attachFlow).not.toHaveBeenCalled();

    let attached = false;
    await act(async () => {
      slowWrite.resolve({ ok: true, data: createPromptFlow(chainTemplate) });
      attached = await attaching;
    });
    expect(attached).toBe(true);
    expect(attachFlow).toHaveBeenCalledWith("s9");
  });

  it("does not attach the draft after the owner scope switched", async () => {
    getFlow.mockImplementation(async () => ({
      ok: true,
      data: createPromptFlow(chainTemplate),
    }));
    const { result, rerender } = renderHook(
      ({ flowId }: { flowId: string | null }) => usePromptFlow(flowId),
      { initialProps: { flowId: null as string | null } },
    );
    await waitFor(() => expect(result.current.flow).not.toBeNull());

    const slowWrite = deferred<SaveReply>();
    saveFlow.mockImplementationOnce(() => slowWrite.promise);
    act(() => result.current.setStepSettings("a", { shotCount: 7 }));

    let attaching: Promise<boolean> = Promise.resolve(false);
    act(() => {
      attaching = result.current.attachToSession("s9");
    });
    expect(attachFlow).not.toHaveBeenCalled();

    rerender({ flowId: "s2" });
    await waitFor(() => expect(getFlow).toHaveBeenCalledWith("s2"));

    let attached = true;
    await act(async () => {
      slowWrite.resolve({ ok: true, data: createPromptFlow(chainTemplate) });
      attached = await attaching;
    });

    expect(attached).toBe(false);
    expect(attachFlow).not.toHaveBeenCalled();
    expect(result.current.flowId).toBe("s2");
  });

  it("clears the open save when a template starts a new flow", async () => {
    getFlow.mockImplementation(async () => ({
      ok: true,
      data: createPromptFlow(chainTemplate),
    }));
    const { result } = renderHook(() => usePromptFlow("s1"));
    await waitFor(() => expect(result.current.flow).not.toBeNull());

    const slowSave = deferred<SaveReply>();
    saveFlow.mockImplementationOnce(() => slowSave.promise);
    act(() => result.current.setDraft("A text"));
    let saving: Promise<void> = Promise.resolve();
    act(() => {
      saving = result.current.saveVersion();
    });
    expect(result.current.saving).toBe(true);

    // The user starts the flow over from a Skill template while the write is open.
    act(() => result.current.createFromTemplate(template));
    expect(result.current.saving).toBe(false);
    expect(result.current.template?.id).toBe("demo");

    await act(async () => {
      slowSave.resolve({ ok: true, data: createPromptFlow(chainTemplate) });
      await saving;
    });
    expect(result.current.saving).toBe(false);
    // The abandoned write must not replace the flow the user started.
    expect(result.current.template?.id).toBe("demo");
    expect(result.current.versions("a")).toEqual([]);
    expect(result.current.versions("b")).toEqual([]);
  });

  it("does not offer a required step that a stored flow lists as skipped", async () => {
    // Only a stored document can carry this shape; the gate must still refuse it,
    // because recording the step would be refused for the same reason.
    const requiredSkipped: PromptFlow = {
      ...createPromptFlow(chainTemplate),
      skipped: ["a"],
    };
    getFlow.mockImplementation(async () => ({
      ok: true,
      data: requiredSkipped,
    }));
    const { result } = renderHook(() => usePromptFlow("s1"));
    await waitFor(() => expect(result.current.flow).not.toBeNull());

    expect(result.current.canRun("a")).toBe(false);
    expect(result.current.canRun("b")).toBe(true);

    act(() => result.current.setStep("a"));
    act(() => result.current.setDraft("A text"));
    await act(async () => {
      await result.current.saveVersion();
    });
    expect(result.current.error).toContain("unfinished dependencies");
  });

  it("reloads the target and reports a move that found nothing to move", async () => {
    getFlow.mockImplementation(async (id?: string | null) =>
      id === "s9"
        ? { ok: true, data: null }
        : { ok: true, data: createPromptFlow(chainTemplate) },
    );
    const { result } = renderHook(() => usePromptFlow(null));
    await waitFor(() => expect(result.current.flow).not.toBeNull());
    attachFlow.mockImplementation(async () => ({ ok: true, data: null }));

    let attached = true;
    await act(async () => {
      attached = await result.current.attachToSession("s9");
    });

    expect(attached).toBe(false);
    expect(getFlow).toHaveBeenCalledWith("s9");
    expect(result.current.flowId).toBe("s9");
    expect(result.current.flow).toBeNull();
    expect(result.current.error).toContain("No stored flow was moved");
  });

  it("reports nothing to move without an error when neither side has a flow", async () => {
    const { result } = renderHook(() => usePromptFlow(null));
    await waitFor(() => expect(getFlow).toHaveBeenCalledWith(null));
    attachFlow.mockImplementation(async () => ({ ok: true, data: null }));

    let attached = true;
    await act(async () => {
      attached = await result.current.attachToSession("s9");
    });

    expect(attached).toBe(false);
    expect(result.current.flowId).toBe("s9");
    expect(result.current.flow).toBeNull();
    expect(result.current.error).toBe("");
  });

  it("saves the draft typed in the same tick as the save", async () => {
    getFlow.mockImplementation(async () => ({
      ok: true,
      data: createPromptFlow(chainTemplate),
    }));
    const { result } = renderHook(() => usePromptFlow("s1"));
    await waitFor(() => expect(result.current.flow).not.toBeNull());

    let saving: Promise<void> = Promise.resolve();
    act(() => {
      result.current.setDraft("same tick");
      saving = result.current.saveVersion();
    });
    await act(async () => {
      await saving;
    });

    expect(result.current.error).toBe("");
    expect(result.current.versions("a")).toHaveLength(1);
    expect(result.current.versions("a")[0]?.text).toBe("same tick");
  });

  it("ignores a step the flow does not have", async () => {
    getFlow.mockImplementation(async () => ({
      ok: true,
      data: createPromptFlow(chainTemplate),
    }));
    const { result } = renderHook(() => usePromptFlow("s1"));
    await waitFor(() => expect(result.current.flow).not.toBeNull());

    act(() => result.current.setStep("missing"));
    expect(result.current.stepId).toBe("a");
    expect(result.current.step?.id).toBe("a");

    act(() => result.current.setStep("b"));
    expect(result.current.stepId).toBe("b");
  });

  it("recovers an unreadable flow only through an explicit reset", async () => {
    getFlow.mockImplementation(async () => ({
      ok: false,
      error: { code: "session-flow-read", message: "flow unreadable" },
    }));
    const { result } = renderHook(() => usePromptFlow("s1"));
    await waitFor(() => expect(result.current.loadFailed).toBe(true));

    // A reload is a read; it cannot repair the row, so it stays frozen.
    await act(async () => {
      await result.current.reload();
    });
    expect(result.current.loadFailed).toBe(true);
    expect(deleteFlow).not.toHaveBeenCalled();

    // Reset deletes the stored row on purpose and then re-reads the owner.
    deleteFlow.mockImplementation(async () => {
      getFlow.mockImplementation(async () => ({ ok: true, data: null }));
      return { ok: true, data: { removed: true } };
    });
    await act(async () => {
      await result.current.reset();
    });

    expect(deleteFlow).toHaveBeenCalledWith("s1");
    expect(result.current.loadFailed).toBe(false);
    expect(result.current.error).toBe("");
    expect(result.current.flow).toBeNull();
  });

  it("keeps drafts on reload and drops them on reset", async () => {
    getFlow.mockImplementation(async () => ({
      ok: true,
      data: storedFlow(chainTemplate, "stored a"),
    }));
    const { result } = renderHook(() => usePromptFlow("s1"));
    await waitFor(() => expect(result.current.flow).not.toBeNull());
    saveFlow.mockClear();

    act(() => result.current.setDraft("uncommitted a"));
    await act(async () => {
      await result.current.reload();
    });
    expect(result.current.draft).toBe("uncommitted a");
    expect(result.current.versions("a")[0]?.text).toBe("stored a");

    // The stored row is gone after the reset, so the flow starts empty.
    deleteFlow.mockImplementation(async () => {
      getFlow.mockImplementation(async () => ({ ok: true, data: null }));
      return { ok: true, data: { removed: true } };
    });
    await act(async () => {
      await result.current.reset();
    });
    expect(deleteFlow).toHaveBeenCalledWith("s1");
    expect(result.current.draft).toBe("");
    expect(result.current.flow).toBeNull();
    expect(result.current.versions("a")).toEqual([]);
    expect(saveFlow).not.toHaveBeenCalled();
  });

  it("puts a stored version into the editor without writing one", async () => {
    getFlow.mockImplementation(async () => ({
      ok: true,
      data: storedFlow(chainTemplate, "stored a"),
    }));
    const { result } = renderHook(() => usePromptFlow("s1"));
    await waitFor(() => expect(result.current.flow).not.toBeNull());
    saveFlow.mockClear();

    act(() => result.current.loadVersionToDraft("stored a"));
    expect(result.current.draft).toBe("stored a");
    expect(saveFlow).not.toHaveBeenCalled();

    await act(async () => {
      await result.current.saveVersion();
    });
    expect(result.current.versions("a")).toHaveLength(2);
    expect(result.current.versions("a")[1]?.text).toBe("stored a");
  });

  it("lists each step's versions newest first", async () => {
    const flow = createPromptFlow(chainTemplate);
    flow.versions.a = [
      { version: 1, text: "first", createdAt: STORED_AT },
      { version: 2, text: "second", createdAt: STORED_AT },
    ];
    getFlow.mockImplementation(async () => ({ ok: true, data: flow }));
    const { result } = renderHook(() => usePromptFlow("s1"));
    await waitFor(() => expect(result.current.flow).not.toBeNull());

    // The card reads versions[0] as the newest, so the hook must not hand it
    // the stored order.
    expect(result.current.versions("a").map((entry) => entry.version)).toEqual([
      2, 1,
    ]);
    expect(result.current.versions("a")[0]?.text).toBe("second");
  });

  it("saves a run to the step it started on, not the selected one", async () => {
    getFlow.mockImplementation(async () => ({
      ok: true,
      data: createPromptFlow(chainTemplate),
    }));
    const { result } = renderHook(() => usePromptFlow("s1"));
    await waitFor(() => expect(result.current.flow).not.toBeNull());

    // The user opened another step while the run was still finishing.
    act(() => result.current.setStep("b"));
    await act(async () => {
      await result.current.saveVersion("A run text", undefined, "a");
    });

    expect(result.current.versions("a")[0]?.text).toBe("A run text");
    expect(result.current.versions("b")).toEqual([]);
    expect(result.current.draft).toBe("");
    act(() => result.current.setStep("a"));
    expect(result.current.draft).toBe("A run text");
  });

  it("writes a draft to a step the user is not editing", async () => {
    getFlow.mockImplementation(async () => ({
      ok: true,
      data: createPromptFlow(chainTemplate),
    }));
    const { result } = renderHook(() => usePromptFlow("s1"));
    await waitFor(() => expect(result.current.flow).not.toBeNull());

    act(() => result.current.setStep("b"));
    act(() => result.current.setStepDraft("a", "A partial run"));

    expect(result.current.draft).toBe("");
    act(() => result.current.setStep("a"));
    expect(result.current.draft).toBe("A partial run");
  });

  it("treats a whitespace-only session id as the unsaved draft", async () => {
    const { result } = renderHook(() => usePromptFlow("   "));
    await waitFor(() => expect(getFlow).toHaveBeenCalledWith(null));
    expect(result.current.flowId).toBeNull();

    act(() => result.current.createFromTemplate(template));
    await waitFor(() =>
      expect(saveFlow).toHaveBeenCalledWith(expect.anything(), null),
    );
  });

  it("keeps the latest skill template when an older reply answers late", async () => {
    const slow = deferred<TemplateReply>();
    flowTemplate.mockImplementationOnce(() => slow.promise);
    const { result } = renderHook(() => usePromptFlow(null));
    await waitFor(() => expect(getFlow).toHaveBeenCalledWith(null));

    let firstRead: Promise<PromptFlowTemplate | null> = Promise.resolve(null);
    act(() => {
      firstRead = result.current.loadTemplate("pack-slow");
    });

    flowTemplate.mockImplementationOnce(async () => ({
      ok: true,
      data: template,
    }));
    let second: PromptFlowTemplate | null = null;
    await act(async () => {
      second = await result.current.loadTemplate("pack-fast");
    });
    expect(second?.id).toBe("demo");
    expect(result.current.template?.id).toBe("demo");

    let late: PromptFlowTemplate | null = template;
    await act(async () => {
      slow.resolve({ ok: true, data: chainTemplate });
      late = await firstRead;
    });
    expect(late).toBeNull();
    expect(result.current.template?.id).toBe("demo");
  });

  it("creates a flow owned by the selected Skill", async () => {
    const { result } = renderHook(() => usePromptFlow(null));
    await waitFor(() => expect(getFlow).toHaveBeenCalledWith(null));

    act(() => result.current.createFromTemplate(template, " skill-a "));

    expect(result.current.flow?.ownerSkillId).toBe("skill-a");
    expect(result.current.ownerSkillId).toBe("skill-a");
    expect(result.current.ownerUnknown).toBe(false);
    await waitFor(() =>
      expect(saveFlow).toHaveBeenCalledWith(
        expect.objectContaining({ ownerSkillId: "skill-a" }),
        null,
      ),
    );
  });

  it("binds an unowned flow and clears the owner-missing state", async () => {
    getFlow.mockImplementation(async () => ({
      ok: true,
      data: createPromptFlow(template),
    }));
    const { result } = renderHook(() => usePromptFlow("s1"));
    await waitFor(() => expect(result.current.flow).not.toBeNull());

    expect(result.current.ownerSkillId).toBeNull();
    expect(result.current.ownerUnknown).toBe(true);
    bindFlowOwner.mockImplementation(async () => ({
      ok: true,
      data: createPromptFlow(template, "skill-a"),
    }));

    let bound = false;
    await act(async () => {
      bound = await result.current.bindOwner(" skill-a ");
    });

    expect(bound).toBe(true);
    expect(bindFlowOwner).toHaveBeenCalledWith("s1", "skill-a");
    expect(result.current.flow?.ownerSkillId).toBe("skill-a");
    expect(result.current.ownerSkillId).toBe("skill-a");
    expect(result.current.ownerUnknown).toBe(false);
    expect(result.current.error).toBe("");
  });

  it("keeps an unowned flow unowned when the bind is refused", async () => {
    getFlow.mockImplementation(async () => ({
      ok: true,
      data: createPromptFlow(template),
    }));
    const { result } = renderHook(() => usePromptFlow(null));
    await waitFor(() => expect(result.current.flow).not.toBeNull());
    bindFlowOwner.mockImplementation(async () => ({
      ok: false,
      error: {
        code: FLOW_OWNER_CONFLICT_CODE,
        message: "Session flow already belongs to Skill skill-b",
      },
    }));

    let bound = true;
    await act(async () => {
      bound = await result.current.bindOwner("skill-a");
    });

    expect(bound).toBe(false);
    expect(bindFlowOwner).toHaveBeenCalledWith(null, "skill-a");
    expect(result.current.ownerUnknown).toBe(true);
    expect(result.current.error).toContain("skill-b");
    // The conflict keeps its own code so the banner can name it.
    expect(result.current.errorCode).toBe(FLOW_OWNER_CONFLICT_CODE);
  });

  it("refuses to bind a blank Skill id", async () => {
    getFlow.mockImplementation(async () => ({
      ok: true,
      data: createPromptFlow(template),
    }));
    const { result } = renderHook(() => usePromptFlow("s1"));
    await waitFor(() => expect(result.current.flow).not.toBeNull());

    let bound = true;
    await act(async () => {
      bound = await result.current.bindOwner("   ");
    });

    expect(bound).toBe(false);
    expect(bindFlowOwner).not.toHaveBeenCalled();
    expect(result.current.error).toMatch(/Skill/i);
    expect(result.current.ownerUnknown).toBe(true);
  });

  it("attaches the draft with its stored owner", async () => {
    getFlow.mockImplementation(async () => ({
      ok: true,
      data: createPromptFlow(template, "skill-a"),
    }));
    const { result } = renderHook(() => usePromptFlow(null));
    await waitFor(() => expect(result.current.flow).not.toBeNull());
    attachFlow.mockImplementation(async () => ({
      ok: true,
      data: storedFlow(template, "moved a"),
    }));

    let attached = false;
    await act(async () => {
      attached = await result.current.attachToSession("s9", "skill-b");
    });

    expect(attached).toBe(true);
    // The stored owner wins over the current selection.
    expect(attachFlow).toHaveBeenCalledWith("s9", "skill-a");
  });

  it("surfaces an attach conflict and leaves the draft in place", async () => {
    getFlow.mockImplementation(async () => ({
      ok: true,
      data: createPromptFlow(template),
    }));
    const { result } = renderHook(() => usePromptFlow(null));
    await waitFor(() => expect(result.current.flow).not.toBeNull());
    const draft = result.current.flow;
    attachFlow.mockImplementation(async () => ({
      ok: false,
      error: {
        code: FLOW_OWNER_CONFLICT_CODE,
        message:
          "Session flow belongs to Skill skill-b; refusing to attach it to skill-a",
      },
    }));

    let attached = true;
    await act(async () => {
      attached = await result.current.attachToSession("s9", "skill-a");
    });

    expect(attached).toBe(false);
    expect(attachFlow).toHaveBeenCalledWith("s9", "skill-a");
    expect(result.current.error).toContain("skill-b");
    expect(result.current.errorCode).toBe(FLOW_OWNER_CONFLICT_CODE);
    // Nothing moved: the draft is still the current owner.
    expect(result.current.flowId).toBeNull();
    expect(result.current.flow).toBe(draft);
  });

  it("treats a legacy four-stage flow as owned without a Skill", async () => {
    getFlow.mockImplementation(async () => ({
      ok: true,
      data: createPromptFlow(LEGACY_FLOW_TEMPLATE),
    }));
    const { result } = renderHook(() => usePromptFlow("s1"));
    await waitFor(() => expect(result.current.flow).not.toBeNull());

    expect(result.current.ownerSkillId).toBeNull();
    expect(result.current.ownerUnknown).toBe(false);
  });

  it("refuses to bind a flow that could not be read", async () => {
    getFlow.mockImplementation(async () => ({
      ok: false,
      error: { code: "session-flow-read", message: "flow unreadable" },
    }));
    const { result } = renderHook(() => usePromptFlow("s1"));
    await waitFor(() => expect(result.current.loadFailed).toBe(true));

    let bound = true;
    await act(async () => {
      bound = await result.current.bindOwner("skill-a");
    });

    expect(bound).toBe(false);
    expect(bindFlowOwner).not.toHaveBeenCalled();
    expect(result.current.error).toBe("flow unreadable");
    expect(result.current.loadFailed).toBe(true);
  });

  it("refuses to bind when no flow exists yet", async () => {
    const { result } = renderHook(() => usePromptFlow("s1"));
    await waitFor(() => expect(result.current.loading).toBe(false));

    let bound = true;
    await act(async () => {
      bound = await result.current.bindOwner("skill-a");
    });

    expect(bound).toBe(false);
    expect(bindFlowOwner).not.toHaveBeenCalled();
    expect(result.current.error).toBe("There is no flow to bind");
  });

  it("drops a bind reply for an owner the user already left", async () => {
    getFlow.mockImplementation(async () => ({
      ok: true,
      data: createPromptFlow(template),
    }));
    const reply = deferred<SaveReply>();
    bindFlowOwner.mockImplementation(() => reply.promise);
    const { result, rerender } = renderHook(
      ({ id }: { id: string | null }) => usePromptFlow(id),
      { initialProps: { id: "s1" as string | null } },
    );
    await waitFor(() => expect(result.current.flow).not.toBeNull());

    let pending: Promise<boolean> = Promise.resolve(false);
    act(() => {
      pending = result.current.bindOwner("skill-a");
    });
    await waitFor(() =>
      expect(bindFlowOwner).toHaveBeenCalledWith("s1", "skill-a"),
    );

    rerender({ id: "s2" });
    await waitFor(() => expect(result.current.flowId).toBe("s2"));
    expect(result.current.flow?.ownerSkillId).toBeUndefined();

    let bound = true;
    await act(async () => {
      reply.resolve({ ok: true, data: createPromptFlow(template, "skill-a") });
      bound = await pending;
    });

    expect(bound).toBe(false);
    // The new session's unowned flow is not adopted as the old bind's result.
    expect(result.current.flow?.ownerSkillId).toBeUndefined();
    expect(result.current.error).toBe("");
  });

  it("holds an edit made during a bind and replays it on the bound flow", async () => {
    getFlow.mockImplementation(async () => ({
      ok: true,
      data: createPromptFlow(template),
    }));
    const reply = deferred<SaveReply>();
    bindFlowOwner.mockImplementation(() => reply.promise);
    const { result } = renderHook(() => usePromptFlow("s1"));
    await waitFor(() => expect(result.current.flow).not.toBeNull());

    let pending: Promise<boolean> = Promise.resolve(false);
    act(() => {
      pending = result.current.bindOwner("skill-a");
    });
    await waitFor(() =>
      expect(bindFlowOwner).toHaveBeenCalledWith("s1", "skill-a"),
    );

    // The edit is typed while the binding is open; writing it now would store a
    // flow without the owner the bind is recording.
    act(() => result.current.skipStep("b"));
    expect(saveFlow).not.toHaveBeenCalled();
    expect(result.current.flow?.skipped ?? []).toEqual([]);

    let bound = false;
    await act(async () => {
      reply.resolve({ ok: true, data: createPromptFlow(template, "skill-a") });
      bound = await pending;
    });

    expect(bound).toBe(true);
    expect(result.current.flow?.ownerSkillId).toBe("skill-a");
    expect(result.current.flow?.skipped).toEqual(["b"]);
    await waitFor(() =>
      expect(saveFlow).toHaveBeenCalledWith(
        expect.objectContaining({
          ownerSkillId: "skill-a",
          skipped: ["b"],
        }),
        "s1",
      ),
    );
  });

  it("drops an edit held during a refused bind and keeps the conflict", async () => {
    getFlow.mockImplementation(async () => ({
      ok: true,
      data: createPromptFlow(template),
    }));
    const reply = deferred<SaveReply>();
    bindFlowOwner.mockImplementation(() => reply.promise);
    const { result } = renderHook(() => usePromptFlow("s1"));
    await waitFor(() => expect(result.current.flow).not.toBeNull());
    saveFlow.mockClear();

    let pending: Promise<boolean> = Promise.resolve(false);
    act(() => {
      pending = result.current.bindOwner("skill-a");
    });
    await waitFor(() =>
      expect(bindFlowOwner).toHaveBeenCalledWith("s1", "skill-a"),
    );

    // The edit is typed while the binding is open, so it is held, not written.
    act(() => result.current.skipStep("b"));
    expect(saveFlow).not.toHaveBeenCalled();
    expect(result.current.flow?.skipped).toBeUndefined();

    let bound = true;
    await act(async () => {
      reply.resolve({
        ok: false,
        error: {
          code: FLOW_OWNER_CONFLICT_CODE,
          message: "Session flow already belongs to Skill skill-b",
        },
      });
      bound = await pending;
    });

    expect(bound).toBe(false);
    // A refused bind keeps the flow it had: the held edit was computed from the
    // unbound flow, so replaying it would store that flow and drop the notice.
    expect(result.current.flow?.ownerSkillId).toBeUndefined();
    expect(result.current.flow?.skipped).toBeUndefined();
    expect(saveFlow).not.toHaveBeenCalled();
    expect(result.current.ownerUnknown).toBe(true);
    expect(result.current.errorCode).toBe(FLOW_OWNER_CONFLICT_CODE);
    expect(result.current.error).toContain("skill-b");
  });
});
