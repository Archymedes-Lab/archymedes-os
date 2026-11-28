import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import VaultDrivePage from "../app/vault/drive/page";

describe("Drive picker page", () => {
  it("explains what the vault can see and stays disabled until Google is configured", () => {
    render(<VaultDrivePage />);
    expect(screen.getByRole("heading", { name: "Choose Drive files for your vault" })).toBeTruthy();
    expect(screen.getByText(/never sees your whole Drive/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Choose files" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole("status").textContent).toContain("not set up yet");
  });
});
