export const cleanPlate = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");

// Usual state plates (KA01AB1234, DL8CAF5030) and BH-series plates (22BH1234AA)
// Only Delhi uses one-digit districts. Anywhere else a single digit usually means the camera missed one.
const STATE = /^([A-Z]{2}\d{2}|DL\d)[A-Z]{1,3}\d{4}$/;
const BH = /^\d{2}BH\d{4}[A-Z]{1,2}$/;
export const looksValid = (p: string) => STATE.test(p) || BH.test(p);

export function showPlate(p: string) {
  const m = p.match(/^(DL)(\d{1,2}[A-Z])([A-Z]{2})(\d{4})$/) ?? p.match(/^([A-Z]{2})(\d{1,2})([A-Z]{1,3})(\d{4})$/) ?? p.match(/^(\d{2})(BH)(\d{4})([A-Z]{1,2})$/);
  return m ? m.slice(1).join(" ") : p;
}
