import React, { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  clearHistoryFields,
  fresh,
  historyRequest,
  id,
  initial,
  row,
  sanitized,
  type Data,
  type Environment,
  type RequestDraft,
  type Result,
  type Row,
} from "./model";
import { execute, formatBody, prepare, RequestError } from "./request";
import { isExtension, load, permit, persist } from "./api";
import { messages, type MessageKey, type Translate } from "./i18n";
import "./style.css";

function Rows({
  rows,
  onChange,
  t,
  files = false,
}: {
  rows: Row[];
  onChange: (r: Row[]) => void;
  t: Translate;
  files?: boolean;
}) {
  const patch = (id: string, p: Partial<Row>) =>
    onChange(rows.map((r) => (r.id === id ? { ...r, ...p } : r)));
  return (
    <div className="rows">
      <div className="row-labels">
        <span />
        <span>{t("key")}</span>
        <span>{t("value")}</span>
        <span>{t("secret")}</span>
        <span />
      </div>
      {rows.map((r, i) => (
        <div className="data-row" key={r.id}>
          <input
            type="checkbox"
            aria-label={`${t("enabled")} ${i + 1}`}
            checked={r.enabled}
            onChange={(e) => patch(r.id, { enabled: e.target.checked })}
          />
          <input
            aria-label={`${t("key")} ${i + 1}`}
            placeholder="Key"
            value={r.key}
            onChange={(e) => patch(r.id, { key: e.target.value })}
          />
          <div className="row-value">
            {files && (
              <select
                aria-label={`${t("body")} ${i + 1}`}
                value={r.kind || "text"}
                onChange={(e) =>
                  patch(r.id, {
                    kind: e.target.value as "text" | "file",
                    file: undefined,
                  })
                }
              >
                <option value="text">{t("text")}</option>
                <option value="file">{t("file")}</option>
              </select>
            )}
            {r.kind === "file" && files ? (
              <input
                aria-label={`${t("file")} ${i + 1}`}
                type="file"
                onChange={(e) => patch(r.id, { file: e.target.files?.[0] })}
              />
            ) : (
              <input
                aria-label={`${t("value")} ${i + 1}`}
                type={r.secret ? "password" : "text"}
                placeholder="Value or {{variable}}"
                value={r.value}
                onChange={(e) => patch(r.id, { value: e.target.value })}
              />
            )}
          </div>
          <input
            type="checkbox"
            aria-label={`${t("secret")} ${i + 1}`}
            checked={!!r.secret}
            onChange={(e) => patch(r.id, { secret: e.target.checked })}
          />
          <button
            type="button"
            className="icon danger-text"
            aria-label={`${t("removeRow")} ${i + 1}`}
            onClick={() => onChange(rows.filter((x) => x.id !== r.id))}
          >
            ×
          </button>
        </div>
      ))}
      <button
        type="button"
        className="subtle add-row"
        onClick={() => onChange([...rows, row()])}
      >
        ＋ {t("addRow")}
      </button>
    </div>
  );
}
function Modal({
  title,
  children,
  onClose,
}: {
  title: string;
  children: React.ReactNode;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      aria-label={title}
    >
      <div className="dialog-title">
        <h2>{title}</h2>
        <button className="icon" onClick={onClose} aria-label="Close">
          ×
        </button>
      </div>
      {children}
    </dialog>
  );
}
function App() {
  const [data, setData] = useState<Data>(initial);
  const dataRef = useRef(data);
  const writeQueue = useRef(Promise.resolve());
  const [ready, setReady] = useState(false);
  const [storageFailed, setStorageFailed] = useState(false);
  const [draft, setDraft] = useState<RequestDraft>(fresh);
  const [dirty, setDirty] = useState(false);
  const [tab, setTab] = useState<
    "params" | "headers" | "body" | "auth" | "settings"
  >("params");
  const [side, setSide] = useState<"collections" | "history">("collections");
  const [result, setResult] = useState<Result>();
  const [busy, setBusy] = useState(false);
  const controller = useRef<AbortController | undefined>(undefined);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [responseView, setResponseView] = useState<
    "pretty" | "raw" | "headers"
  >("pretty");
  const [saveOpen, setSaveOpen] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const [saveName, setSaveName] = useState("");
  const [saveCollection, setSaveCollection] = useState("default");
  const [secrets, setSecrets] = useState(false);
  const [envOpen, setEnvOpen] = useState(false);
  const [collectionOpen, setCollectionOpen] = useState(false);
  const [newCollection, setNewCollection] = useState("");
  const [confirm, setConfirm] = useState<{
    title: string;
    hint: string;
    action: () => void;
    label: string;
  }>();
  const lang = data.settings.language;
  const t: Translate = (key) => messages[lang][key];
  useEffect(() => {
    load()
      .then((d) => {
        dataRef.current = d;
        setData(d);
        setReady(true);
        if (clearHistoryFields(d) !== d) change(clearHistoryFields);
      })
      .catch(() => {
        setStorageFailed(true);
        setError(messages.ja.storageError);
      });
  }, []);
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 3500);
    return () => clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    const listener = (e: BeforeUnloadEvent) => {
      if (dirty || busy) {
        e.preventDefault();
      }
    };
    window.addEventListener("beforeunload", listener);
    return () => window.removeEventListener("beforeunload", listener);
  }, [dirty, busy]);
  const update = (fn: (d: Data) => Data) => {
    const next = fn(dataRef.current);
    dataRef.current = next;
    setData(next);
    const write = writeQueue.current.then(() => persist(next));
    writeQueue.current = write.catch(() => {
      setError(t("storageError"));
    });
    return write;
  };
  const patch = (p: Partial<RequestDraft>) => {
    setDraft((d) => ({ ...d, ...p }));
    setDirty(true);
  };
  const openDraft = (next: RequestDraft) => {
    const action = () => {
      setDraft(next);
      setDirty(false);
      setResult(undefined);
      setError("");
    };
    if (dirty)
      setConfirm({
        title: t("unsavedTitle"),
        hint: t("unsavedHint"),
        action,
        label: t("replace"),
      });
    else action();
  };
  const remove = (action: () => void, hint = t("deleteHint")) =>
    setConfirm({ title: t("deleteTitle"), hint, action, label: t("delete") });
  const change = (fn: (d: Data) => Data) => {
    void update(fn).catch(() => {});
  };
  const send = async () => {
    setError("");
    setNotice("");
    setResult(undefined);
    let compiled: ReturnType<typeof prepare>;
    try {
      compiled = prepare(
        draft,
        data.environments.find((e) => e.id === data.settings.environmentId),
      );
    } catch (e) {
      setError(
        e instanceof RequestError
          ? `${t(e.code as MessageKey)}${e.detail ? `: ${e.detail}` : ""}`
          : t("unknownError"),
      );
      return;
    }
    // Request permission before any await so the browser can associate it with this click.
    const allowed = permit(compiled.url);
    setBusy(true);
    const abort = new AbortController();
    controller.current = abort;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let timedOut = false;
    let summary = "";
    let attempted = false;
    try {
      if (!(await allowed)) throw new RequestError("permissionDenied");
      if (abort.signal.aborted) throw new RequestError("aborted");
      attempted = true;
      timer = setTimeout(() => {
        timedOut = true;
        abort.abort();
      }, draft.timeout);
      const res = await execute(compiled, abort.signal);
      setResult(res);
      summary = `${res.status} · ${res.duration} ms`;
    } catch (e) {
      const text = timedOut
        ? t("timedOut")
        : abort.signal.aborted
          ? t("aborted")
          : e instanceof RequestError
            ? t(e.code as MessageKey)
            : t("networkError");
      setError(text);
      summary = text;
    } finally {
      clearTimeout(timer);
      setBusy(false);
      controller.current = undefined;
      if (attempted) {
        const entry = {
          id: id(),
          at: new Date().toISOString(),
          request: historyRequest(draft),
          summary,
        };
        change((d) => ({ ...d, history: [entry, ...d.history].slice(0, 100) }));
      }
    }
  };
  const selectedEnv = data.environments.find(
    (e) => e.id === data.settings.environmentId,
  );
  const patchEnv = (p: Partial<Environment>) =>
    change((d) => ({
      ...d,
      environments: d.environments.map((e) =>
        e.id === selectedEnv?.id ? { ...e, ...p } : e,
      ),
    }));
  const responseText = useMemo(
    () =>
      result && responseView === "pretty"
        ? formatBody(result)
        : result?.body || "",
    [result, responseView],
  );
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const saved = sanitized(
      {
        ...draft,
        name: saveName.trim() || t("untitled"),
        collectionId: saveCollection,
      },
      secrets,
    );
    try {
      await update((d) => ({
        ...d,
        requests: [...d.requests.filter((r) => r.id !== saved.id), saved],
      }));
      setDraft((d) => ({
        ...d,
        name: saved.name,
        collectionId: saved.collectionId,
      }));
      setDirty(false);
      setSaveOpen(false);
      setNotice(t("saved"));
    } catch {
      setSaveError(true);
    }
  };
  const download = () => {
    if (!result) return;
    const a = document.createElement("a");
    const u = URL.createObjectURL(
      new Blob([result.body], { type: "text/plain;charset=utf-8" }),
    );
    a.href = u;
    a.download = `reqster-response${result.truncated ? "-partial" : ""}.txt`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(u), 1000);
  };
  return (
    <div className="app">
      <aside className="sidebar">
        <a className="brand" href="#" onClick={(e) => e.preventDefault()}>
          <span className="logo">
            r<span>›</span>
          </span>
          reqster<span className="version">01</span>
        </a>
        <button
          className="new-request"
          disabled={busy || !ready}
          onClick={() => openDraft(fresh())}
        >
          ＋ {t("newRequest")}
        </button>
        <div className="side-tabs">
          {(["collections", "history"] as const).map((s) => (
            <button
              key={s}
              aria-pressed={side === s}
              className={side === s ? "active" : ""}
              onClick={() => setSide(s)}
            >
              {t(s)}
            </button>
          ))}
        </div>
        <div className="side-content">
          {side === "collections" ? (
            <>
              {data.collections.map((c) => (
                <section className="collection" key={c.id}>
                  <div className="collection-heading">
                    <span>▱ {c.name}</span>
                    {c.id !== "default" && (
                      <button
                        className="icon"
                        aria-label={`${t("deleteCollection")} ${c.name}`}
                        onClick={() =>
                          remove(
                            () =>
                              change((d) => ({
                                ...d,
                                collections: d.collections.filter(
                                  (x) => x.id !== c.id,
                                ),
                                requests: d.requests.filter(
                                  (r) => r.collectionId !== c.id,
                                ),
                              })),
                            t("collectionDeleteHint"),
                          )
                        }
                      >
                        ×
                      </button>
                    )}
                  </div>
                  {data.requests
                    .filter((r) => r.collectionId === c.id)
                    .map((r) => (
                      <div className="saved-row" key={r.id}>
                        <button
                          disabled={busy}
                          className={`saved-request ${draft.id === r.id ? "selected" : ""}`}
                          onClick={() => openDraft(structuredClone(r))}
                        >
                          <span
                            className={`method-mini ${r.method.toLowerCase()}`}
                          >
                            {r.method}
                          </span>
                          <span>{r.name || t("untitled")}</span>
                        </button>
                        <button
                          className="icon"
                          aria-label={`${t("delete")} ${r.name}`}
                          onClick={() =>
                            remove(() =>
                              change((d) => ({
                                ...d,
                                requests: d.requests.filter(
                                  (x) => x.id !== r.id,
                                ),
                              })),
                            )
                          }
                        >
                          ×
                        </button>
                      </div>
                    ))}
                </section>
              ))}
              {!data.requests.length && (
                <p className="side-empty">{t("emptySaved")}</p>
              )}
              <button
                className="subtle"
                onClick={() => setCollectionOpen(true)}
                disabled={!ready}
              >
                ＋ {t("addCollection")}
              </button>
            </>
          ) : (
            <>
              <p className="side-hint">{t("historyHint")}</p>
              {!data.history.length && (
                <p className="side-empty">{t("emptyHistory")}</p>
              )}
              {data.history.map((h) => (
                <button
                  key={h.id}
                  className="history-item"
                  disabled={busy}
                  onClick={() =>
                    openDraft({ ...structuredClone(h.request), id: id() })
                  }
                >
                  <span className="history-top">
                    <b className="method-mini">{h.request.method}</b>
                    <time>
                      {new Date(h.at).toLocaleTimeString(lang, {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </time>
                  </span>
                  <span className="history-url">
                    {h.request.name || h.request.url}
                  </span>
                  <small>{h.summary}</small>
                </button>
              ))}
              {!!data.history.length && (
                <button
                  className="subtle danger-text"
                  onClick={() =>
                    remove(() => change((d) => ({ ...d, history: [] })))
                  }
                >
                  {t("clearHistory")}
                </button>
              )}
            </>
          )}
        </div>
        <div className="sidebar-footer">
          <span className="status-dot" />
          {t("local")}
        </div>
      </aside>
      <main>
        <header className="topbar">
          <span className="breadcrumb">
            Workspace <span>/</span> {t("request")}
          </span>
          <div className="top-controls">
            <label className="sr-only" htmlFor="environment">
              {t("environment")}
            </label>
            <select
              id="environment"
              value={data.settings.environmentId}
              disabled={busy || !ready}
              onChange={(e) =>
                change((d) => ({
                  ...d,
                  settings: { ...d.settings, environmentId: e.target.value },
                }))
              }
            >
              <option value="">{t("noEnvironment")}</option>
              {data.environments.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </select>
            <button
              className="icon"
              aria-label={t("manageEnvironments")}
              onClick={() => setEnvOpen(true)}
              disabled={!ready}
            >
              ⚙
            </button>
            <select
              aria-label={t("language")}
              value={lang}
              disabled={!ready}
              onChange={(e) =>
                change((d) => ({
                  ...d,
                  settings: {
                    ...d.settings,
                    language: e.target.value as "ja" | "en",
                  },
                }))
              }
            >
              <option value="ja">日本語</option>
              <option value="en">English</option>
            </select>
          </div>
        </header>
        <div className="workspace">
          <section className="intro">
            <div>
              <div className="eyebrow">YOUR API WORKSPACE</div>
              <h1>
                {draft.name || t("untitled")}
                {dirty && <span className="dirty-dot" />}
              </h1>
              <p>{t("subtitle")}</p>
            </div>
            <div className="intro-actions">
              <button
                disabled={busy || !ready}
                onClick={() => {
                  patch({
                    id: id(),
                    name: `${draft.name || t("untitled")} (copy)`,
                  });
                  setNotice(t("duplicate"));
                }}
              >
                {t("duplicate")}
              </button>
              <button
                disabled={busy || !ready || !isExtension()}
                onClick={() => {
                  setSaveName(draft.name);
                  setSaveCollection(
                    data.collections.some((c) => c.id === draft.collectionId)
                      ? draft.collectionId
                      : "default",
                  );
                  setSecrets(false);
                  setSaveError(false);
                  setSaveOpen(true);
                }}
              >
                ↓ {t("save")}
              </button>
            </div>
          </section>
          {!isExtension() && <div className="banner">{t("preview")}</div>}
          {storageFailed && (
            <div className="banner error">{t("storageError")}</div>
          )}
          <section className="request-card">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!busy && ready && isExtension()) void send();
              }}
            >
              <div className="url-bar">
                <select
                  aria-label="HTTP method"
                  value={draft.method}
                  disabled={busy}
                  onChange={(e) => patch({ method: e.target.value })}
                >
                  {[
                    "GET",
                    "POST",
                    "PUT",
                    "PATCH",
                    "DELETE",
                    "HEAD",
                    "OPTIONS",
                  ].map((m) => (
                    <option key={m}>{m}</option>
                  ))}
                </select>
                <input
                  aria-label={t("url")}
                  value={draft.url}
                  placeholder="https://api.example.com/v1/users"
                  disabled={busy}
                  spellCheck={false}
                  onChange={(e) => patch({ url: e.target.value })}
                />
                {busy ? (
                  <button
                    type="button"
                    className="primary"
                    onClick={(e) => {
                      e.preventDefault();
                      controller.current?.abort();
                    }}
                  >
                    ■ {t("stop")}
                  </button>
                ) : (
                  <button
                    className="primary"
                    type="submit"
                    disabled={!ready || !isExtension()}
                  >
                    {t("send")} <span>↗</span>
                  </button>
                )}
              </div>
            </form>
            <div className="request-tabs" role="tablist">
              {(["params", "headers", "body", "auth", "settings"] as const).map(
                (s) => (
                  <button
                    role="tab"
                    aria-selected={tab === s}
                    aria-controls="request-panel"
                    id={`tab-${s}`}
                    key={s}
                    className={tab === s ? "active" : ""}
                    onClick={() => setTab(s)}
                  >
                    {t(s)}
                    {(s === "params" || s === "headers") && (
                      <span className="count">
                        {
                          (s === "params" ? draft.query : draft.headers).filter(
                            (r) => r.enabled && r.key,
                          ).length
                        }
                      </span>
                    )}
                  </button>
                ),
              )}
            </div>
            <fieldset
              id="request-panel"
              role="tabpanel"
              aria-labelledby={`tab-${tab}`}
              disabled={busy}
              className="request-panel"
            >
              {tab === "params" && (
                <Rows
                  rows={draft.query}
                  onChange={(query) => patch({ query })}
                  t={t}
                />
              )}
              {tab === "headers" && (
                <Rows
                  rows={draft.headers}
                  onChange={(headers) => patch({ headers })}
                  t={t}
                />
              )}
              {tab === "body" && (
                <>
                  <div className="body-modes">
                    {(
                      [
                        "none",
                        "json",
                        "text",
                        "urlencoded",
                        "multipart",
                      ] as const
                    ).map((b) => (
                      <label key={b}>
                        <input
                          type="radio"
                          name="bodyType"
                          value={b}
                          checked={draft.bodyType === b}
                          onChange={() => patch({ bodyType: b })}
                        />
                        {t(b)}
                      </label>
                    ))}
                  </div>
                  {["GET", "HEAD"].includes(draft.method) ? (
                    <p className="muted">{t("getNoBody")}</p>
                  ) : draft.bodyType === "none" ? (
                    <p className="muted">{t("noBody")}</p>
                  ) : ["json", "text"].includes(draft.bodyType) ? (
                    <textarea
                      aria-label={t("body")}
                      className="code-editor"
                      value={draft.body}
                      spellCheck={false}
                      placeholder={
                        draft.bodyType === "json"
                          ? '{\n  "hello": "world"\n}'
                          : ""
                      }
                      onChange={(e) => patch({ body: e.target.value })}
                    />
                  ) : (
                    <>
                      <Rows
                        rows={draft.fields}
                        onChange={(fields) => patch({ fields })}
                        files={draft.bodyType === "multipart"}
                        t={t}
                      />
                      {draft.bodyType === "multipart" && (
                        <p className="hint">{t("fileHint")}</p>
                      )}
                    </>
                  )}
                </>
              )}
              {tab === "auth" && (
                <div className="auth-fields">
                  <label>
                    {t("auth")}
                    <select
                      value={draft.auth}
                      onChange={(e) =>
                        patch({ auth: e.target.value as RequestDraft["auth"] })
                      }
                    >
                      <option value="none">{t("none")}</option>
                      <option value="basic">Basic</option>
                      <option value="bearer">Bearer</option>
                    </select>
                  </label>
                  {draft.auth === "basic" && (
                    <>
                      <label>
                        {t("username")}
                        <input
                          autoComplete="off"
                          value={draft.username}
                          onChange={(e) => patch({ username: e.target.value })}
                        />
                      </label>
                      <label>
                        {t("password")}
                        <input
                          type="password"
                          autoComplete="off"
                          value={draft.password}
                          onChange={(e) => patch({ password: e.target.value })}
                        />
                      </label>
                    </>
                  )}
                  {draft.auth === "bearer" && (
                    <label>
                      {t("token")}
                      <input
                        type="password"
                        autoComplete="off"
                        value={draft.token}
                        onChange={(e) => patch({ token: e.target.value })}
                      />
                    </label>
                  )}
                </div>
              )}
              {tab === "settings" && (
                <div className="settings-fields">
                  <label className="check-label">
                    <input
                      type="checkbox"
                      checked={draft.cookies}
                      onChange={(e) => patch({ cookies: e.target.checked })}
                    />
                    {t("cookies")}
                  </label>
                  <p className="hint">{t("cookieHint")}</p>
                  <label>
                    {t("timeout")}
                    <input
                      type="number"
                      min="100"
                      max="300000"
                      value={draft.timeout || ""}
                      onChange={(e) =>
                        patch({ timeout: Number(e.target.value) })
                      }
                    />
                  </label>
                  <p className="hint">{t("limits")}</p>
                </div>
              )}
            </fieldset>
          </section>
          {error && (
            <div className="banner error" role="alert">
              {error}
            </div>
          )}
          {notice && (
            <div className="toast" role="status">
              ✓ {notice}
            </div>
          )}
          <section className="response-card">
            <div className="response-heading">
              <h2>{t("response")}</h2>
              {result && (
                <div className="response-meta">
                  <strong className={result.status >= 400 ? "bad" : "good"}>
                    {result.status} {result.statusText}
                  </strong>
                  <span>{result.duration} ms</span>
                  <span>{result.size.toLocaleString()} B</span>
                </div>
              )}
              {busy && (
                <span className="muted" role="status">
                  {t("sending")}
                </span>
              )}
            </div>
            {result ? (
              <>
                <div className="response-toolbar">
                  <div className="segments">
                    {(["pretty", "raw", "headers"] as const).map((v) => (
                      <button
                        key={v}
                        className={responseView === v ? "active" : ""}
                        onClick={() => setResponseView(v)}
                      >
                        {t(v)}
                      </button>
                    ))}
                  </div>
                  <div>
                    <button
                      className="subtle"
                      onClick={() => {
                        void navigator.clipboard
                          .writeText(
                            responseView === "headers"
                              ? result.headers
                                  .map(([k, v]) => `${k}: ${v}`)
                                  .join("\n")
                              : responseText,
                          )
                          .then(() => setNotice(t("copied")))
                          .catch(() => setError(t("unknownError")));
                      }}
                    >
                      {t("copy")}
                    </button>
                    <button className="subtle" onClick={download}>
                      {t("download")}
                    </button>
                  </div>
                </div>
                {result.truncated && (
                  <div className="banner">{t("truncated")}</div>
                )}
                {responseView === "headers" ? (
                  <table className="response-headers">
                    <tbody>
                      {result.headers.map(([k, v]) => (
                        <tr key={k}>
                          <th>{k}</th>
                          <td>{v}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <pre className="response-body" data-testid="response-body">
                    {responseText || t("emptyResponse")}
                  </pre>
                )}
              </>
            ) : (
              <div className="response-empty">
                <div className="empty-symbol">↗</div>
                <h3>{t("responseEmpty")}</h3>
                <p>{t("responseHint")}</p>
                <span className="empty-tag">HTTP / HTTPS</span>
              </div>
            )}
          </section>
          <footer className="workspace-footer">
            REQSTER <span>LOCAL FIRST · BUILT FOR EXPLORING</span>
          </footer>
        </div>
      </main>
      {saveOpen && (
        <Modal title={t("saveRequest")} onClose={() => setSaveOpen(false)}>
          <form onSubmit={save}>
            {saveError && (
              <p className="banner error" role="alert">
                {t("storageError")}
              </p>
            )}
            <label>
              {t("requestName")}
              <input
                autoFocus
                value={saveName}
                onChange={(e) => setSaveName(e.target.value)}
              />
            </label>
            <label>
              {t("collections")}
              <select
                value={saveCollection}
                onChange={(e) => setSaveCollection(e.target.value)}
              >
                {data.collections.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="check-label">
              <input
                type="checkbox"
                checked={secrets}
                onChange={(e) => setSecrets(e.target.checked)}
              />
              {t("includeSecrets")}
            </label>
            <p className="hint">{t("secretsHint")}</p>
            <div className="dialog-actions">
              <button type="button" onClick={() => setSaveOpen(false)}>
                {t("cancel")}
              </button>
              <button className="primary">{t("save")}</button>
            </div>
          </form>
        </Modal>
      )}
      {collectionOpen && (
        <Modal
          title={t("addCollection")}
          onClose={() => setCollectionOpen(false)}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (newCollection.trim()) {
                change((d) => ({
                  ...d,
                  collections: [
                    ...d.collections,
                    { id: id(), name: newCollection.trim() },
                  ],
                }));
                setNewCollection("");
                setCollectionOpen(false);
              }
            }}
          >
            <label>
              {t("collectionName")}
              <input
                autoFocus
                required
                value={newCollection}
                onChange={(e) => setNewCollection(e.target.value)}
              />
            </label>
            <div className="dialog-actions">
              <button className="primary">{t("save")}</button>
            </div>
          </form>
        </Modal>
      )}
      {envOpen && (
        <Modal
          title={t("manageEnvironments")}
          onClose={() => setEnvOpen(false)}
        >
          <div className="env-toolbar">
            <select
              aria-label={t("environment")}
              value={data.settings.environmentId}
              onChange={(e) =>
                change((d) => ({
                  ...d,
                  settings: { ...d.settings, environmentId: e.target.value },
                }))
              }
            >
              <option value="">{t("noEnvironment")}</option>
              {data.environments.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </select>
            <button
              onClick={() => {
                const env = {
                  id: id(),
                  name: `Environment ${data.environments.length + 1}`,
                  variables: [],
                };
                change((d) => ({
                  ...d,
                  environments: [...d.environments, env],
                  settings: { ...d.settings, environmentId: env.id },
                }));
              }}
            >
              ＋ {t("addEnvironment")}
            </button>
          </div>
          {selectedEnv && (
            <>
              <label>
                {t("environmentName")}
                <input
                  value={selectedEnv.name}
                  onChange={(e) => patchEnv({ name: e.target.value })}
                />
              </label>
              <p className="hint">{t("variableHint")}</p>
              <Rows
                rows={selectedEnv.variables}
                onChange={(variables) => patchEnv({ variables })}
                t={t}
              />
              <p className="hint">
                {t("local")} ·{" "}
                {lang === "ja"
                  ? "変数は秘密指定の有無にかかわらず保存されます（暗号化なし）。"
                  : "All variables are persisted, including secrets, without encryption."}
              </p>
              <div className="dialog-actions">
                <button
                  className="danger-text"
                  onClick={() =>
                    remove(() =>
                      change((d) => ({
                        ...d,
                        environments: d.environments.filter(
                          (e) => e.id !== selectedEnv.id,
                        ),
                        settings: { ...d.settings, environmentId: "" },
                      })),
                    )
                  }
                >
                  {t("deleteEnvironment")}
                </button>
                <button onClick={() => setEnvOpen(false)}>{t("close")}</button>
              </div>
            </>
          )}
        </Modal>
      )}
      {confirm && (
        <Modal title={confirm.title} onClose={() => setConfirm(undefined)}>
          <p>{confirm.hint}</p>
          <div className="dialog-actions">
            <button autoFocus onClick={() => setConfirm(undefined)}>
              {t("cancel")}
            </button>
            <button
              className="danger"
              onClick={() => {
                confirm.action();
                setConfirm(undefined);
              }}
            >
              {confirm.label}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
