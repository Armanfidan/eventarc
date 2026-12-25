import { build } from "esbuild";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const result = await build({
  entryPoints: ["graph.tsx"],
  bundle: true,
  minify: true,
  jsx: "automatic",
  target: "safari26",
  outfile: "dist/graph.js",
  write: false,
  plugins: [
    {
      name: "local-layout-worker",
      setup(builder) {
        builder.onResolve({ filter: /elk-worker.min.js\?url$/ }, () => ({
          path: require.resolve("elkjs/lib/elk-worker.min.js"),
          namespace: "layout",
        }));
        builder.onLoad({ filter: /.*/, namespace: "layout" }, ({ path }) => ({
          contents: `export default URL.createObjectURL(new Blob([${JSON.stringify(readFileSync(path, "utf8"))}],{type:"text/javascript"}))`,
        }));
      },
    },
  ],
});
const file = (ext) => result.outputFiles.find((f) => f.path.endsWith(ext)).text;
writeFileSync(
  process.argv[2],
  `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>${file(".css")} body{margin:0;padding:8px;min-width:0}.inspectOpen{display:none!important}.graphCanvas{height:60dvh}#root{min-width:0}</style><div id="root"></div><script>${file(".js").replaceAll("</script", "<\\/script")}</script>`,
);
