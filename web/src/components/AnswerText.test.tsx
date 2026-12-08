import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { SourceRef } from "../api.ts";
import { backupsSource, sources } from "../test/fetch.ts";
import { AnswerText } from "./AnswerText.tsx";

describe("AnswerText", () => {
  it("renders known citation numbers as labelled buttons and leaves unknown ones as text", () => {
    const { container } = render(
      <AnswerText
        text="Backups run nightly [1] on the SD card [1, 2]. See also [9]."
        sources={sources}
        activeSource={null}
        snippetId="snippet"
        onCite={() => {}}
      />,
    );

    const buttons = screen.getAllByRole("button");
    expect(buttons.map((b) => b.textContent)).toEqual(["1", "1", "2"]);
    expect(screen.getAllByRole("button", { name: "Source 1: GC-7 Handbook, Maintenance › Backups" })).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Source 2: GC-7 Handbook, Maintenance › Storage" })).toBeVisible();
    expect(container).toHaveTextContent("Backups run nightly [1] on the SD card [1, 2]. See also [9].");
  });

  it("reports clicks and marks the active citation as expanded", async () => {
    const onCite = vi.fn();
    const { rerender } = render(
      <AnswerText text="Kept 30 days [1]." sources={sources} activeSource={null} snippetId="s" onCite={onCite} />,
    );
    const button = screen.getByRole("button", { name: /^Source 1/ });
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(button).toHaveAttribute("aria-controls", "s");

    await userEvent.click(button);
    expect(onCite).toHaveBeenCalledWith(1);

    rerender(<AnswerText text="Kept 30 days [1]." sources={sources} activeSource={1} snippetId="s" onCite={onCite} />);
    expect(screen.getByRole("button", { name: /^Source 1/ })).toHaveAttribute("aria-expanded", "true");
  });

  it("does not repeat the document title when it is also the top heading", () => {
    const source: SourceRef = {
      ...backupsSource,
      documentTitle: "Maintenance",
      headingPath: ["Maintenance", "Calibration"],
    };
    render(<AnswerText text="Calibrate [1]." sources={[source]} activeSource={null} snippetId="s" onCite={() => {}} />);
    expect(screen.getByRole("button", { name: "Source 1: Maintenance, Calibration" })).toBeVisible();
  });

  it("renders no buttons before sources are known", () => {
    render(<AnswerText text="Kept 30 days [1]." sources={[]} activeSource={null} snippetId="s" onCite={() => {}} />);
    expect(screen.queryByRole("button")).toBeNull();
  });
});
