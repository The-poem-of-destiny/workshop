import { createRequire } from "node:module";

// addScriptTag needs the browser global build. jQuery 4's ESM entry is a Node wrapper.
const require = createRequire(import.meta.url);
export const jqueryScriptPath = require.resolve("jquery");

export function installTavernHost() {
  const read = (key) => JSON.parse(localStorage.getItem(key) ?? "[]");
  const write = (key, v) => {
    window.hostWrites++;
    localStorage.setItem(key, JSON.stringify(v));
  };
  const context = {
    characterId: 0,
    characters: [{ name: "A", avatar: "a.png", data: { system_prompt: "", post_history_instructions: "" } }],
    loadWorldInfo: async () => ({ entries: {} }),
    saveWorldInfo: async () => {
      window.hostWrites++;
    },
  };
  Object.assign(window, {
    hostWrites: 0,
    buttons: {},
    eventOn: (name, fn) => (window.buttons[name] = fn),
    getButtonEvent: (n) => n,
    getScriptButtons: () => [],
    replaceScriptButtons: () => {
      window.hostWrites++;
    },
    SillyTavern: { getContext: () => context },
    getScriptId: () => "isolated",
    getWorldbookNames: () => ["Book"],
    getCharWorldbookNames: () => ({ primary: "Book", additional: [] }),
    getWorldbook: async () => read("book"),
    updateWorldbookWith: async (_name, updater) => write("book", await updater(read("book"))),
    getTavernRegexes: ({ type }) => (type === "global" ? [] : read("regex")),
    updateTavernRegexesWith: async (updater) => write("regex", await updater(read("regex"))),
    getVariables: () => ({}),
    updateVariablesWith: () => {
      window.hostWrites++;
    },
    getTavernHelperVersion: () => "4.13.1",
  });
}

export async function loadTavernScript(page, bundle) {
  await page.route("https://host.site.test/", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: '<meta name="viewport" content="width=device-width, initial-scale=1"><body><iframe name="helper" hidden></iframe>',
    }),
  );
  await page.goto("https://host.site.test/");
  await page.addScriptTag({ path: jqueryScriptPath });
  const script = page.frame({ name: "helper" });
  await script.evaluate(installTavernHost);
  await script.evaluate(() => {
    // TavernHelper collects the script realm's console, not the host or Workshop page.
    window.logs = [];
    for (const level of ["error", "warn"]) {
      console[level] = (...args) => window.logs.push({ level, text: args.map(String).join(" "), argc: args.length });
    }
  });
  await script.addScriptTag({ path: bundle });
  await script.waitForFunction(() => !!window.buttons.命定创意工坊);
  return script;
}
