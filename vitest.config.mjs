import {defineConfig} from "vitest/config";

const SPEC = "*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}";

export default defineConfig({
    test: {
        globals: true,           // describe/it/expect sans import
        environment: "jsdom",    // simule le DOM pour les futures fenêtres/sheets
        include: [`tests/**/${SPEC}`],
        exclude: ["**/node_modules/**", "**/.claude/**"],
        setupFiles: ["./tests/setup.js"],
        testTimeout: 20000,
        coverage: {
            provider: "v8", reporter: ["text", "html"], include: ["src/**/*.js"],
            // Plancher de couverture, en pourcentage : une mesure (`--coverage`) qui
            // passe dessous échoue, en CI comme en local. Posé un point sous la
            // couverture du jour où il a été fixé (88 % des instructions et des
            // lignes, 81 % des branches, 82 % des fonctions) : il n'exige rien de
            // plus, il empêche de reculer sans le voir. À relever quand la
            // couverture monte.
            thresholds: {statements: 87, branches: 80, functions: 81, lines: 87},
        }
    }
});
