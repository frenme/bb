// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ProviderInfo } from "@bb/domain";
import type { SystemProviderState } from "@bb/server-contract";
import { makeProviderInfo } from "@bb/test-helpers/domain-fixtures";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ConnectedAccountsSettingsSection,
  connectedAccountRows,
} from "./ConnectedAccountsSettingsSection";

const mocks = vi.hoisted(() => ({
  providers: [] as ProviderInfo[],
  states: [] as SystemProviderState[],
  pending: false,
  error: false,
  fetching: false,
  hostsPending: false,
  host: { id: "host_local", name: "This Mac" } as {
    id: string;
    name: string;
  } | null,
  refetch: vi.fn(),
}));

vi.mock("@/hooks/queries/host-queries", () => ({
  useHosts: () => ({
    isPending: mocks.hostsPending,
    isSuccess: !mocks.hostsPending,
    data: mocks.hostsPending ? undefined : [],
  }),
  usePrimaryHost: () => mocks.host,
}));

vi.mock("@/hooks/queries/system-queries", () => ({
  useSystemProviders: () => ({ data: mocks.providers, isPending: false }),
  useSystemProviderCatalog: () => ({ data: [], isPending: false }),
  useSystemProviderStates: () => ({
    data: mocks.error ? undefined : { providers: mocks.states },
    isPending: mocks.pending,
    isError: mocks.error,
    isFetching: mocks.fetching,
    refetch: mocks.refetch,
  }),
}));

function state(
  providerId: string,
  displayName: string,
  status: SystemProviderState["status"],
  account: { email?: string | null; plan?: string | null } = {},
): SystemProviderState {
  return {
    providerId,
    displayName,
    status,
    statusMessage: null,
    accountEmail: account.email ?? null,
    planLabel: account.plan ?? null,
    installedVersion: null,
    minimumSupportedVersion: null,
    canInstall: false,
    canUpdate: false,
    loginCommand: null,
    localLoginCommand: null,
    internal_DO_NOT_USE_guidedSignIn: false,
    internal_DO_NOT_USE_setupGuidePlanLabel: null,
  };
}

afterEach(() => {
  cleanup();
  mocks.providers = [];
  mocks.states = [];
  mocks.pending = false;
  mocks.error = false;
  mocks.fetching = false;
  mocks.hostsPending = false;
  mocks.host = { id: "host_local", name: "This Mac" };
  mocks.refetch.mockClear();
});

describe("connectedAccountRows", () => {
  it("keeps installed agents and puts signed-in accounts first", () => {
    expect(
      connectedAccountRows([
        state("codex", "Codex", "unauthenticated"),
        state("opencode", "opencode", "not_installed"),
        state("acp-cursor", "Cursor", "ready", {
          email: "ada@example.com",
          plan: "Pro",
        }),
        state("claude-code", "Claude Code", "ready", {
          email: "grace@example.com",
        }),
      ]).map((row) => row.providerId),
    ).toEqual(["claude-code", "acp-cursor", "codex"]);
  });
});

describe("ConnectedAccountsSettingsSection", () => {
  it("shows each connected account and a signed-out agent", () => {
    mocks.providers = [
      makeProviderInfo({
        id: "acp-cursor",
        displayName: "Cursor",
        logoUrl: "/cursor.svg",
      }),
      makeProviderInfo({
        id: "claude-code",
        displayName: "Claude Code",
        logoUrl: null,
      }),
    ];
    mocks.states = [
      state("codex", "Codex", "unauthenticated"),
      state("opencode", "opencode", "not_installed"),
      state("acp-cursor", "Cursor", "ready", {
        email: "ada@example.com",
        plan: "Pro",
      }),
      state("claude-code", "Claude Code", "expired", {
        email: "grace@example.com",
      }),
    ];

    render(<ConnectedAccountsSettingsSection />);

    const section = screen
      .getByRole("heading", { name: "Connected accounts" })
      .closest("section");
    expect(section?.textContent).toContain("ada@example.com · Pro");
    expect(section?.textContent).toContain(
      "grace@example.com · Session expired",
    );
    expect(section?.textContent).toContain("Signed out");
    expect(section?.textContent).toContain("This Mac");
    expect(section?.textContent).not.toContain("opencode");
    expect(
      section?.querySelector('[data-provider-logo="/cursor.svg"]'),
    ).not.toBeNull();
  });

  it("refreshes the account list", () => {
    render(<ConnectedAccountsSettingsSection />);
    fireEvent.click(
      screen.getByRole("button", { name: "Refresh connected accounts" }),
    );
    expect(mocks.refetch).toHaveBeenCalledOnce();
  });

  it("labels a ready agent without an account as Ready", () => {
    mocks.states = [state("pi", "Pi", "ready")];
    render(<ConnectedAccountsSettingsSection />);
    expect(screen.getByText("Ready")).toBeTruthy();
    expect(screen.queryByText("Signed in")).toBeNull();
    expect(screen.queryByText("Connected")).toBeNull();
  });

  it("says when no machine is connected", () => {
    mocks.host = null;
    mocks.states = [
      state("acp-cursor", "Cursor", "ready", { email: "ada@example.com" }),
    ];
    render(<ConnectedAccountsSettingsSection />);
    expect(
      screen.getByText(
        "No machine is connected, so agent accounts can't be checked.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText("ada@example.com")).toBeNull();
    expect(
      screen
        .getByRole("button", { name: "Refresh connected accounts" })
        .hasAttribute("disabled"),
    ).toBe(true);
  });

  it("says when no agent is installed", () => {
    mocks.states = [state("acp-cursor", "Cursor", "not_installed")];
    render(<ConnectedAccountsSettingsSection />);
    expect(
      screen.getByText("No agent accounts are connected on this machine."),
    ).toBeTruthy();
  });

  it("says when accounts are still loading", () => {
    mocks.pending = true;
    mocks.error = true;
    render(<ConnectedAccountsSettingsSection />);
    expect(screen.getByText("Loading accounts…")).toBeTruthy();
  });

  it("says when the account check fails", () => {
    mocks.error = true;
    render(<ConnectedAccountsSettingsSection />);
    expect(screen.getByText("Couldn't load connected accounts.")).toBeTruthy();
  });
});
