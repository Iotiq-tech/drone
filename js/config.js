// Formspree:   LEAD_ENDPOINT = "https://formspree.io/f/xxxxxxxx"
// Web3Forms:   LEAD_ENDPOINT = "https://api.web3forms.com/submit"
//              LEAD_ACCESS_KEY = "your-access-key"
// Google Sheet (Apps Script web app URL ending in /exec):
//   function doPost(e) {
//     const p = e.parameter;
//     SpreadsheetApp.getActive().getSheets()[0].appendRow([
//       new Date(), p.name || "", p.contact || "", p.company || ""
//     ]);
//     return ContentService
//       .createTextOutput(JSON.stringify({ ok: true }))
//       .setMimeType(ContentService.MimeType.JSON);
//   }
// Deploy that script as a web app, access "Anyone", and paste the URL below.

export const COMPANY_NAME = "Amos Aerospace";

export const MODEL_CANDIDATES = ["./fpv_drone.web.glb", "./fpv_drone.glb"];

export const LEAD_ENDPOINT = "";
export const LEAD_ACCESS_KEY = "";

export const FLIGHT_SECONDS = 30;

// Extra yaw applied to the loaded model if its nose does not point down -Z.
export const MODEL_YAW = 0;
