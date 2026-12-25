import { readFile } from "node:fs/promises";
import { describe, it, expect } from "vitest";
import { zipSync, strToU8 } from "fflate";
import { validateVersion, validatePackage } from "../scripts/release.mjs";
const version = "0.1.0";
const pkg = { version };
const lock = { version, packages: { "": { version } } };
function fixture(target = "chrome") {
  const manifest = {
    name: "Reqster",
    version,
    manifest_version: 3,
    permissions: ["storage"],
    optional_host_permissions: ["http://*/*", "https://*/*"],
    icons: { 16: "icon-16.png" },
    action: { default_icon: { 16: "icon-16.png" } },
    background:
      target === "chrome"
        ? { service_worker: "background.js" }
        : { scripts: ["background.js"] },
    browser_specific_settings: { gecko: { id: "reqster@reqster.local" } },
  };
  const files = {
    "manifest.json": JSON.stringify(manifest),
    "background.js": "// background",
    "index.html":
      '<script src="./assets/index-test.js"></script><link href="./assets/index-test.css">',
    "assets/index-test.js": "// app",
    "assets/index-test.css": "body{}",
    "icon-16.png": "image",
  };
  return { manifest, files };
}
const pack = (files) =>
  zipSync(
    Object.fromEntries(
      Object.entries(files).map(([name, value]) => [name, strToU8(value)]),
    ),
  );
describe("release version gate", () => {
  it("accepts matching versions and version tags", () =>
    expect(validateVersion(pkg, lock, "refs/tags/v0.1.0")).toBe(version));
  it("allows normal branch CI without a version tag", () =>
    expect(validateVersion(pkg, lock, "refs/heads/main")).toBe(version));
  it("rejects a mismatched release tag", () =>
    expect(() => validateVersion(pkg, lock, "refs/tags/v9.0.0")).toThrow(
      "Tag must match",
    ));
  it("rejects mismatched lockfile versions", () =>
    expect(() => validateVersion(pkg, { ...lock, version: "0.2.0" })).toThrow(
      "Lockfile version",
    ));
  it.each(["01.0.0", "0.1.0-beta", "65536.0.0"])(
    "rejects unsupported extension version %s",
    (value) =>
      expect(() =>
        validateVersion(
          { version: value },
          { version: value, packages: { "": { version: value } } },
        ),
      ).toThrow(),
  );
});
describe("release archive validation", () => {
  it.each(["chrome", "firefox"])("validates the %s package", (target) => {
    const { files } = fixture(target);
    expect(
      Object.keys(validatePackage(pack(files), target, version)),
    ).toHaveLength(6);
  });
  it("rejects missing referenced assets", () => {
    const { files } = fixture();
    delete files["assets/index-test.js"];
    expect(() => validatePackage(pack(files), "chrome", version)).toThrow(
      "Missing HTML asset",
    );
  });
  it("rejects the wrong manifest version", () => {
    const { files, manifest } = fixture();
    manifest.version = "0.2.0";
    files["manifest.json"] = JSON.stringify(manifest);
    expect(() => validatePackage(pack(files), "chrome", version)).toThrow(
      "Manifest version",
    );
  });
  it("rejects unexpected distribution files", () => {
    const { files } = fixture();
    files[".env"] = "secret";
    expect(() => validatePackage(pack(files), "chrome", version)).toThrow(
      "Unexpected distribution file",
    );
  });
  it("rejects granting all hosts by default", () => {
    const { files, manifest } = fixture();
    manifest.host_permissions = ["<all_urls>"];
    files["manifest.json"] = JSON.stringify(manifest);
    expect(() => validatePackage(pack(files), "chrome", version)).toThrow(
      "Host permissions must remain optional",
    );
  });
  it("rejects mismatched browser backgrounds", () => {
    const { files } = fixture("firefox");
    expect(() => validatePackage(pack(files), "chrome", version)).toThrow();
  });
});
describe("release workflow", () => {
  it("packages separately from browser tests and publishes only that artifact", async () => {
    const text = await readFile(".github/workflows/ci.yml", "utf8");
    const [, packaging, , publishing] = text.split(
      /^  (?:package|e2e|release):$/m,
    );
    expect(packaging).toContain("id: packages");
    expect(packaging).not.toMatch(/setup:browsers|test:e2e|cache:/);
    expect(publishing).toContain("needs: [package, e2e]");
    expect(publishing).toContain(
      "artifact-ids: ${{ needs.package.outputs.packages }}",
    );
  });
});
