"use client";

import { Fragment, useEffect, useSyncExternalStore, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { getServerSessionId, getSessionId, subscribeToSession } from "@/lib/session";

export function useSessionId() {
  return useSyncExternalStore(subscribeToSession, getSessionId, getServerSessionId);
}

function CheckingSession() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-background">
      <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
    </div>
  );
}

export function AuthGuard({ children }: { children: ReactNode }) {
  const sessionId = useSessionId();
  const router = useRouter();

  useEffect(() => {
    if (sessionId === null) router.replace("/login");
  }, [router, sessionId]);

  if (!sessionId) return <CheckingSession />;
  return <Fragment key={sessionId}>{children}</Fragment>;
}

export function GuestGuard({ children }: { children: ReactNode }) {
  const sessionId = useSessionId();
  const router = useRouter();

  useEffect(() => {
    if (sessionId) router.replace("/");
  }, [router, sessionId]);

  return sessionId === null ? <>{children}</> : <CheckingSession />;
}
