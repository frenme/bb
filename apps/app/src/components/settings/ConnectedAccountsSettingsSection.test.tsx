// @vitest-environment jsdom

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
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
  catalog: [] as Array<{
    id: string;
    displayName: string;
    logoUrl: string | null;
    info: { id: string; displayName: string; logoUrl: string | null } | null;
  }>,
  refetch: vi.fn(),
  pool: vi.fn(
    async (_fetchImpl: unknown, _pluginId: string, method: string) => {
      if (method === "account.list") return [];
      return null;
    },
  ),
}));

vi.mock("@/lib/plugin-sdk-hooks", () => ({
  callPluginRpc: (
    fetchImpl: unknown,
    pluginId: string,
    method: string,
    input?: unknown,
  ) => mocks.pool(fetchImpl, pluginId, method, input),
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
  useSystemProviderCatalog: () => ({
    data: mocks.catalog,
    isPending: false,
  }),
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
  mocks.catalog = [];
  mocks.refetch.mockClear();
  mocks.pool.mockReset();
  mocks.pool.mockImplementation(
    async (_fetchImpl: unknown, _pluginId: string, method: string) => {
      if (method === "account.list") return [];
      return null;
    },
  );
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
    expect(screen.queryByRole("heading", { name: "More accounts" })).toBeNull();
    expect(screen.queryByText(/bb pool/)).toBeNull();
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

  it("lists an extra Claude account from the account pool", async () => {
    mocks.catalog = [
      {
        id: "claude-code",
        displayName: "Claude Code",
        logoUrl: "/claude.svg",
        info: {
          id: "claude-code",
          displayName: "Claude Code",
          logoUrl: "/claude.svg",
        },
      },
    ];
    mocks.pool.mockImplementation(
      async (_fetchImpl: unknown, _pluginId: string, method: string) => {
        if (method === "account.list") {
          return [
            {
              id: "22222222-2222-4222-8222-222222222222",
              provider: "claude",
              kind: "oauth",
              label: "Work",
              email: "work@example.com",
              status: "ready",
            },
          ];
        }
        return null;
      },
    );
    render(<ConnectedAccountsSettingsSection />);
    expect(await screen.findByText("work@example.com · Work")).toBeTruthy();
    expect(screen.getByText("Ready")).toBeTruthy();
    expect(screen.queryByText("Connected")).toBeNull();
    expect(
      screen.getByText("These stay separate from the sign-in on this machine."),
    ).toBeTruthy();
    expect(
      document.querySelector('[data-provider-logo="/claude.svg"]'),
    ).not.toBeNull();
  });

  it("starts another Claude login with the account pool command", async () => {
    mocks.pool.mockImplementation(
      async (_fetchImpl: unknown, _pluginId: string, method: string) => {
        if (method === "account.list") return [];
        if (method === "login.start") {
          return {
            sessionId: "11111111-1111-4111-8111-111111111111",
            authorizeUrl: "https://claude.ai/oauth/authorize",
          };
        }
        return null;
      },
    );
    render(<ConnectedAccountsSettingsSection />);
    fireEvent.keyDown(screen.getByRole("button", { name: "Add account" }), {
      key: "Enter",
    });
    fireEvent.click(
      screen.getByRole("menuitem", { name: /Sign in to Claude/ }),
    );
    expect(
      await screen.findByRole("heading", { name: "Sign in to Claude" }),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Sign in at claude.ai, then paste the code from the final page.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/bb pool/)).toBeNull();
    expect(mocks.pool).toHaveBeenCalledWith(
      expect.anything(),
      "account-pool",
      "login.start",
      { kind: "add", label: null, priority: 100 },
    );
  });

  it("removes an extra account with the account pool command", async () => {
    const account = {
      id: "22222222-2222-4222-8222-222222222222",
      provider: "claude",
      kind: "oauth",
      label: "Work",
      email: "work@example.com",
      status: "ready",
    };
    let listed = true;
    mocks.pool.mockImplementation(
      async (_fetchImpl: unknown, _pluginId: string, method: string) => {
        if (method === "account.list") return listed ? [account] : [];
        if (method === "account.remove") {
          listed = false;
          return { removed: true };
        }
        return null;
      },
    );
    render(<ConnectedAccountsSettingsSection />);
    fireEvent.click(await screen.findByRole("button", { name: "Remove Work" }));
    expect(
      await screen.findByRole("heading", { name: "Remove Work?" }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() => {
      expect(screen.queryByText("work@example.com · Work")).toBeNull();
    });
    expect(mocks.pool).toHaveBeenCalledWith(
      expect.anything(),
      "account-pool",
      "account.remove",
      { id: account.id },
    );
  });

  it("says when the account check fails", () => {
    mocks.error = true;
    render(<ConnectedAccountsSettingsSection />);
    expect(screen.getByText("Couldn't load connected accounts.")).toBeTruthy();
  });
});
