import { mkdir, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { executablePath } from "puppeteer";
import path from "node:path";
// Linux test tooling. Versions match the validation report; runtime users need no tooling.
const arm = process.arch === "arm64";
const dir = path.resolve(".cache/browser");
await mkdir(dir, { recursive: true });
async function download(url, name) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status}: ${url}`);
  const dest = path.join(dir, name);
  await writeFile(dest, new Uint8Array(await res.arrayBuffer()));
  return dest;
}
const firefox = await download(
  `https://archive.mozilla.org/pub/firefox/releases/156.0.1/${arm ? "linux-aarch64" : "linux-x86_64"}/en-US/firefox-156.0.1.tar.xz`,
  "firefox.tar.xz",
);
execFileSync("tar", ["-xf", firefox, "-C", dir]);
const gecko = await download(
  `https://github.com/mozilla/geckodriver/releases/download/v0.36.0/geckodriver-v0.36.0-${arm ? "linux-aarch64" : "linux64"}.tar.gz`,
  "geckodriver.tar.gz",
);
execFileSync("tar", ["-xf", gecko, "-C", dir]);
const platform = arm ? "linux-arm64" : "linux64";
const driver = await download(
  `https://storage.googleapis.com/chrome-for-testing-public/154.0.8037.57/${platform}/chromedriver-${platform}.zip`,
  "chromedriver.zip",
);
execFileSync("unzip", ["-qo", driver, "-d", dir]);
console.log(
  `Firefox: ${path.join(dir, "firefox/firefox")}\nChrome: ${executablePath()}\nChromeDriver: ${path.join(dir, `chromedriver-${platform}/chromedriver`)}`,
);
