import { describe, expect, it } from "vitest";
import type { PromptSessionAttachment } from "@prompthub/shared/types";
import {
  composeHistoricalAttachmentNote,
  composeSessionAttachmentNote,
  MAX_SESSION_ATTACHMENTS,
  parseSessionAttachments,
  sessionAttachmentRoleLabel,
} from "@prompthub/shared/utils/session-attachments";

function attachment(
  overrides: Partial<PromptSessionAttachment> = {},
): PromptSessionAttachment {
  return {
    id: "a1",
    role: "reference",
    fileName: "saved-1.png",
    label: "开场参考",
    ...overrides,
  };
}

describe("session attachments", () => {
  it("reads valid records tolerantly and normalizes the label", () => {
    expect(
      parseSessionAttachments([
        attachment({ label: "  " }),
        { id: "", role: "reference", fileName: "x.png", label: "bad" },
        { id: "a2", role: "unknown", fileName: "y.png", label: "bad" },
      ]),
    ).toEqual([{ ...attachment(), label: "saved-1" }]);
  });

  it("rejects malformed records at the save boundary", () => {
    expect(() =>
      parseSessionAttachments(
        [attachment({ fileName: "../escape.png" })],
        { strict: true },
      ),
    ).toThrow(/Invalid session attachment/);
    expect(() =>
      parseSessionAttachments(
        [attachment({ id: "same" }), attachment({ id: "same" })],
        { strict: true },
      ),
    ).toThrow(/Duplicate session attachment/);
  });

  it("caps a turn without failing stored history", () => {
    const many = Array.from({ length: MAX_SESSION_ATTACHMENTS + 1 }, (_, index) =>
      attachment({ id: `a${index}`, fileName: `saved-${index}.png` })
    );
    expect(parseSessionAttachments(many)).toHaveLength(MAX_SESSION_ATTACHMENTS);
    expect(() => parseSessionAttachments(many, { strict: true })).toThrow(
      /at most 9 attachments/,
    );
  });

  it("replays earlier descriptions as text without file names", () => {
    const note = composeHistoricalAttachmentNote([
      attachment({ description: "A courier under an awning." }),
    ]);
    expect(note).toContain("Earlier reference images");
    expect(note).toContain("A courier under an awning.");
    expect(note).not.toContain("saved-1.png");
    expect(composeHistoricalAttachmentNote([attachment()])).toBe("");
  });

  it("gives the text model roles and labels but no pixels or file names", () => {
    const note = composeSessionAttachmentNote([
      attachment({
        role: "first",
        label: "开场",
        description: "A courier stands under the awning.",
      }),
      attachment({ id: "a2", role: "last", label: "收尾" }),
    ]);
    expect(note).toContain("first frame: 开场");
    expect(note).toContain("Description: A courier stands under the awning.");
    expect(note).toContain("last frame: 收尾");
    expect(note).not.toContain("saved-1.png");
    expect(note).toContain("pixels are not available");
    expect(sessionAttachmentRoleLabel("reference")).toBe("reference image");
  });
});