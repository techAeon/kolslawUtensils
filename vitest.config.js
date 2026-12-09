import {defineConfig} from "vitest/config";
// Vitest runs the older describe/expect parser suite; node --test runs everything else.
export default defineConfig({test: {include: ["tests/**/*.test.js"]}});
