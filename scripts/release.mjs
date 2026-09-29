import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { unzipSync } from "fflate";

export function validateVersion(pkg, lock, ref = "") {
  const version = pkg.version;
  assert.match(
    version,
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/,
    "Version must be X.Y.Z",
  );
  assert(
    version.split(".").every((n) => Number(n) <= 65535),
    "Version components must fit the extension manifest",
  );
  assert.equal(lock.version, version, "Lockfile version mismatch");
  assert.equal(
    lock.packages[""].version,
    version,
    "Root lockfile version mismatch",
  );
  if (ref.startsWith("refs/tags/"))
    assert.equal(ref, `refs/tags/v${version}`, "Tag must match package.json");
  return version;
}

export function validatePackage(bytes, target, version) {
  const files = unzipSync(bytes);
  for (const name of Object.keys(files)) {
    assert(
      !name.startsWith("/") && !name.split("/").includes(".."),
      "Unsafe ZIP path",
    );
    assert(
      /^(manifest\.json|background\.js|index\.html|icon(?:-\d+\.png|\.svg)|assets\/[\w.-]+\.(?:js|css))$/.test(
        name,
      ),
      `Unexpected distribution file: ${name}`,
    );
  }
  const manifest = JSON.parse(new TextDecoder().decode(files["manifest.json"]));
  assert.equal(manifest.version, version, "Manifest version mismatch");
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.name, "Reqster");
  assert.deepEqual(manifest.permissions, ["storage"]);
  assert.deepEqual(manifest.optional_host_permissions, [
    "http://*/*",
    "https://*/*",
  ]);
  assert(!manifest.host_permissions, "Host permissions must remain optional");
  if (target === "chrome")
    assert.deepEqual(manifest.background, { service_worker: "background.js" });
  else {
    assert.deepEqual(manifest.background, { scripts: ["background.js"] });
    assert.equal(
      manifest.browser_specific_settings.gecko.id,
      "reqster@reqster.local",
    );
  }
  for (const name of [
    "index.html",
    "background.js",
    ...Object.values(manifest.icons),
    ...Object.values(manifest.action.default_icon),
  ])
    assert(files[name]?.length, `Missing file: ${name}`);
  const html = new TextDecoder().decode(files["index.html"]);
  for (const [, relative] of html.matchAll(/(?:src|href)="\.\/([^"?#]+)"/g))
    assert(files[relative]?.length, `Missing HTML asset: ${relative}`);
  assert(
    Object.keys(files).some((name) => /^assets\/index-.+\.js$/.test(name)),
    "Missing application bundle",
  );
  assert(
    Object.keys(files).some((name) => /^assets\/index-.+\.css$/.test(name)),
    "Missing stylesheet",
  );
  return files;
}

export async function prepareRelease() {
  const pkg = JSON.parse(await readFile("package.json", "utf8"));
  const lock = JSON.parse(await readFile("package-lock.json", "utf8"));
  const version = validateVersion(pkg, lock, process.env.GITHUB_REF);
  const sums = [];
  for (const target of ["chrome", "firefox"]) {
    const name = `reqster-${target}-${version}.zip`;
    const bytes = await readFile(`artifacts/${name}`);
    const files = validatePackage(bytes, target, version);
    for (const [entry, content] of Object.entries(files))
      assert.deepEqual(
        Buffer.from(content),
        await readFile(`dist/${target}/${entry}`),
        `ZIP does not match build: ${entry}`,
      );
    sums.push(`${createHash("sha256").update(bytes).digest("hex")}  ${name}`);
  }
  await writeFile("artifacts/SHA256SUMS", `${sums.join("\n")}\n`);
  await writeFile(
    "artifacts/release-notes.md",
    `Reqster ${version} — Firefox・Chrome向けのAPIクライアント拡張です。

- GET / POST / PUT / PATCH / DELETE / HEAD / OPTIONS、ヘッダー・本文編集、Basic / Bearer認証、Cookie切替に対応します。
- 日英UI、保存コレクション、履歴、環境変数を利用できます。データはブラウザ内に保存します。
- Chrome: \`reqster-chrome-${version}.zip\` を展開し、\`chrome://extensions\` のデベロッパーモードから「パッケージ化されていない拡張機能を読み込む」で導入します。
- Firefox: \`reqster-firefox-${version}.zip\` を展開し、\`about:debugging#/runtime/this-firefox\` で \`manifest.json\` を一時読み込みします。**未署名**のため、通常版への恒久インストールにはMozillaの署名が必要です。

パッケージは単体テストと、Chrome / Firefoxへ実際の拡張を読み込むE2Eを通過してから公開されます。実測ブラウザバージョンとシナリオは添付の \`chrome-e2e.json\` / \`firefox-e2e.json\`、整合性確認には \`SHA256SUMS\` を参照してください。スクリーンショットはActionsの \`test-evidence\` artifactに14日間保持します。

デスクトップ向けです。Windows / macOS、旧ブラウザ、モバイルでの実機検証は含みません。機能・保存データの扱い・制限はリポジトリのREADMEを参照してください。
`,
  );
  console.log(
    `Validated Reqster ${version}; checksums and release notes generated.`,
  );
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await prepareRelease();
