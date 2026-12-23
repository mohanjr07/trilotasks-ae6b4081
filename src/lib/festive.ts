// ─────────────────────────────────────────────────────────────────────────────
//  Christmas season (1 Dec – 6 Jan): Santa cap on the Trilo logos + falling snow.
//  Turns itself on and off by date; the snow can be switched off per device.
// ─────────────────────────────────────────────────────────────────────────────
export const isFestive = (d = new Date()) => d.getMonth() === 11 || (d.getMonth() === 0 && d.getDate() <= 6);

/** Santa cap on the logos: ON ALL THE TIME (not only in the season). Set to false to go back to the normal logos. */
export const SANTA_CAP_ALWAYS = true;
/** "logo-light-ui.png" → "logo-light-ui-xmas.png" (the logo with the Santa cap) */
export const festiveLogo = (file: string) => (SANTA_CAP_ALWAYS || isFestive() ? file.replace(/\.png$/, "-xmas.png") : file);

const KEY = "taskflow-snow-off";
export const snowOff = () => { try { return localStorage.getItem(KEY) === "1"; } catch { return false; } };
export const setSnowOff = (off: boolean) => { try { off ? localStorage.setItem(KEY, "1") : localStorage.removeItem(KEY); } catch { /* ignore */ } };
