import { build } from "vite";
import { mkdir, readFile, writeFile, readdir, cp, rm } from "node:fs/promises";
import { zipSync } from "fflate";
const { version } = JSON.parse(await readFile("package.json", "utf8"));
await build();
for (const target of ["chrome", "firefox"]) {
  const dir = `dist/${target}`;
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  await cp("dist/ui", dir, { recursive: true });
  const manifest = {
    manifest_version: 3,
    name: "Reqster",
    version,
    description:
      "A local API workspace. Send requests, inspect responses, and organize collections.",
    permissions: ["storage"],
    optional_host_permissions: ["http://*/*", "https://*/*"],
    icons: {
      16: "icon-16.png",
      32: "icon-32.png",
      48: "icon-48.png",
      128: "icon-128.png",
    },
    action: {
      default_title: "Open Reqster",
      default_icon: { 16: "icon-16.png", 32: "icon-32.png" },
    },
    background:
      target === "chrome"
        ? { service_worker: "background.js" }
        : { scripts: ["background.js"] },
    ...(target === "firefox"
      ? {
          browser_specific_settings: {
            gecko: {
              id: "reqster@reqster.local",
              strict_min_version: "140.0",
              data_collection_permissions: { required: ["none"] },
            },
          },
        }
      : {}),
  };
  await writeFile(`${dir}/manifest.json`, JSON.stringify(manifest, null, 2));
  await writeFile(
    `${dir}/background.js`,
    `const api = typeof browser !== 'undefined' ? browser : chrome; api.action.onClicked.addListener(() => api.tabs.create({url:api.runtime.getURL('index.html')}));\n`,
  );
  const files = {};
  async function walk(path, prefix = "") {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const name = prefix + entry.name;
      if (entry.isDirectory()) await walk(`${path}/${entry.name}`, `${name}/`);
      else
        files[name] = new Uint8Array(await readFile(`${path}/${entry.name}`));
    }
  }
  await walk(dir);
  await mkdir("artifacts", { recursive: true });
  await writeFile(`artifacts/reqster-${target}-${version}.zip`, zipSync(files));
}
