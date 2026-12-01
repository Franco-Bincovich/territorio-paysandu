export const digitsOnly = (value: string) => value.replace(/[^0-9]/g, "");

export const nameSearchInput = (value: string) => value.replace(/[\p{P}\s]/gu, " ").replace(/[^\p{L}\p{M} ]/gu, "");

export function municipalCode(value: string) {
  const normalized = value.replace(/^0+/, "");
  if (!/^[1-9][0-9]{0,9}$/.test(normalized)) return null;
  const code = Number(normalized);
  return code <= 2147483647 ? code : null;
}
