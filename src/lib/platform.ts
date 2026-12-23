// What the app is running on. Layout adapts to the window's width in CSS; these are for
// things a phone can't do at all (folders, the data folder) or does differently (reminders).

const ua = navigator.userAgent;

export const isAndroid = /Android/.test(ua);
/** iPads call themselves Macs, but no Mac has a touch screen. */
export const isIOS = /iPhone|iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
export const isMobile = isAndroid || isIOS;
