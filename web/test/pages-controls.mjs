import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const controls = ["checkbox", "first-title", "cold-reduction", "cold-kociemba", "recovery-title"];
const control = process.argv[2];
if (!control) {
  const output = process.env.CUBE_WEB_EVIDENCE;
  assert.ok(output, "Set CUBE_WEB_EVIDENCE to an external evidence directory");
  await mkdir(output, { recursive: true });
  for (const name of controls) {
    const result = spawnSync(process.execPath, [fileURLToPath(import.meta.url), name], {
      encoding: "utf8", timeout: 180000,
      env: { ...process.env, CUBE_WEB_EVIDENCE: path.join(output, name) },
    });
    const log = (result.stdout || "") + (result.stderr || "");
    await writeFile(path.join(output, `${name}.log`), log);
    assert.equal(result.error, undefined, `${name} must finish without a timeout`);
    assert.equal(result.status, 1, `${name} must fail the actual Pages suite`);
    assert.match(log, /AssertionError/);
    assert.match(log, name === "checkbox" ? /Keyboard control exists: #keep-searching/ : /Deliberately wrong solver title/);
    if (name === "recovery-title") assert.match(log, /data recovers on retry/);
    console.log(`PASS negative control: ${name} fails the affected Pages assertion`);
  }
} else {
  assert.ok(controls.includes(control));
  // Inject faults only in the browser DOM. The export and assertions are the
  // same ones used by test-pages, and every ordinary worker remains real.
  const launch = chromium.launchPersistentContext.bind(chromium);
  chromium.launchPersistentContext = async (...args) => {
    const context = await launch(...args);
    async function instrument(page, ordinal) {
      const target = control === "checkbox" || control === "first-title" ? 0 : control === "recovery-title" ? 3 : 1;
      if (ordinal !== target) return;
      await page.addInitScript(({ control }) => {
        new MutationObserver(() => {
          if (control === "checkbox") {
            const ready = document.getElementById("reset");
            if (ready && !ready.disabled) document.getElementById("keep-searching")?.remove();
          } else {
            const title = document.getElementById("sequence-title");
            if (!title?.textContent.startsWith("Your path to solved ·")) return;
            if (control === "cold-kociemba" && !title.textContent.includes("kociemba")) return;
            title.textContent = "Deliberately wrong solver title";
          }
        }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["disabled"] });
      }, { control });
    }
    await instrument(context.pages()[0], 0);
    const newPage = context.newPage.bind(context);
    let ordinal = 0;
    context.newPage = async (...args) => {
      const page = await newPage(...args);
      await instrument(page, ++ordinal);
      return page;
    };
    return context;
  };
  await import("./pages.mjs");
}
