// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { Host, ProviderInfo } from "@bb/domain";
import type { SystemProviderState } from "@bb/server-contract";
import { makeProviderInfo } from "@bb/test-helpers/domain-fixtures";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ConnectedAccountsSettingsSection,
  connectedAccountRows,
  sharedAccountFailure,
} from "./ConnectedAccountsSettingsSection";

const mocks = vi.hoisted(() => ({
  providers: [] as ProviderInfo[],
  states: [] as SystemProviderState[],
  pending: false,
  error: false,
  fetching: false,
  hostsPending: false,
  hostsError: false,
  hosts: [
    {
      id: "host_local",
      name: "This Mac",
      status: "connected",
      type: "persistent",
    },
  ] as Host[],
  refetch: vi.fn(),
}));

vi.mock("@/hooks/queries/host-queries", () => ({
  useHosts: () => ({
    isPending: mocks.hostsPending,
    isError: mocks.hostsError,
    isSuccess: !mocks.hostsPending && !mocks.hostsError,
    data: mocks.hostsPending || mocks.hostsError ? undefined : mocks.hosts,
  }),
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
  account: {
    email?: string | null;
    loginCommand?: string | null;
    plan?: string | null;
    statusMessage?: string | null;
  } = {},
): SystemProviderState {
  return {
    providerId,
    displayName,
    status,
    statusMessage: account.statusMessage ?? null,
    accountEmail: account.email ?? null,
    planLabel: account.plan ?? null,
    installedVersion: null,
    minimumSupportedVersion: null,
    canInstall: false,
    canUpdate: false,
    loginCommand: account.loginCommand ?? null,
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
  mocks.hostsError = false;
  mocks.hosts = [
    {
      id: "host_local",
      name: "This Mac",
      status: "connected",
      type: "persistent",
    },
  ];
  mocks.refetch.mockClear();
});

describe("connectedAccountRows", () => {
  it("keeps installed agents and puts signed-in accounts first", () => {
    expect(
      connectedAccountRows([
        state("codex", "Codex", "unauthenticated"),
        state("opencode", "opencode", "not_installed"),
        state("echo", "Echo", "ready"),
        state("pi", "Pi", "ready", { loginCommand: "pi" }),
        state("acp-cursor", "Cursor", "ready", {
          email: "ada@example.com",
          plan: "Pro",
        }),
        state("claude-code", "Claude Code", "ready", {
          email: "grace@example.com",
        }),
      ]).map((row) => row.providerId),
    ).toEqual(["claude-code", "acp-cursor", "pi", "codex"]);
  });
});

describe("sharedAccountFailure", () => {
  it("leaves a single unknown agent as its own row", () => {
    expect(
      sharedAccountFailure([
        state("acp-cursor", "Cursor", "unknown", {
          statusMessage: "Machine is paused.",
        }),
      ]),
    ).toBeNull();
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
        loginCommand: "cursor-agent login",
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
    mocks.states = [state("pi", "Pi", "ready", { loginCommand: "pi" })];
    render(<ConnectedAccountsSettingsSection />);
    expect(screen.getByText("Ready")).toBeTruthy();
    expect(screen.queryByText("Signed in")).toBeNull();
    expect(screen.queryByText("Connected")).toBeNull();
  });

  it("says when no machine is connected", () => {
    mocks.hosts = [];
    mocks.states = [
      state("acp-cursor", "Cursor", "ready", {
        email: "ada@example.com",
        loginCommand: "cursor-agent login",
      }),
    ];
    render(<ConnectedAccountsSettingsSection />);
    expect(
      screen.getByText(
        "No machine is connected, so agent accounts can't be checked.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText("ada@example.com")).toBeNull();
    expect(screen.queryByText(/each machine/)).toBeNull();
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

  it("keeps an offline machine from showing another machine's accounts", () => {
    mocks.hosts = [
      {
        id: "host_local",
        name: "This Mac",
        status: "connected",
        type: "persistent",
      },
      {
        id: "host_box",
        name: "Build box",
        status: "disconnected",
        type: "persistent",
      },
    ];
    mocks.states = [
      state("acp-cursor", "Cursor", "ready", {
        email: "ada@example.com",
        loginCommand: "cursor-agent login",
      }),
    ];
    render(<ConnectedAccountsSettingsSection />);
    const online = screen.getByRole("group", { name: "This Mac" });
    const offline = screen.getByRole("group", { name: "Build box" });
    expect(online.textContent).toContain("ada@example.com");
    expect(offline.textContent).toContain(
      "Offline. Agent accounts can't be checked.",
    );
    expect(offline.textContent).not.toContain("ada@example.com");
  });

  it("shows one machine-wide failure instead of a row per agent", () => {
    mocks.states = [
      state("acp-cursor", "Cursor", "unknown", {
        statusMessage: "Machine is paused.",
      }),
      state("claude-code", "Claude Code", "unknown", {
        statusMessage: "Machine is paused.",
      }),
    ];
    render(<ConnectedAccountsSettingsSection />);
    expect(screen.getByText("Machine is paused.")).toBeTruthy();
    expect(screen.queryByText("Cursor")).toBeNull();
    expect(screen.queryByText("Claude Code")).toBeNull();
  });

  it("says when the account check fails", () => {
    mocks.error = true;
    render(<ConnectedAccountsSettingsSection />);
    expect(screen.getByText("Couldn't load connected accounts.")).toBeTruthy();
  });
});
