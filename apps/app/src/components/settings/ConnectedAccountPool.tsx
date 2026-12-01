import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import type { SystemProviderCatalogEntry } from "@bb/server-contract";
import { Button } from "@bb/shared-ui/button";
import {
  ConfirmDeleteDialog,
  ConfirmDeleteDialogContent,
} from "@bb/shared-ui/confirm-delete-dialog";
import { COARSE_POINTER_ICON_SIZE_CLASS } from "@bb/shared-ui/coarse-pointer-sizing";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@bb/shared-ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@bb/shared-ui/dropdown-menu";
import { Icon } from "@bb/shared-ui/icon";
import { Input } from "@bb/shared-ui/input";
import { cn } from "@bb/shared-ui/lib/utils";
import {
  SettingsBadge,
  SettingsRow,
  SettingsRowList,
} from "@bb/shared-ui/settings-section";
import { ProviderIcon } from "@/components/plugin/ProviderIcon";
import { copyToClipboard } from "@/lib/clipboard";
import { callPluginRpc } from "@/lib/plugin-sdk-hooks";
import { useSystemProviderCatalog } from "@/hooks/queries/system-queries";
import { openUrlInExternalBrowser } from "@/lib/url-open-routing";

const ACCOUNT_POOL_PLUGIN_ID = "account-pool";
const NEW_LOGIN = { kind: "add", label: null, priority: 100 } as const;

type PoolStatus = "disabled" | "ready" | "held" | "exhausted" | "error";

interface PoolAccount {
  id: string;
  provider: "claude" | "codex";
  kind: "oauth" | "api-key";
  label: string;
  email: string | null;
  status: PoolStatus;
}

interface PoolList {
  accounts: readonly PoolAccount[];
  onRemove: (account: PoolAccount) => void;
}

const PoolAccountsContext = createContext<PoolList>({
  accounts: [],
  onRemove: () => undefined,
});

interface ClaudeStart {
  sessionId: string;
  authorizeUrl: string;
}

interface CodexStart {
  sessionId: string;
  verificationUri: string;
  userCode: string;
  intervalMs: number;
}

type AddDialog =
  | {
      kind: "claude";
      step: ClaudeStart | null;
      code: string;
      done: string | null;
      error: string | null;
      pending: boolean;
    }
  | {
      kind: "codex";
      step: CodexStart | null;
      done: string | null;
      error: string | null;
      pending: boolean;
    }
  | {
      kind: "api-key";
      key: string;
      done: string | null;
      error: string | null;
      pending: boolean;
    };

function rpcErrorMessage(
  error: unknown,
  fallback = "Couldn't add the account.",
): string {
  return error instanceof Error && error.message.length > 0
    ? error.message
    : fallback;
}

function readRemoved(value: unknown): boolean {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { removed?: unknown }).removed === true
  );
}

function readString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function readPoolAccounts(value: unknown): PoolAccount[] | null {
  if (!Array.isArray(value)) return null;
  const accounts: PoolAccount[] = [];
  for (const item of value) {
    if (typeof item !== "object" || item === null) return null;
    const record = item as Record<string, unknown>;
    const id = readString(record.id);
    const label = readString(record.label);
    if (
      id === null ||
      label === null ||
      (record.provider !== "claude" && record.provider !== "codex") ||
      !isPoolStatus(record.status)
    ) {
      return null;
    }
    accounts.push({
      id,
      provider: record.provider,
      kind: record.kind === "api-key" ? "api-key" : "oauth",
      label,
      email: typeof record.email === "string" ? record.email : null,
      status: record.status,
    });
  }
  return accounts;
}

function readClaudeStart(value: unknown): ClaudeStart | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  const sessionId = readString(record.sessionId);
  const authorizeUrl = readString(record.authorizeUrl);
  return sessionId === null || authorizeUrl === null
    ? null
    : { sessionId, authorizeUrl };
}

function readCodexStart(value: unknown): CodexStart | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  const sessionId = readString(record.sessionId);
  const verificationUri = readString(record.verificationUri);
  const userCode = readString(record.userCode);
  const intervalMs = record.intervalMs;
  if (
    sessionId === null ||
    verificationUri === null ||
    userCode === null ||
    typeof intervalMs !== "number" ||
    intervalMs <= 0
  ) {
    return null;
  }
  return { sessionId, verificationUri, userCode, intervalMs };
}

function readAddedLabel(value: unknown): string | null {
  if (typeof value !== "object" || value === null) return null;
  return readString((value as Record<string, unknown>).label);
}

type CodexPoll =
  | { status: "pending" }
  | { status: "complete"; label: string }
  | { status: "error"; message: string };

async function pollCodexLogin(sessionId: string): Promise<CodexPoll> {
  try {
    const result = await poolCall("codexLogin.poll", { sessionId });
    if (typeof result !== "object" || result === null) {
      return { status: "error", message: "Codex sign-in failed." };
    }
    const record = result as {
      account?: unknown;
      message?: unknown;
      status?: unknown;
    };
    if (record.status === "complete") {
      return {
        status: "complete",
        label: readAddedLabel(record.account) ?? "Codex",
      };
    }
    if (record.status === "error") {
      return {
        status: "error",
        message: readString(record.message) ?? "Codex sign-in failed.",
      };
    }
    return { status: "pending" };
  } catch (error) {
    return { status: "error", message: rpcErrorMessage(error) };
  }
}

function poolCall(method: string, input?: unknown): Promise<unknown> {
  return callPluginRpc(fetch, ACCOUNT_POOL_PLUGIN_ID, method, input);
}

function isPoolStatus(value: unknown): value is PoolStatus {
  return (
    value === "disabled" ||
    value === "ready" ||
    value === "held" ||
    value === "exhausted" ||
    value === "error"
  );
}

function providerTitle(provider: PoolAccount["provider"]): string {
  return provider === "claude" ? "Claude Code" : "Codex";
}

function catalogEntry(
  provider: PoolAccount["provider"],
  catalog: readonly SystemProviderCatalogEntry[],
): SystemProviderCatalogEntry | null {
  const id = provider === "claude" ? "claude-code" : "codex";
  return catalog.find((entry) => entry.id === id) ?? null;
}

function poolBadge(status: PoolStatus): string {
  switch (status) {
    case "ready":
      return "Ready";
    case "disabled":
      return "Disabled";
    case "held":
      return "Held";
    case "exhausted":
      return "Exhausted";
    case "error":
      return "Error";
  }
}

function accountDetail(account: PoolAccount): string {
  if (account.kind === "api-key") return "API key";
  if (account.email === null || account.email === account.label) {
    return account.label;
  }
  return `${account.email} · ${account.label}`;
}

export function ConnectedAccountPool({
  children,
}: {
  children: (menu: ReactNode) => ReactNode;
}) {
  "use no memo";
  const [accounts, setAccounts] = useState<readonly PoolAccount[]>([]);
  const [revision, setRevision] = useState(0);
  const [dialog, setDialog] = useState<AddDialog | null>(null);
  const [removing, setRemoving] = useState<PoolAccount | null>(null);
  const [removePending, setRemovePending] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void poolCall("account.list", null)
      .then((result) => {
        if (!cancelled) setAccounts(readPoolAccounts(result) ?? []);
      })
      .catch(() => {
        if (!cancelled) setAccounts([]);
      });
    return () => {
      cancelled = true;
    };
  }, [revision]);

  const codexSession =
    dialog?.kind === "codex" && dialog.done === null ? dialog.step : null;
  useEffect(() => {
    if (codexSession === null) return;
    let cancelled = false;
    const handle: { timer: ReturnType<typeof setTimeout> | null } = {
      timer: null,
    };
    const poll = () => {
      void pollCodexLogin(codexSession.sessionId).then((outcome) => {
        if (cancelled) return;
        if (outcome.status === "pending") {
          handle.timer = setTimeout(poll, codexSession.intervalMs);
          return;
        }
        if (outcome.status === "complete") {
          const label = outcome.label;
          setDialog((current) =>
            current?.kind === "codex"
              ? {
                  ...current,
                  step: null,
                  pending: false,
                  error: null,
                  done: label,
                }
              : current,
          );
          setRevision((current) => current + 1);
          return;
        }
        const message = outcome.message;
        setDialog((current) =>
          current?.kind === "codex"
            ? { ...current, step: null, pending: false, error: message }
            : current,
        );
      });
    };
    handle.timer = setTimeout(poll, codexSession.intervalMs);
    return () => {
      cancelled = true;
      if (handle.timer !== null) clearTimeout(handle.timer);
    };
  }, [codexSession]);

  function close() {
    if (
      dialog?.kind === "codex" &&
      dialog.step !== null &&
      dialog.done === null
    ) {
      void poolCall("codexLogin.cancel", {
        sessionId: dialog.step.sessionId,
      }).catch(() => undefined);
    }
    setDialog(null);
  }

  async function startClaude(): Promise<void> {
    setDialog({
      kind: "claude",
      step: null,
      code: "",
      done: null,
      error: null,
      pending: true,
    });
    try {
      const step = readClaudeStart(await poolCall("login.start", NEW_LOGIN));
      if (step === null) {
        setDialog((current) =>
          current?.kind === "claude"
            ? {
                ...current,
                pending: false,
                error: "Claude sign-in did not return a URL.",
              }
            : current,
        );
        return;
      }
      setDialog((current) =>
        current?.kind === "claude"
          ? { ...current, step, pending: false }
          : current,
      );
    } catch (error) {
      const message = rpcErrorMessage(error);
      setDialog((current) =>
        current?.kind === "claude"
          ? { ...current, pending: false, error: message }
          : current,
      );
    }
  }

  async function completeClaude(): Promise<void> {
    if (dialog?.kind !== "claude" || dialog.step === null) return;
    const step = dialog.step;
    const pasted = dialog.code;
    setDialog({ ...dialog, pending: true, error: null });
    try {
      const label =
        readAddedLabel(
          await poolCall("login.complete", {
            sessionId: step.sessionId,
            pasted,
          }),
        ) ?? "Claude";
      setDialog({
        kind: "claude",
        step: null,
        code: "",
        done: label,
        error: null,
        pending: false,
      });
      setRevision((current) => current + 1);
    } catch (error) {
      const message = rpcErrorMessage(error);
      setDialog((current) =>
        current?.kind === "claude"
          ? { ...current, pending: false, error: message }
          : current,
      );
    }
  }

  async function startCodex(): Promise<void> {
    setDialog({
      kind: "codex",
      step: null,
      done: null,
      error: null,
      pending: true,
    });
    try {
      const step = readCodexStart(
        await poolCall("codexLogin.start", NEW_LOGIN),
      );
      if (step === null) {
        setDialog((current) =>
          current?.kind === "codex"
            ? {
                ...current,
                pending: false,
                error: "Codex sign-in did not return a code.",
              }
            : current,
        );
        return;
      }
      setDialog((current) =>
        current?.kind === "codex"
          ? { ...current, step, pending: false }
          : current,
      );
    } catch (error) {
      const message = rpcErrorMessage(error);
      setDialog((current) =>
        current?.kind === "codex"
          ? { ...current, pending: false, error: message }
          : current,
      );
    }
  }

  async function addApiKey(): Promise<void> {
    if (dialog?.kind !== "api-key") return;
    const apiKey = dialog.key.trim();
    setDialog({ ...dialog, pending: true, error: null });
    try {
      const label =
        readAddedLabel(
          await poolCall("account.add", {
            provider: "claude",
            apiKey,
            label: null,
            priority: 100,
          }),
        ) ?? "Claude";
      setDialog({
        kind: "api-key",
        key: "",
        done: label,
        error: null,
        pending: false,
      });
      setRevision((current) => current + 1);
    } catch (error) {
      const message = rpcErrorMessage(error);
      setDialog((current) =>
        current?.kind === "api-key"
          ? { ...current, pending: false, error: message }
          : current,
      );
    }
  }

  function askRemove(account: PoolAccount) {
    setRemoveError(null);
    setRemoving(account);
  }

  async function confirmRemove(): Promise<void> {
    if (removing === null) return;
    const id = removing.id;
    setRemovePending(true);
    setRemoveError(null);
    try {
      const removed = readRemoved(await poolCall("account.remove", { id }));
      if (!removed) {
        setRemoveError("Couldn't remove the account.");
        setRemovePending(false);
        return;
      }
      setRemoving(null);
      setRemovePending(false);
      setRevision((current) => current + 1);
    } catch (error) {
      const message = rpcErrorMessage(error, "Couldn't remove the account.");
      setRemoveError(message);
      setRemovePending(false);
    }
  }

  return (
    <PoolAccountsContext.Provider value={{ accounts, onRemove: askRemove }}>
      {children(
        <AddAccountMenu
          onClaude={() => void startClaude()}
          onCodex={() => void startCodex()}
          onApiKey={() =>
            setDialog({
              kind: "api-key",
              key: "",
              done: null,
              error: null,
              pending: false,
            })
          }
        />,
      )}
      <AddAccountDialog
        dialog={dialog}
        onClose={close}
        onCodeChange={(code) =>
          setDialog((current) =>
            current?.kind === "claude" ? { ...current, code } : current,
          )
        }
        onCompleteClaude={() => void completeClaude()}
        onKeyChange={(key) =>
          setDialog((current) =>
            current?.kind === "api-key" ? { ...current, key } : current,
          )
        }
        onAddApiKey={() => void addApiKey()}
      />
      <ConfirmDeleteDialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open && !removePending) {
            setRemoving(null);
            setRemoveError(null);
          }
        }}
      >
        <ConfirmDeleteDialogContent
          title={`Remove ${removing?.label ?? "account"}?`}
          description={
            <>
              This deletes the account&apos;s secret file. Threads fall back to
              their machine login when no other pooled account is available.
              {removeError === null ? null : (
                <span role="alert" className="mt-2 block text-destructive-text">
                  {removeError}
                </span>
              )}
            </>
          }
          confirmLabel={removePending ? "Removing…" : "Remove"}
          pending={removePending}
          onConfirm={() => void confirmRemove()}
          onCancel={() => {
            setRemoving(null);
            setRemoveError(null);
          }}
        />
      </ConfirmDeleteDialog>
    </PoolAccountsContext.Provider>
  );
}

export function ConnectedAccountPoolRows() {
  const { accounts, onRemove } = useContext(PoolAccountsContext);
  const catalog = useSystemProviderCatalog().data ?? [];
  if (accounts.length === 0) return null;
  return (
    <div className="space-y-2 border-t border-border pt-3">
      <p className="text-sm text-muted-foreground">
        These stay separate from the sign-in on this machine.
      </p>
      <SettingsRowList>
        {accounts.map((account) => {
          const entry = catalogEntry(account.provider, catalog);
          const detail = accountDetail(account);
          return (
            <SettingsRow key={account.id}>
              <span
                className={cn(
                  "flex size-5 shrink-0 items-center justify-center",
                  account.status !== "ready" && "opacity-60",
                )}
              >
                <ProviderIcon
                  providerKind="agent"
                  provider={
                    entry?.info ?? {
                      id: entry?.id ?? providerId(account.provider),
                      logoUrl: entry?.logoUrl ?? null,
                    }
                  }
                  className={COARSE_POINTER_ICON_SIZE_CLASS}
                />
              </span>
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">
                  {entry?.displayName ?? providerTitle(account.provider)}
                </div>
                <div
                  className="truncate text-xs text-muted-foreground"
                  title={detail}
                >
                  {detail}
                </div>
              </div>
              <SettingsBadge>{poolBadge(account.status)}</SettingsBadge>
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-label={`Remove ${account.label}`}
                onClick={() => onRemove(account)}
              >
                Remove
              </Button>
            </SettingsRow>
          );
        })}
      </SettingsRowList>
    </div>
  );
}

function providerId(provider: PoolAccount["provider"]): string {
  return provider === "claude" ? "claude-code" : "codex";
}

function AddAccountMenu({
  onApiKey,
  onClaude,
  onCodex,
}: {
  onApiKey: () => void;
  onClaude: () => void;
  onCodex: () => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="outline" size="sm">
          <Icon name="Plus" className="size-3.5" />
          Add account
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuItem className="items-start py-2" onSelect={onClaude}>
          <Icon name="UserRound" className="mt-0.5" />
          <span>
            <span className="block">Sign in to Claude</span>
            <span className="block text-xs text-muted-foreground">
              Opens claude.ai, paste the code back
            </span>
          </span>
        </DropdownMenuItem>
        <DropdownMenuItem className="items-start py-2" onSelect={onCodex}>
          <Icon name="UserRound" className="mt-0.5" />
          <span>
            <span className="block">Sign in to Codex</span>
            <span className="block text-xs text-muted-foreground">
              Opens ChatGPT with a device code
            </span>
          </span>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem className="items-start py-2" onSelect={onApiKey}>
          <Icon name="Lock" className="mt-0.5" />
          <span>
            <span className="block">Add API key…</span>
            <span className="block text-xs text-muted-foreground">
              Metered fallback, never routes first
            </span>
          </span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function AddAccountDialog({
  dialog,
  onAddApiKey,
  onClose,
  onCodeChange,
  onCompleteClaude,
  onKeyChange,
}: {
  dialog: AddDialog | null;
  onAddApiKey: () => void;
  onClose: () => void;
  onCodeChange: (code: string) => void;
  onCompleteClaude: () => void;
  onKeyChange: (key: string) => void;
}) {
  const title =
    dialog?.kind === "codex"
      ? "Sign in to Codex"
      : dialog?.kind === "api-key"
        ? "Add an Anthropic API key"
        : "Sign in to Claude";
  return (
    <Dialog
      open={dialog !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent>
        {dialog === null ? null : (
          <>
            <DialogHeader>
              <DialogTitle>{title}</DialogTitle>
              {dialog.done === null ? (
                <DialogDescription>
                  {dialog.kind === "claude"
                    ? "Sign in at claude.ai, then paste the code from the final page."
                    : dialog.kind === "codex"
                      ? "Open the verification page, sign in to ChatGPT, and enter this code."
                      : "Metered fallback stored in the Account Pooler's protected secret directory."}
                </DialogDescription>
              ) : null}
            </DialogHeader>
            {dialog.done !== null ? (
              <div>
                <h3 className="text-base font-semibold">
                  Connected {dialog.done}
                </h3>
                <p className="mt-1 text-sm text-muted-foreground">
                  Threads can use it without signing this machine out.
                </p>
              </div>
            ) : dialog.kind === "claude" ? (
              <ClaudeFields dialog={dialog} onCodeChange={onCodeChange} />
            ) : dialog.kind === "codex" ? (
              <CodexFields dialog={dialog} />
            ) : (
              <Input
                type="password"
                autoComplete="off"
                aria-label="Anthropic API key"
                placeholder="sk-ant-…"
                value={dialog.key}
                onChange={(event) => onKeyChange(event.target.value)}
              />
            )}
            {dialog.error === null ? null : (
              <p role="alert" className="text-sm text-destructive-text">
                {dialog.error}
              </p>
            )}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose}>
                {dialog.done === null ? "Cancel" : "Done"}
              </Button>
              {dialog.kind === "claude" && dialog.done === null ? (
                <Button
                  type="button"
                  disabled={
                    dialog.pending ||
                    dialog.step === null ||
                    dialog.code.trim().length === 0
                  }
                  onClick={onCompleteClaude}
                >
                  Complete
                </Button>
              ) : null}
              {dialog.kind === "api-key" && dialog.done === null ? (
                <Button
                  type="button"
                  disabled={dialog.pending || dialog.key.trim().length === 0}
                  onClick={onAddApiKey}
                >
                  Add API key
                </Button>
              ) : null}
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function ClaudeFields({
  dialog,
  onCodeChange,
}: {
  dialog: Extract<AddDialog, { kind: "claude" }>;
  onCodeChange: (code: string) => void;
}) {
  if (dialog.pending && dialog.step === null && dialog.error === null) {
    return <p className="text-sm text-muted-foreground">Starting sign-in…</p>;
  }
  if (dialog.step === null) return null;
  const authorizeUrl = dialog.step.authorizeUrl;
  return (
    <div className="space-y-3">
      <Button
        type="button"
        onClick={() => openUrlInExternalBrowser(authorizeUrl)}
      >
        Open
      </Button>
      <Input
        aria-label="Claude authorization code"
        placeholder="Paste code#state here"
        value={dialog.code}
        onChange={(event) => onCodeChange(event.target.value)}
      />
    </div>
  );
}

function CodexFields({
  dialog,
}: {
  dialog: Extract<AddDialog, { kind: "codex" }>;
}) {
  if (dialog.pending && dialog.step === null && dialog.error === null) {
    return <p className="text-sm text-muted-foreground">Starting sign-in…</p>;
  }
  if (dialog.step === null) return null;
  const verificationUri = dialog.step.verificationUri;
  return (
    <div className="space-y-3">
      <CodexCode userCode={dialog.step.userCode} />
      <Button
        type="button"
        onClick={() => openUrlInExternalBrowser(verificationUri)}
      >
        Open
      </Button>
      <p className="text-center text-sm text-muted-foreground">
        Waiting for you to authorize…
      </p>
    </div>
  );
}

function CodexCode({ userCode }: { userCode: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="rounded-lg border border-border bg-surface-recessed px-4 py-4">
      <div className="grid grid-cols-[1fr_auto_1fr] items-center">
        <span className="col-start-2 select-all text-center font-mono text-2xl font-semibold tracking-widest">
          {userCode}
        </span>
        <Button
          type="button"
          variant="ghost"
          aria-label="Copy Codex sign-in code"
          className="col-start-3 size-9 justify-self-start text-muted-foreground hover:text-foreground"
          onClick={() => {
            void copyToClipboard({ text: userCode }).then((copiedText) => {
              if (copiedText) setCopied(true);
            });
          }}
        >
          <Icon name={copied ? "Check" : "Copy"} />
        </Button>
      </div>
    </div>
  );
}
