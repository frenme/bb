import { useCallback, useEffect, useRef, useState } from "react";
import type { Host, ProviderInfo } from "@bb/domain";
import type {
  SystemProviderCatalogEntry,
  SystemProviderState,
} from "@bb/server-contract";
import { Button } from "@bb/shared-ui/button";
import { COARSE_POINTER_ICON_SIZE_CLASS } from "@bb/shared-ui/coarse-pointer-sizing";
import { cn } from "@bb/shared-ui/lib/utils";
import {
  SettingsBadge,
  SettingsRow,
  SettingsRowList,
  SettingsSection,
} from "@bb/shared-ui/settings-section";
import { ProviderIcon } from "@/components/plugin/ProviderIcon";
import {
  ConnectedAccountPool,
  ConnectedAccountPoolRows,
} from "./ConnectedAccountPool";
import { useHosts } from "@/hooks/queries/host-queries";
import {
  useSystemProviderCatalog,
  useSystemProviders,
  useSystemProviderStates,
} from "@/hooks/queries/system-queries";

const ACCOUNT_STATUS_RANK: Record<SystemProviderState["status"], number> = {
  ready: 0,
  expired: 1,
  unauthenticated: 2,
  unsupported_version: 3,
  unknown: 4,
  not_installed: 5,
};

export function connectedAccountIdentity(state: SystemProviderState): string {
  return [state.accountEmail, state.planLabel]
    .filter((part): part is string => part !== null && part !== "")
    .join(" · ");
}

export function isListedAccount(state: SystemProviderState): boolean {
  if (state.status === "not_installed") return false;
  return !(
    state.status === "ready" &&
    connectedAccountIdentity(state) === "" &&
    state.loginCommand === null
  );
}

export function connectedAccountRows(
  states: readonly SystemProviderState[],
): SystemProviderState[] {
  return states
    .filter(isListedAccount)
    .slice()
    .sort((left, right) => {
      const byStatus =
        ACCOUNT_STATUS_RANK[left.status] - ACCOUNT_STATUS_RANK[right.status];
      return byStatus === 0
        ? left.displayName.localeCompare(right.displayName)
        : byStatus;
    });
}

export function sharedAccountFailure(
  rows: readonly SystemProviderState[],
): string | null {
  const first = rows[0];
  if (
    rows.length < 2 ||
    first === undefined ||
    rows.some((row) => row.status !== "unknown")
  ) {
    return null;
  }
  const message = first.statusMessage;
  if (!rows.every((row) => row.statusMessage === message)) return null;
  return message === null || message === ""
    ? "Couldn't check agent accounts."
    : message;
}

export function connectedAccountDetail(
  state: SystemProviderState,
): string | null {
  if (state.status === "ready") {
    const identity = connectedAccountIdentity(state);
    return identity === "" ? null : identity;
  }
  if (state.status === "expired") {
    return state.accountEmail === null || state.accountEmail === ""
      ? "Session expired"
      : `${state.accountEmail} · Session expired`;
  }
  if (state.status === "unauthenticated") return null;
  if (state.status === "unsupported_version") {
    return state.statusMessage ?? "Update needed";
  }
  return state.statusMessage ?? "Couldn't check this agent";
}

export function connectedAccountBadge(state: SystemProviderState): string {
  switch (state.status) {
    case "ready":
      return connectedAccountIdentity(state) === "" ? "Ready" : "Connected";
    case "expired":
      return "Expired";
    case "unauthenticated":
      return "Signed out";
    case "unsupported_version":
      return "Update";
    case "unknown":
      return "Unknown";
    case "not_installed":
      return "Not installed";
  }
}

function persistentHosts(hosts: readonly Host[] | undefined): Host[] {
  return (hosts ?? []).filter((host) => host.type !== "ephemeral");
}

function accountIconProvider(
  state: SystemProviderState,
  providers: readonly ProviderInfo[],
  catalog: readonly SystemProviderCatalogEntry[],
): Pick<ProviderInfo, "id" | "logoUrl"> &
  Partial<Pick<ProviderInfo, "icon" | "strings">> {
  return (
    providers.find((provider) => provider.id === state.providerId) ??
    catalog.find((entry) => entry.id === state.providerId)?.info ?? {
      id: state.providerId,
      logoUrl: null,
    }
  );
}

function AccountRow({
  catalog,
  providers,
  state,
}: {
  catalog: readonly SystemProviderCatalogEntry[];
  providers: readonly ProviderInfo[];
  state: SystemProviderState;
}) {
  const detail = connectedAccountDetail(state);
  return (
    <SettingsRow>
      <span
        className={cn(
          "flex size-5 shrink-0 items-center justify-center",
          state.status !== "ready" && "opacity-60",
        )}
      >
        <ProviderIcon
          providerKind="agent"
          provider={accountIconProvider(state, providers, catalog)}
          className={COARSE_POINTER_ICON_SIZE_CLASS}
        />
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate font-medium">{state.displayName}</div>
        {detail === null ? null : (
          <div
            className="truncate text-xs text-muted-foreground"
            title={detail}
          >
            {detail}
          </div>
        )}
      </div>
      <SettingsBadge>{connectedAccountBadge(state)}</SettingsBadge>
    </SettingsRow>
  );
}

interface HostRefresh {
  fetching: boolean;
  online: boolean;
  refetch: () => void;
}

function HostAccounts({
  catalog,
  host,
  onRefresh,
  showName,
}: {
  catalog: readonly SystemProviderCatalogEntry[];
  host: Host;
  onRefresh: (id: string, refresh: HostRefresh | null) => void;
  showName: boolean;
}) {
  const online = host.status === "connected";
  const statesQuery = useSystemProviderStates({
    enabled: online,
    hostId: host.id,
    poll: false,
  });
  const providersQuery = useSystemProviders({
    enabled: online,
    hostId: host.id,
  });
  const providers = providersQuery.data ?? [];
  const states = statesQuery.data?.providers;
  const rows = states === undefined ? null : connectedAccountRows(states);
  const failure = rows === null ? null : sharedAccountFailure(rows);
  const refetchRef = useRef(statesQuery.refetch);
  const refetch = useCallback(() => {
    void refetchRef.current();
  }, []);
  const fetching = online && statesQuery.isFetching;

  useEffect(() => {
    refetchRef.current = statesQuery.refetch;
    onRefresh(host.id, { fetching, online, refetch });
    return () => onRefresh(host.id, null);
  }, [fetching, host.id, onRefresh, online, refetch, statesQuery.refetch]);

  let body;
  if (!online) {
    body = (
      <p className="text-sm text-muted-foreground">
        Offline. Agent accounts can't be checked.
      </p>
    );
  } else if (rows === null && statesQuery.isPending) {
    body = <p className="text-sm text-muted-foreground">Loading accounts…</p>;
  } else if (rows === null) {
    body = (
      <p className="text-sm text-muted-foreground">
        Couldn't load connected accounts.
      </p>
    );
  } else if (failure !== null) {
    body = <p className="text-sm text-muted-foreground">{failure}</p>;
  } else if (rows.length === 0) {
    body = (
      <p className="text-sm text-muted-foreground">
        No agent accounts are connected on this machine.
      </p>
    );
  } else {
    body = (
      <SettingsRowList>
        {rows.map((state) => (
          <AccountRow
            key={state.providerId}
            catalog={catalog}
            providers={providers}
            state={state}
          />
        ))}
      </SettingsRowList>
    );
  }

  return (
    <div role="group" aria-label={host.name} className="space-y-2">
      {showName ? (
        <h3 className="text-sm font-medium text-foreground">{host.name}</h3>
      ) : null}
      {body}
    </div>
  );
}

export function ConnectedAccountsSettingsSection() {
  const hostsQuery = useHosts();
  const catalogQuery = useSystemProviderCatalog();
  const catalog = catalogQuery.data ?? [];
  const hosts = persistentHosts(hostsQuery.data);
  const [refreshes, setRefreshes] = useState<ReadonlyMap<string, HostRefresh>>(
    () => new Map(),
  );
  const onRefresh = useCallback((id: string, refresh: HostRefresh | null) => {
    setRefreshes((current) => {
      if (refresh === null) {
        if (!current.has(id)) return current;
        const next = new Map(current);
        next.delete(id);
        return next;
      }
      const previous = current.get(id);
      if (
        previous?.fetching === refresh.fetching &&
        previous.online === refresh.online &&
        previous.refetch === refresh.refetch
      ) {
        return current;
      }
      const next = new Map(current);
      next.set(id, refresh);
      return next;
    });
  }, []);
  const onlineRefreshes = [...refreshes.values()].filter(
    (refresh) => refresh.online,
  );
  const machine =
    hosts.length === 1
      ? hosts[0]?.name
      : hosts.length > 1
        ? "each machine"
        : "your machines";
  const description = `Cursor, Claude, Codex, and the other agents signed in on ${machine}. Installed agents that are signed out are listed too.`;

  let body;
  if (hostsQuery.isPending) {
    body = <p className="text-sm text-muted-foreground">Loading accounts…</p>;
  } else if (hostsQuery.isError) {
    body = (
      <p className="text-sm text-muted-foreground">
        Couldn't load connected accounts.
      </p>
    );
  } else if (hosts.length === 0) {
    body = (
      <p className="text-sm text-muted-foreground">
        No machine is connected, so agent accounts can't be checked.
      </p>
    );
  } else {
    body = (
      <div className="space-y-4">
        {hosts.map((host) => (
          <HostAccounts
            key={host.id}
            catalog={catalog}
            host={host}
            onRefresh={onRefresh}
            showName={hosts.length > 1}
          />
        ))}
      </div>
    );
  }

  return (
    <ConnectedAccountPool>
      {(addAccount) => (
        <SettingsSection
          title="Connected accounts"
          description={description}
          action={
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={
                  onlineRefreshes.length === 0 ||
                  onlineRefreshes.some((refresh) => refresh.fetching)
                }
                aria-label="Refresh connected accounts"
                onClick={() => {
                  for (const refresh of onlineRefreshes) refresh.refetch();
                }}
              >
                Refresh
              </Button>
              {addAccount}
            </div>
          }
        >
          <div className="space-y-4">
            {body}
            <ConnectedAccountPoolRows />
          </div>
        </SettingsSection>
      )}
    </ConnectedAccountPool>
  );
}
