const nf = new Intl.NumberFormat(undefined);

export const formatNumber = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? nf.format(n) : String(value ?? '0');
};
