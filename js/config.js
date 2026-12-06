// The Amos Google Sheet web app. Deploy GoogleAppsScript.gs
// (version 2026-12-06-flight-leads) as a web app, Execute as Me,
// access Anyone, then keep this /exec URL.
// Callbacks are appended to the FlightLeads tab.

export const COMPANY_NAME = "Amos Aerospace";

export const DRONES = {
  fpv: {
    id: "fpv",
    label: "FPV",
    files: ["./fpv_drone.web.glb", "./fpv_drone.glb"],
  },
  whoop: {
    id: "whoop",
    label: "Tiny Whoop",
    files: ["./tiny_whoop.web.glb", "./tiny whoop.glb"],
  },
};

export const LEAD_ENDPOINT = "https://script.google.com/macros/s/AKfycbw9KMB1k9cGg_HiKsghzCriOmaQBS183WJXpnRsmjJ_s37GtlZzeDuHs_bKPb4QSd5yBQ/exec";

export const FLIGHT_SECONDS = 30;

// Extra yaw applied to the loaded model if its nose does not point down -Z.
export const MODEL_YAW = 0;
