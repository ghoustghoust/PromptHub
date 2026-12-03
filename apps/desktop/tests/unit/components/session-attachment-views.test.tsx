import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  SessionDraftAttachments,
  SessionMessageAttachments,
} from "../../../src/renderer/components/prompt/SessionAttachmentViews";
import { renderWithI18n } from "../../helpers/i18n";

const attachments = [
  { id: "a1", role: "first" as const, fileName: "saved-first.png", label: "开场" },
  { id: "a2", role: "reference" as const, fileName: "saved-ref.png", label: "参考" },
];

describe("session attachment views", () => {
  it("shows a thumbnail for every draft attachment", async () => {
    await renderWithI18n(
      <SessionDraftAttachments
        attachments={attachments}
        disabled={false}
        describingId={null}
        onRoleChange={vi.fn()}
        onRemove={vi.fn()}
        onDescribe={vi.fn()}
      />,
    );

    const thumbnails = screen.getAllByRole("img");
    expect(thumbnails).toHaveLength(2);
    expect(thumbnails[0]).toHaveAttribute(
      "src",
      expect.stringContaining("saved-first.png"),
    );
    expect(screen.getByText("开场")).toBeInTheDocument();
  });

  it("keeps thumbnails in the delivered attachment list", async () => {
    await renderWithI18n(
      <SessionMessageAttachments attachments={attachments} variant="assistant" />,
    );

    expect(screen.getAllByRole("img")).toHaveLength(2);
    expect(screen.getByText("Attachment list")).toBeInTheDocument();
    expect(screen.getByText(/开场/)).toBeInTheDocument();
    expect(screen.getByText(/参考/)).toBeInTheDocument();
  });
});