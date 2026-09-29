import puppeteer from "puppeteer";
import { readFile } from "node:fs/promises";
const browser = await puppeteer.launch({
  headless: true,
  args: ["--no-sandbox"],
});
try {
  const page = await browser.newPage();
  const svg = await readFile("public/icon.svg", "utf8");
  for (const size of [16, 32, 48, 128]) {
    await page.setViewport({ width: size, height: size, deviceScaleFactor: 1 });
    await page.setContent(
      `<style>body{margin:0}svg{width:100%;height:100%}</style>${svg}`,
    );
    await page.screenshot({
      path: `public/icon-${size}.png`,
      omitBackground: true,
    });
  }
} finally {
  await browser.close();
}
