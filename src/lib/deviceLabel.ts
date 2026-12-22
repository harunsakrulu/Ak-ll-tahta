/** Name shown on the board when this device asks to join, so two tablets can be told apart. */
export function tabletLabel(
  userAgent = navigator.userAgent,
  touchPoints = navigator.maxTouchPoints ?? 0
): string {
  if (/iPad/.test(userAgent)) return 'iPad';
  if (/iPhone|iPod/.test(userAgent)) return 'iPhone';
  // iPadOS Safari calls itself a Mac; a real Mac has no touch screen.
  if (/Macintosh/.test(userAgent)) return touchPoints > 1 ? 'iPad' : 'Mac bilgisayar';
  if (/Android/.test(userAgent)) return /Mobile/.test(userAgent) ? 'Android telefon' : 'Android tablet';
  if (/Windows/.test(userAgent)) return 'Windows bilgisayar';
  if (/CrOS/.test(userAgent)) return 'Chromebook';
  if (/Linux/.test(userAgent)) return 'Linux bilgisayar';
  return 'Tablet';
}
