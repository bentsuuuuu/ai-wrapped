import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Plugin } from "vite";

const dir = join(import.meta.dirname, "../src/wrapped/fonts");

/** Puts the licence of every shipped font in licenses/ of the build: the OFL asks for it with each copy. */
export const fontLicences = (): Plugin => ({
  name: "font-licences",
  generateBundle() {
    for (const name of readdirSync(dir).filter((file) => /^OFL.*\.txt$/.test(file))) {
      this.emitFile({ type: "asset", fileName: `licenses/${name}`, source: readFileSync(join(dir, name)) });
    }
  },
});
