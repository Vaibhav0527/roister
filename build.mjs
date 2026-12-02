import { build } from "esbuild";
import { mkdir, copyFile } from "node:fs/promises";
await mkdir("dist", { recursive: true });
await build({
  entryPoints: ["ui/App.tsx"],
  bundle: true,
  minify: true,
  outdir: "dist",
  entryNames: "app",
  jsx: "automatic",
  define: { "process.env.NODE_ENV": '"production"' },
});
await copyFile("ui/index.html", "dist/index.html");
