export const pct = (n: number | null) =>
  n === null
    ? '-'
    : `${n > 0 ? '+' : ''}${n.toLocaleString('nb-NO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
