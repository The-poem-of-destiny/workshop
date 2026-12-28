import { readFile } from "node:fs/promises";
import { assert, closePage } from "./harness.mjs";

export async function checkMigrationDownload({ browser, base, observePage, check }) {
  await check("format migration only exports the latest file even when reads finish out of order", async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    try {
      await observePage(page);
      await page.goto(base);
      await page.getByRole("navigation", { name: "浏览范围" }).getByRole("button", { name: "官方工具" }).click();
      await page.getByRole("article").filter({ hasText: "新旧格式双向迁移" }).getByRole("button").click();
      // Keep real file bytes, conversion and download. Only vary completion order.
      await page.evaluate(() => {
        const read = File.prototype.text;
        File.prototype.text = async function () {
          const reading = read.call(this);
          if (this.name !== "A.json") return reading;
          return new Promise((resolve) => {
            window.finishFirst = async () => {
              resolve(await reading);
              await new Promise((paint) => requestAnimationFrame(() => requestAnimationFrame(paint)));
            };
          });
        };
      });
      const choose = (name) =>
        page.locator('input[type="file"]').setInputFiles({
          name: `${name}.json`,
          mimeType: "application/json",
          buffer: Buffer.from(JSON.stringify({ entries: [{ name: "[工坊][DLC][角色][角色]档案", content: name }] })),
        });
      await choose("A");
      await choose("B");
      const download = page.getByRole("button", { name: /^下载 / });
      await download.waitFor();
      await page.evaluate(() => window.finishFirst());
      const [file] = await Promise.all([page.waitForEvent("download"), download.click()]);
      const data = JSON.parse(await readFile(await file.path(), "utf8"));
      assert(
        file.suggestedFilename() === "B-旧版兼容.json" && data.entries[0].content === "B",
        "the downloaded name and content both belong to the last selection",
      );
    } finally {
      await closePage(page);
    }
  });
}
