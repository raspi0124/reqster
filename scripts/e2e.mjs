import { execFileSync } from "node:child_process";
import { Builder, By, Key, until } from "selenium-webdriver";
import firefox from "selenium-webdriver/firefox.js";
import chrome from "selenium-webdriver/chrome.js";
import { executablePath } from "puppeteer";
import { mkdir, writeFile, readFile, mkdtemp } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import assert from "node:assert/strict";
import { makeServer } from "./test-server.mjs";
const target = process.env.BROWSER || "firefox";
const { version } = JSON.parse(await readFile("package.json", "utf8"));
const { server, calls } = makeServer();
const port = target === "chrome" ? 18766 : 18765;
await new Promise((r) => server.listen(port, "127.0.0.1", r));
const base = `http://127.0.0.1:${port}`;
const downloads = await mkdtemp(path.join(os.tmpdir(), "reqster-downloads-"));
let driver;
const checks = [];
async function check(name, fn) {
  await fn();
  checks.push(name);
  console.log(`PASS ${target}: ${name}`);
}
try {
  if (target === "firefox") {
    const options = new firefox.Options()
      .setBinary(
        process.env.FIREFOX_BINARY ||
          path.resolve(".cache/browser/firefox/firefox"),
      )
      .addArguments("-headless", "-remote-allow-system-access")
      .setPreference("browser.download.folderList", 2)
      .setPreference("browser.download.dir", downloads)
      .setPreference("browser.helperApps.neverAsk.saveToDisk", "text/plain")
      .setPreference(
        "extensions.webextensions.uuids",
        JSON.stringify({
          "reqster@reqster.local": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        }),
      );
    const service = new firefox.ServiceBuilder(
      process.env.GECKODRIVER || path.resolve(".cache/browser/geckodriver"),
    );
    driver = await new Builder()
      .forBrowser("firefox")
      .setFirefoxOptions(options)
      .setFirefoxService(service)
      .build();
    await driver.installAddon(
      path.resolve(`artifacts/reqster-firefox-${version}.zip`),
      true,
    );
    await driver.setContext("chrome");
    await driver.executeScript(
      "gBrowser.selectedBrowser.loadURI(Services.io.newURI('moz-extension://bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/index.html'),{triggeringPrincipal:Services.scriptSecurityManager.getSystemPrincipal()});",
    );
    await driver.setContext("content");
  } else {
    const options = new chrome.Options()
      .setUserPreferences({
        "download.default_directory": downloads,
        "download.prompt_for_download": false,
      })
      .setChromeBinaryPath(process.env.CHROME_BINARY || executablePath())
      .addArguments(
        ...(process.env.HEADFUL ? [] : ["--headless=new"]),
        "--no-sandbox",
        "--disable-dev-shm-usage",
        "--no-zygote",
        "--single-process",
        "--disable-gpu",
        "--enable-unsafe-extension-debugging",
        `--load-extension=${process.env.CHROME_EXTENSION_PATH || path.resolve("dist/chrome")}`,
        `--apps-gallery-install-auto-confirm-for-tests=${process.env.PERMISSION_DENY ? "cancel" : "accept"}`,
      );
    let builder = new Builder().forBrowser("chrome").setChromeOptions(options);
    if (process.env.CHROMEDRIVER_URL)
      builder = builder.usingServer(process.env.CHROMEDRIVER_URL);
    else
      builder = builder.setChromeService(
        new chrome.ServiceBuilder(
          process.env.CHROMEDRIVER ||
            path.resolve(
              `.cache/browser/chromedriver-${process.arch === "arm64" ? "linux-arm64" : "linux64"}/chromedriver`,
            ),
        ),
      );
    driver = await builder.build();
    const targets = await driver.sendAndGetDevToolsCommand(
      "Target.getTargets",
      {},
    );
    const ext = targets.targetInfos.find((t) =>
      t.url.startsWith("chrome-extension://"),
    );
    assert(ext, JSON.stringify(targets));
    await driver.get(new URL("index.html", ext.url).href);
  }
  await driver
    .manage()
    .setTimeouts({ implicit: 0, pageLoad: 90000, script: 30000 });
  await driver.manage().window().setRect({ width: 1440, height: 1000 });
  const find = (selector) => driver.findElement(By.css(selector));
  const clickText = async (text, scope = "") => {
    const elements = await driver.findElements(By.css(`${scope}button`));
    for (const el of elements)
      if (
        (await el.getText()).replace(/\s+/g, " ").trim() ===
        text.replace(/\s+/g, " ").trim()
      ) {
        await el.click();
        return;
      }
    throw new Error(`Button not found: ${text}`);
  };
  const input = async (selector, value) => {
    const el = await find(selector);
    await el.clear();
    await el.sendKeys(value);
    const actual = await el.getAttribute("value");
    if ((await el.getAttribute("type")) === "number")
      assert.equal(Number(actual), Number(value));
    else assert.equal(actual, value);
  };
  const select = async (selector, value) => {
    for (const el of await driver.findElements(By.css(`${selector} option`))) {
      if ((await el.getAttribute("value")) === value) {
        await el.click();
        return;
      }
    }
    throw new Error(`Option not found: ${value}`);
  };
  await driver.wait(
    until.elementLocated(By.css('[aria-label="表示言語"]')),
    15000,
  );
  await driver.wait(
    until.elementIsEnabled(await find('[aria-label="表示言語"]')),
    10000,
  );
  await check("Japanese / English UI", async () => {
    await select('[aria-label="表示言語"]', "en");
    await driver.wait(
      until.elementLocated(By.css('[aria-label="Request URL"]')),
      3000,
    );
  });
  const permission = async (accept = true) => {
    if (target === "chrome" && process.env.HEADFUL) {
      await new Promise((r) => setTimeout(r, 800));
      execFileSync("python3", [
        "scripts/x11.py",
        "screenshot",
        "artifacts/chrome-permission.png",
      ]);
      execFileSync("python3", [
        "scripts/x11.py",
        "key",
        ...(accept ? ["Tab", "Return"] : ["Return"]),
      ]);
    }
    if (target === "firefox") {
      await driver.setContext("chrome");
      try {
        await driver.wait(
          async () =>
            driver.executeScript(
              'return !!document.querySelector("popupnotification[popupid=addon-webext-permissions]");',
            ),
          10000,
        );
        await driver.executeScript(
          `const popup=document.querySelector('popupnotification[popupid="addon-webext-permissions"]'); popup.${accept ? "button" : "secondaryButton"}.click();`,
        );
      } finally {
        await driver.setContext("content");
      }
    }
  };
  const send = async ({ permissionPrompt = false, accept = true } = {}) => {
    await (await find(".url-bar button")).click();
    if (permissionPrompt) await permission(accept);
    await driver.wait(
      async () =>
        !(await driver.findElements(By.xpath("//button[contains(.,'Stop')]")))
          .length,
      30000,
    );
  };
  const response = async () =>
    JSON.parse(await (await find('[data-testid="response-body"]')).getText());
  await check(
    "Host permission denied: no request leaves extension",
    async () => {
      await input('[aria-label="Request URL"]', `${base}/echo`);
      await send({ permissionPrompt: true, accept: false });
      assert.equal(calls.length, 0);
      assert.match(
        await (await find('[role="alert"]')).getText(),
        /not granted/,
      );
    },
  );
  await check("Host permission granted and GET response", async () => {
    await input('[aria-label="Request URL"]', `${base}/echo?hello=world`);
    await send({ permissionPrompt: true });
    assert.equal((await response()).method, "GET");
    assert.deepEqual((await response()).query, [["hello", "world"]]);
  });
  await check("All HTTP methods", async () => {
    for (const method of [
      "POST",
      "PUT",
      "PATCH",
      "DELETE",
      "OPTIONS",
      "HEAD",
      "GET",
    ]) {
      await select('[aria-label="HTTP method"]', method);
      await send();
      assert.equal(calls.at(-1).method, method);
    }
  });
  await check("JSON request and custom headers", async () => {
    await select('[aria-label="HTTP method"]', "POST");
    await clickText("Body");
    await (await find('[name="bodyType"][value="json"]')).click();
    await input("textarea", '{"hello":"世界"}');
    await clickText("Headers\n0");
    await clickText("＋ Add row");
    await input('[aria-label="Key 1"]', "X-Custom");
    await input('[aria-label="Value 1"]', "reqster");
    await send();
    const r = await response();
    assert.equal(r.headers["x-custom"], "reqster");
    assert.equal(JSON.parse(r.body).hello, "世界");
  });
  if (target === "chrome")
    await check("Typing does not format the response again", async () => {
      await driver.executeScript(
        "const original=JSON.stringify;window.formatCalls=0;JSON.stringify=(...args)=>{if(args[2]===2)window.formatCalls++;return original(...args);};",
      );
      const calls = () => driver.executeScript("return window.formatCalls");
      await send();
      assert.equal(await calls(), 1);
      await input('[aria-label="Value 1"]', "reqster2");
      assert.equal(await calls(), 1);
      await input('[aria-label="Value 1"]', "reqster");
    });
  await check("Response views, clipboard and download", async () => {
    await clickText("Raw");
    const raw = await (await find('[data-testid="response-body"]')).getText();
    assert.equal(JSON.parse(raw).headers["x-custom"], "reqster");
    await clickText("Pretty");
    assert.match(
      await (await find('[data-testid="response-body"]')).getText(),
      /\n/,
    );
    await clickText("Headers", ".response-toolbar ");
    assert.match(
      await (await find(".response-headers")).getText(),
      /x-reqster-test/,
    );
    await clickText("Raw");
    await clickText("Copy");
    await driver.wait(until.elementLocated(By.css(".toast")), 3000);
    assert.match(await (await find(".toast")).getText(), /Copied/);
    await clickText("Download");
    const file = path.join(downloads, "reqster-response.txt");
    await driver.wait(async () => {
      try {
        return (await readFile(file, "utf8")) === raw;
      } catch {
        return false;
      }
    }, 5000);
  });
  await check("Basic and Bearer authentication", async () => {
    await clickText("Auth");
    await select(".auth-fields select", "basic");
    await input(".auth-fields input:not([type=password])", "user");
    await input(".auth-fields input[type=password]", "pass");
    await send();
    assert.equal(
      (await response()).headers.authorization,
      "Basic dXNlcjpwYXNz",
    );
    await select(".auth-fields select", "bearer");
    await input(".auth-fields input[type=password]", "test-token");
    await send();
    assert.equal((await response()).headers.authorization, "Bearer test-token");
    await select(".auth-fields select", "none");
  });
  await check("URL encoded fields", async () => {
    await clickText("Body");
    await (await find('[name="bodyType"][value="urlencoded"]')).click();
    await clickText("＋ Add row");
    await input('[aria-label="Key 1"]', "name");
    await input('[aria-label="Value 1"]', "hello & world");
    await send();
    assert.equal((await response()).body, "name=hello+%26+world");
  });
  await check("Multipart file upload", async () => {
    await (await find('[name="bodyType"][value="multipart"]')).click();
    await select('[aria-label="Body 1"]', "file");
    await mkdir("artifacts", { recursive: true });
    await writeFile("artifacts/upload.txt", "reqster upload");
    await (
      await find('[type="file"]')
    ).sendKeys(
      process.env.CHROME_UPLOAD_PATH && target === "chrome"
        ? process.env.CHROME_UPLOAD_PATH
        : path.resolve("artifacts/upload.txt"),
    );
    await send();
    const r = await response();
    assert.match(r.headers["content-type"], /boundary=/);
    assert.match(r.body, /reqster upload/);
  });
  await check("Cookie opt-in and opt-out", async () => {
    await select('[aria-label="HTTP method"]', "GET");
    const current = await driver.getCurrentUrl();
    await driver.switchTo().newWindow("tab");
    await driver.get(`${base}/set-cookie`);
    await driver.close();
    await driver.switchTo().window((await driver.getAllWindowHandles())[0]);
    assert.equal(await driver.getCurrentUrl(), current);
    await clickText("Settings");
    await send();
    assert.equal((await response()).headers.cookie, undefined);
    await (await find('.settings-fields input[type="checkbox"]')).click();
    await send();
    assert.match(
      (await response()).headers.cookie,
      /reqster_session=test-session/,
    );
  });
  await check("HTTP errors remain readable responses", async () => {
    await input('[aria-label="Request URL"]', `${base}/error`);
    await send();
    assert.match(await (await find(".response-meta")).getText(), /422/);
    assert.equal((await response()).path, "/error");
  });
  await check("Timeout and cancel", async () => {
    await input('[aria-label="Request URL"]', `${base}/slow`);
    await input('.settings-fields input[type="number"]', "100");
    await send();
    assert.match(await (await find('[role="alert"]')).getText(), /timed out/);
    await input('.settings-fields input[type="number"]', "30000");
    await (await find(".url-bar button")).click();
    await (await find(".url-bar button")).click();
    await driver.wait(until.elementLocated(By.css('[role="alert"]')), 3000);
    assert.match(await (await find('[role="alert"]')).getText(), /canceled/);
  });
  await check(
    "Environment variables and undefined-variable validation",
    async () => {
      await clickText("■ Stop").catch(() => {});
      await (await find('[aria-label="Edit environments"]')).click();
      await clickText("＋ Add environment");
      await input("dialog label>input", "Local API");
      await clickText("＋ Add row");
      await input('dialog [aria-label="Key 1"]', "base");
      await input('dialog [aria-label="Value 1"]', base);
      await clickText("Close", "dialog ");
      await input('[aria-label="Request URL"]', "{{base}}/echo?env=active");
      await send();
      assert.deepEqual((await response()).query, [["env", "active"]]);
      await input('[aria-label="Request URL"]', "{{missing}}/echo");
      await send();
      assert.match(
        await (await find('[role="alert"]')).getText(),
        /Undefined variable/,
      );
    },
  );
  await check("Response cap and redirect refusal", async () => {
    await input('[aria-label="Request URL"]', `${base}/large`);
    await send();
    assert.match(
      await (await find(".response-card .banner")).getText(),
      /5 MiB/,
    );
    await input('[aria-label="Request URL"]', `${base}/redirect`);
    await send();
    assert.match(await (await find('[role="alert"]')).getText(), /Redirects/);
  });
  await check(
    "Saved request survives reload; history strips secrets",
    async () => {
      await input('[aria-label="Request URL"]', `${base}/echo`);
      await clickText("↓ Save");
      await input("dialog input:not([type=checkbox])", "Saved test");
      await clickText("Save", "dialog ");
      await driver.wait(
        async () => !(await driver.findElements(By.css("dialog"))).length,
        3000,
      );
      // Put form values into the stored data as an earlier version would have.
      await driver.executeAsyncScript(
        `const done=arguments[arguments.length-1];const storage=(typeof browser==='undefined'?chrome:browser).storage.local;storage.get('reqster').then(({reqster})=>{const fields=[{id:'f',enabled:true,key:'comment',value:'earlier'}];reqster.requests[0].fields=fields;reqster.history[0].request.fields=fields;return storage.set({reqster});}).then(()=>done());`,
      );
      await driver.navigate().refresh();
      await driver.wait(until.elementLocated(By.css(".saved-request")), 5000);
      await (await find(".saved-request")).click();
      assert.equal(
        await (await find('[aria-label="Request URL"]')).getAttribute("value"),
        `${base}/echo`,
      );
      const stored = await driver.executeAsyncScript(
        `const done=arguments[arguments.length-1];(typeof browser==='undefined'?chrome:browser).storage.local.get('reqster').then(done);`,
      );
      assert(stored.reqster.history.length > 0);
      assert.equal(stored.reqster.requests[0].fields[0].value, "earlier");
      assert.equal(stored.reqster.history[0].request.fields[0].key, "comment");
      for (const h of stored.reqster.history) {
        assert.equal(h.request.token, "");
        assert.equal(h.request.password, "");
        assert.equal(h.request.body, "");
        assert(h.request.fields.every((r) => r.value === ""));
        assert(!("body" in h));
      }
    },
  );
  await send();
  await select('[aria-label="Language"]', "ja");
  await driver.manage().window().setRect({ width: 640, height: 1000 });
  await driver.wait(
    async () =>
      driver.executeScript(
        "return document.documentElement.scrollWidth <= window.innerWidth",
      ),
    3000,
  );
  await writeFile(
    `artifacts/${target}-narrow.png`,
    await driver.takeScreenshot(),
    "base64",
  );
  await driver.manage().window().setRect({ width: 1440, height: 1000 });
  await mkdir("artifacts", { recursive: true });
  await writeFile(
    `artifacts/${target}-workspace.png`,
    await driver.takeScreenshot(),
    "base64",
  );
  const caps = await driver.getCapabilities();
  await writeFile(
    `artifacts/${target}-e2e.json`,
    JSON.stringify(
      {
        browser: caps.get("browserName"),
        version: caps.get("browserVersion"),
        checks,
        at: new Date().toISOString(),
      },
      null,
      2,
    ),
  );
} catch (e) {
  console.error(e);
  if (driver) {
    await mkdir("artifacts", { recursive: true });
    await writeFile(
      `artifacts/${target}-failure.png`,
      await driver.takeScreenshot(),
      "base64",
    ).catch(() => {});
  }
  process.exitCode = 1;
} finally {
  if (driver) await driver.quit();
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
}
