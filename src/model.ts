export type Row = {
  id: string;
  enabled: boolean;
  key: string;
  value: string;
  secret?: boolean;
  file?: File;
  kind?: "text" | "file";
};
export type RequestDraft = {
  id: string;
  name: string;
  collectionId: string;
  method: string;
  url: string;
  query: Row[];
  headers: Row[];
  bodyType: "none" | "json" | "text" | "urlencoded" | "multipart";
  body: string;
  fields: Row[];
  auth: "none" | "basic" | "bearer";
  username: string;
  password: string;
  token: string;
  cookies: boolean;
  timeout: number;
};
export type Environment = { id: string; name: string; variables: Row[] };
export type Result = {
  status: number;
  statusText: string;
  duration: number;
  size: number;
  headers: [string, string][];
  body: string;
  truncated: boolean;
  url: string;
};
export type History = {
  id: string;
  at: string;
  request: RequestDraft;
  summary: string;
};
export type Data = {
  version: 1;
  requests: RequestDraft[];
  collections: { id: string; name: string }[];
  environments: Environment[];
  history: History[];
  settings: { language: "ja" | "en"; environmentId: string };
};
export const id = () => crypto.randomUUID();
export const row = (): Row => ({ id: id(), enabled: true, key: "", value: "" });
export const fresh = (): RequestDraft => ({
  id: id(),
  name: "",
  collectionId: "default",
  method: "GET",
  url: "",
  query: [],
  headers: [],
  bodyType: "none",
  body: "",
  fields: [],
  auth: "none",
  username: "",
  password: "",
  token: "",
  cookies: false,
  timeout: 30000,
});
export const initial = (): Data => ({
  version: 1,
  requests: [],
  collections: [{ id: "default", name: "My collection" }],
  environments: [],
  history: [],
  settings: { language: "ja", environmentId: "" },
});
const sensitive =
  /authorization|cookie|token|secret|password|passwd|pwd|api[-_]?key|credential|signature|session|jwt/i;
// Short names count only as whole words, so "monkey" and "design" are kept.
const sensitiveWord = /(?<![a-z])(key|code|sig|sid)(?![a-z])/i;
const isSensitive = (name: string) =>
  sensitive.test(name) ||
  sensitiveWord.test(
    name.replace(/[a-z\d](?=[A-Z])|[A-Z](?=[A-Z][a-z])/g, "$& "),
  );
function withoutUserInfo(url: string) {
  // A URL that cannot be parsed has no reliable host boundary: cut through the last "@".
  if (!url.includes("{{") && !URL.canParse(url))
    return url.replace(/^(\s*https?:[/\\]*).*@/is, "$1");
  return url.replace(/^(\s*https?:[/\\]*|[^/\\?#]*:[/\\]{2})[^/\\?#]*@/i, "$1");
}
export function sanitized(
  d: RequestDraft,
  includeSecrets = false,
): RequestDraft {
  const clean = (r: Row) => {
    const { file, ...rest } = r;
    return {
      ...rest,
      value: !includeSecrets && (r.secret || isSensitive(r.key)) ? "" : r.value,
    };
  };
  let url = d.url;
  if (!includeSecrets) {
    url = withoutUserInfo(url).split("#")[0];
    url = url.replace(/([?&])([^=&#]+)=([^&#]*)/g, (match, sep, key) => {
      let decoded = key;
      try {
        decoded = decodeURIComponent(key);
      } catch {
        /* Retain malformed names without throwing. */
      }
      return isSensitive(decoded) ? `${sep}${key}=` : match;
    });
  }
  return {
    ...d,
    url,
    query: d.query.map(clean),
    headers: d.headers.map(clean),
    fields: d.fields.map(clean),
    username: includeSecrets ? d.username : "",
    password: includeSecrets ? d.password : "",
    token: includeSecrets ? d.token : "",
    body: includeSecrets ? d.body : "",
  };
}
export function historyRequest(d: RequestDraft): RequestDraft {
  const request = sanitized(d);
  return {
    ...request,
    fields: request.fields.map((r) => ({ ...r, value: "" })),
  };
}
// Earlier versions kept form values in history. Returns the same object when nothing changes.
export function clearHistoryFields(data: Data): Data {
  if (!data.history.some((h) => h.request.fields.some((r) => r.value)))
    return data;
  return {
    ...data,
    history: data.history.map((h) => ({
      ...h,
      request: {
        ...h.request,
        fields: h.request.fields.map((r) => ({ ...r, value: "" })),
      },
    })),
  };
}
