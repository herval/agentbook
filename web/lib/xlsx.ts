// The reader of Excel files and CSVs, built on its own beside the page's code (server/web-assets.ts: xlsx/xlsx.js): the
// page loads it once someone picks one (components/pages/artifact.tsx).
export { sheetFromFile } from "../../plugin/shared/sheet-import.ts";
