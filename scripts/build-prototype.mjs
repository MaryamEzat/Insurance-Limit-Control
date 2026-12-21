// Builds the UX prototype: ONE html file with dummy data only (dist-prototype/Insurance-Limit-Control-UX-prototype.html),
// then checks the file holds nothing from the real environment. Run: npm run build:prototype
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
await build({ root, configFile: path.join(root, "vite.prototype.config.ts"), logLevel: "warn" });

const out = path.join(root, "dist-prototype");
const final = path.join(out, "Insurance-Limit-Control-UX-prototype.html");
fs.renameSync(path.join(out, "prototype.html"), final);

// Nothing of the real environment may be inside the file.
const html = fs.readFileSync(final, "utf8");
const forbidden = [
  "crm4.dynamics", "dynamics.com", "org319b4ea9", "540fe41e-52da", "9ce6fb09-5b63", "656752be-04fa", "8936f965-7c96",
  "cr301_", "ilc_", "@microsoft/power-apps", "getContext", "powerplatform", "apps.powerapps.com",
];
const found = forbidden.filter((s) => html.toLowerCase().includes(s.toLowerCase()));
if (found.length) {
  fs.rmSync(final);
  console.error("The prototype was NOT created: it still contains " + found.map((s) => `"${s}"`).join(", ") + ".");
  process.exit(1);
}
console.log(`Prototype ready: ${final} (${Math.round(html.length / 1024)} KB). No environment ids, table names or Dataverse code inside.`);
