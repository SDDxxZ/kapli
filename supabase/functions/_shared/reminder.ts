export function buildReminderPayload(
  hideName: boolean,
  kind: string | undefined,
  name: string,
  time: string,
  note?: string,
): { title: string; body: string } {
  if (hideName) return { title: 'Пора по расписанию', body: '' };

  return {
    title: kind === 'pill' ? `Пора принять: ${name}` : `Пора закапать: ${name}`,
    body: [time, note].filter((part): part is string => Boolean(part)).join(' · '),
  };
}
