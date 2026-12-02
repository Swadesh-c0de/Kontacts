const storageKey = "token";
const sessionEvent = "kontacts:session";

export type Session = { id: string; accessToken: string };

export function isValidToken(token: unknown): token is string {
  return typeof token === "string" && Boolean(token.trim()) && token !== "undefined" && token !== "null";
}

export function getSession(): Session | null {
  const stored = window.localStorage.getItem(storageKey);
  if (!isValidToken(stored)) return null;
  if (!stored.startsWith("{")) return { id: "legacy", accessToken: stored };

  try {
    const session = JSON.parse(stored);
    if (typeof session?.id === "string" && isValidToken(session.accessToken)) return session;
  } catch {
    return null;
  }

  return null;
}

export function getSessionId() {
  return getSession()?.id ?? null;
}

export function getServerSessionId() {
  return undefined;
}

export function setSession(session: Session | null) {
  if (session) {
    window.localStorage.setItem(storageKey, JSON.stringify(session));
  } else {
    window.localStorage.removeItem(storageKey);
  }
  window.dispatchEvent(new Event(sessionEvent));
}

export function subscribeToSession(onChange: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === storageKey || event.key === null) onChange();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(sessionEvent, onChange);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(sessionEvent, onChange);
  };
}
