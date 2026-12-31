import { build } from "esbuild";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scripts = fileURLToPath(new URL(".", import.meta.url));
const out = process.argv[2];
if (!out) throw new Error("Supply an output directory outside the source tree");
for (const name of ["native-worker", "native-admin", "native-migrate"]) {
  const common = {
    entryPoints: [resolve(scripts, name + ".mjs")],
    platform: "node",
    bundle: true,
    target: "node24",
    external: ["pg", "nodemailer"],
    legalComments: "none",
  };
  if (name === "native-worker") {
    // The same runner is used on both runtimes. Only its environment reader
    // changes, so admission, checkpoint recovery and unknown outcomes agree.
    await build({
      ...common,
      format: "cjs",
      outfile: resolve(out, name + ".cjs"),
      define: { "Deno.env.get": "workerSetting" },
      banner: { js: "const workerSetting=(name)=>process.env[name];" },
    });
  } else {
    await build({
      ...common,
      format: "esm",
      outfile: resolve(out, name + ".mjs"),
      define: { "import.meta.main": "false" },
      banner: {
        js: "import {createRequire} from 'node:module';const require=createRequire(import.meta.url);",
      },
    });
  }
}
