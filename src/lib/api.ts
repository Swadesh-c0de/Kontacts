import axios, { type AxiosError, type InternalAxiosRequestConfig } from "axios";
import { getSession, isValidToken, setSession, subscribeToSession, type Session } from "./session";

const requestTimeout = 20_000;
const api = axios.create({
  baseURL: process.env.NEXT_PUBLIC_API_URL || "/api/proxy",
  withCredentials: true,
  timeout: requestTimeout,
  headers: {
    "Content-Type": "application/json",
  },
});

type SessionRequest = InternalAxiosRequestConfig & {
  session?: Session;
  skipRefresh?: boolean;
};

const publicRoutes = new Set(["/users/login", "/users/register", "/users/refresh"]);
let localSessionQueue = Promise.resolve();
let pendingRefresh: { session: Session; result: Promise<Session> } | undefined;

async function withSessionLock<T>(run: () => Promise<T>): Promise<T> {
  if (navigator.locks) return await navigator.locks.request("kontacts:session", run);

  const result = localSessionQueue.then(run);
  localSessionQueue = result.then(() => undefined, () => undefined);
  return result;
}

export function getErrorMessage(err: unknown, fallback: string): string {
  if (axios.isAxiosError(err)) {
    const serverMsg = (err.response?.data as { message?: string } | undefined)?.message;
    if (typeof serverMsg === "string" && serverMsg.trim()) return serverMsg;
    if (typeof err.message === "string" && err.message.trim()) return err.message;
  }
  if (err instanceof Error && err.message.trim()) {
    return err.message;
  }
  return fallback;
}

export function signIn(email: string, password: string) {
  return withSessionLock(async () => {
    const { data } = await api.post("/users/login", { email, password });
    if (!isValidToken(data?.accessToken)) throw new Error("Invalid authentication response from server.");
    const id = crypto.getRandomValues(new Uint32Array(4)).join("-");
    setSession({ id, accessToken: data.accessToken });
  });
}

function getCurrentSession(id: string) {
  const current = getSession();
  if (current?.id !== id) throw new axios.CanceledError("Your session has changed.");
  return current;
}

function waitForSessionChange(session: Session) {
  return new Promise<void>((resolve) => {
    // Without Web Locks, a different tab may still be receiving a successful rotation.
    const unsubscribe = subscribeToSession(checkSession);
    const timeout = window.setTimeout(finish, requestTimeout);
    checkSession();

    function checkSession() {
      const current = getSession();
      if (current?.id !== session.id || current.accessToken !== session.accessToken) finish();
    }

    function finish() {
      window.clearTimeout(timeout);
      unsubscribe();
      resolve();
    }
  });
}

function refreshSession(rejected: Session): Promise<Session> {
  if (pendingRefresh?.session.id === rejected.id && pendingRefresh.session.accessToken === rejected.accessToken) {
    return pendingRefresh.result;
  }

  const result = withSessionLock(async () => {
    const current = getCurrentSession(rejected.id);
    if (current.accessToken !== rejected.accessToken) return current;

    try {
      const { data } = await api.post("/users/refresh");
      if (!isValidToken(data?.accessToken)) throw new Error("Invalid authentication response from server.");
      const latest = getCurrentSession(current.id);
      if (latest.accessToken !== current.accessToken) return latest;

      const renewed = { ...current, accessToken: data.accessToken };
      setSession(renewed);
      return renewed;
    } catch (error) {
      if (!axios.isAxiosError(error) || error.response?.status !== 401) throw error;

      let latest = getCurrentSession(current.id);
      if (!navigator.locks && latest.accessToken === current.accessToken) {
        await waitForSessionChange(current);
        latest = getCurrentSession(current.id);
      }
      if (latest.accessToken !== current.accessToken) return latest;

      setSession(null);
      throw error;
    }
  }).finally(() => {
    if (pendingRefresh?.result === result) pendingRefresh = undefined;
  });
  pendingRefresh = { session: rejected, result };
  return result;
}

function needsRefresh(error: unknown): error is AxiosError<{ message?: string }> {
  return axios.isAxiosError(error) &&
    error.response?.status === 401 &&
    error.response.data?.message !== "Current password is incorrect";
}

type SessionEndRequest =
  | { method: "POST"; url: "/users/logout" }
  | { method: "PUT"; url: "/users/change-password"; data: { currentPassword: string; newPassword: string } }
  | { method: "DELETE"; url: "/users/profile" };

export async function endSession(request: SessionEndRequest) {
  const session = getSession();
  if (!session) throw new axios.CanceledError("Your session has ended.");

  const send = () => withSessionLock(async () => {
    const config = { ...request, session, skipRefresh: true };
    await api.request(config);
    getCurrentSession(session.id);
    setSession(null);
  });

  try {
    await send();
  } catch (error) {
    if (!needsRefresh(error)) throw error;
    const rejected = (error.config as SessionRequest | undefined)?.session;
    if (!rejected) throw error;
    await refreshSession(rejected);
    await send();
  }
}

api.interceptors.request.use((config: SessionRequest) => {
  if (typeof window === "undefined" || publicRoutes.has(config.url ?? "")) return config;

  const session = config.session ? getCurrentSession(config.session.id) : getSession();
  if (!session) throw new axios.CanceledError("Your session has ended.");

  config.session = session;
  config.headers.set("Authorization", `Bearer ${session.accessToken}`);
  return config;
});

api.interceptors.response.use(
  (response) => response,
  async (error: unknown) => {
    if (!axios.isAxiosError(error)) throw error;

    const config = error.config as SessionRequest | undefined;
    if (config?.session && !config.skipRefresh && needsRefresh(error)) {
      const session = await refreshSession(config.session);
      return api.request({ ...config, session, skipRefresh: true } as SessionRequest);
    }

    if (error.response?.status === 429) {
      throw new Error("Too many requests. Please try again later.");
    }

    throw error;
  }
);

export default api;
