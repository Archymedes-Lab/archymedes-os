import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import DesignSystem from "../app/design/page";
import { metadata } from "../app/design/layout";

describe("design system page", () => {
  it("documents tokens, components, the content map and what each role expects; kept out of search", () => {
    render(<DesignSystem />);
    for (const h of ["Principles", "Tokens", "Components", "Content map", "What each person expects", "Writing"]) expect(screen.getByRole("heading", { name: h })).toBeInTheDocument();
    expect(screen.getByRole("rowheader", { name: "Compass" })).toBeInTheDocument();
    expect(screen.getByRole("rowheader", { name: "Auditor" })).toBeInTheDocument();
    expect(screen.getAllByRole("article").length).toBeGreaterThanOrEqual(14);
    expect(metadata.robots).toMatchObject({ index: false });
  });
});
