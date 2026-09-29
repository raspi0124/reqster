import type { Browser } from "webextension-polyfill";
import { initial, type Data } from "./model";
let browser: Browser;
export const isExtension = () =>
  location.protocol === "chrome-extension:" ||
  location.protocol === "moz-extension:";
export async function load(): Promise<Data> {
  if (!isExtension()) return initial();
  browser = (await import("webextension-polyfill")).default;
  const value = await browser.storage.local.get("reqster");
  if (!value.reqster) return initial();
  const stored = value.reqster as Partial<Data>;
  if (
    stored.version !== 1 ||
    !Array.isArray(stored.requests) ||
    !Array.isArray(stored.collections) ||
    !Array.isArray(stored.environments) ||
    !Array.isArray(stored.history) ||
    !stored.settings ||
    !["ja", "en"].includes(stored.settings.language)
  )
    throw new Error("Unsupported or invalid storage data");
  return value.reqster as Data;
}
export async function persist(data: Data) {
  if (isExtension()) await browser.storage.local.set({ reqster: data });
}
// Call directly in the click handler: Firefox requires the permission request to retain the user gesture.
export function permit(url: string) {
  if (!isExtension()) return Promise.resolve(false);
  return browser.permissions.request({
    origins: [`${new URL(url).protocol}//${new URL(url).hostname}/*`],
  });
}
