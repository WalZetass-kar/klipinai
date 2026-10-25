const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;

export function toWibInput(iso: string): string {
  const time = Date.parse(iso);
  return Number.isFinite(time) ? new Date(time + WIB_OFFSET_MS).toISOString().slice(0, 16) : '';
}

export function fromWibInput(value: string): string | undefined {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return undefined;
  const time = Date.parse(`${value}:00+07:00`);
  if (!Number.isFinite(time)) return undefined;
  const iso = new Date(time).toISOString();
  return toWibInput(iso) === value ? iso : undefined;
}

export function tomorrowEveningWib(): string {
  const tomorrow = new Date(Date.now() + WIB_OFFSET_MS + 24 * 60 * 60 * 1000);
  return `${tomorrow.toISOString().slice(0, 10)}T19:00`;
}
