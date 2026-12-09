export function getInviteUrl(code: string): string {
  return `${window.location.origin}/?room=${code.toUpperCase()}`;
}

export function getRoomCodeFromUrl(): string {
  const params = new URLSearchParams(window.location.search);
  const queryCode = params.get('room');
  if (queryCode) {
    return queryCode.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
  }
  const match = window.location.pathname.match(/^\/room\/([A-Za-z0-9]{5})\/?$/);
  if (match) {
    return match[1].toUpperCase();
  }
  return '';
}
