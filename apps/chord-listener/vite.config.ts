import { defineConfig } from "vite";

// 把命令行程序和 @midide/core（TS 源码）、spessasynth_core 打包成一个可直接用 node 运行的文件。
export default defineConfig({
  build: {
    ssr: "src/cli.ts",
    outDir: "dist",
    target: "node22",
    emptyOutDir: true,
    rollupOptions: { output: { entryFileNames: "cli.mjs" } },
  },
  ssr: { noExternal: true },
});
