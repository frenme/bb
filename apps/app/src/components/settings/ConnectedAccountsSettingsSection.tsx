import type { ProviderInfo } from "@bb/domain";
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

export function connectedAccountRows(
  states: readonly SystemProviderState[],
): SystemProviderState[] {
  return states
    .filter((state) => state.status !== "not_installed")
    .slice()
    .sort((left, right) => {
      const byStatus =
        ACCOUNT_STATUS_RANK[left.status] - ACCOUNT_STATUS_RANK[right.status];
      return byStatus === 0
        ? left.displayName.localeCompare(right.displayName)
        : byStatus;
    });
}

export function connectedAccountDetail(state: SystemProviderState): string {
  if (state.status === "ready") {
    const identity = [state.accountEmail, state.planLabel]
      .filter((part): part is string => part !== null && part !== "")
      .join(" · ");
    return identity === "" ? "Signed in" : identity;
  }
  if (state.status === "expired") {
    return state.accountEmail === null || state.accountEmail === ""
      ? "Session expired"
      : `${state.accountEmail} · Session expired`;
  }
  if (state.status === "unauthenticated") return "Signed out";
  if (state.status === "unsupported_version") {
    return state.statusMessage ?? "Update needed";
  }
  return state.statusMessage ?? "Couldn't check this agent";
}

export function connectedAccountBadge(state: SystemProviderState): string {
  switch (state.status) {
    case "ready":
      return "Connected";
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
        <div className="truncate text-xs text-muted-foreground" title={detail}>
          {detail}
        </div>
      </div>
      <SettingsBadge>{connectedAccountBadge(state)}</SettingsBadge>
    </SettingsRow>
  );
}

export function ConnectedAccountsSettingsSection() {
  const statesQuery = useSystemProviderStates({ poll: false });
  const providersQuery = useSystemProviders();
  const catalogQuery = useSystemProviderCatalog();
  const providers = providersQuery.data ?? [];
  const catalog = catalogQuery.data ?? [];
  const states = statesQuery.data?.providers;
  const rows = states === undefined ? null : connectedAccountRows(states);

  let body;
  if (rows === null && statesQuery.isPending) {
    body = <p className="text-sm text-muted-foreground">Loading accounts…</p>;
  } else if (rows === null) {
    body = (
      <p className="text-sm text-muted-foreground">
        Couldn't load connected accounts.
      </p>
    );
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
    <SettingsSection
      title="Connected accounts"
      description="Cursor, Claude, Codex, and the other agents signed in on this machine. Installed agents that are signed out are listed too."
      action={
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={statesQuery.isFetching}
          aria-label="Refresh connected accounts"
          onClick={() => {
            void statesQuery.refetch();
          }}
        >
          Refresh
        </Button>
      }
    >
      {body}
    </SettingsSection>
  );
}
