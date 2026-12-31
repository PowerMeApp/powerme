/** The bands and the HH:MM form of a price's times, shared by every price form (same as the CSMS). */
export const BANDS = ['off_peak', 'normal', 'peak'] as const;
export const START_RE = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
export const END_RE = /^(([01][0-9]|2[0-3]):[0-5][0-9]|24:00)$/;
export const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));
