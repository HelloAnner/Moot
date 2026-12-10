'use client';

import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { redirectToLogin } from './auth-redirects';
import { workspaceApi } from './api';
import {
  clearWorkspaceSession, loadWorkspaceSession, renewWorkspaceSession, sessionNeedsRenewal, type WorkspaceSession,
} from './workspace-session';

/** How often a page on a workspace session checks whether to renew it. */
const SESSION_CHECK_MS = 60 * 60 * 1000;

interface WorkspaceUser {
  email: string;
  displayName: string;
  photoURL: string | null;
}

interface WorkspaceAuthContextValue {
  user: WorkspaceUser | null;
  idToken: string | null;
  loading: boolean;
  signIn: () => Promise<void>;
  signOut: () => Promise<void>;
  /** Sign in on a workspace session just issued by the sign-in callback. */
  adoptWorkspaceSession: (session: WorkspaceSession) => void;
}

const WorkspaceAuthContext = createContext<WorkspaceAuthContextValue | null>(null);

export function useWorkspaceAuth() {
  const ctx = useContext(WorkspaceAuthContext);
  if (!ctx) throw new Error('useWorkspaceAuth must be used within WorkspaceAuthProvider');
  return ctx;
}

export function WorkspaceAuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<WorkspaceUser | null>(null);
  const [idToken, setIdToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [session, setSession] = useState<WorkspaceSession | null>(null);
  const sessionRef = useRef<WorkspaceSession | null>(null);
  sessionRef.current = session;

  useEffect(() => {
    const stored = loadWorkspaceSession();
    if (stored) {
      setUser({
        email: stored.email,
        displayName: stored.displayName || stored.email,
        photoURL: null,
      });
      setIdToken(stored.token);
      setSession(stored);
      setLoading(false);
      return;
    }

    setLoading(false);
  }, []);

  const hasSession = session !== null;
  useEffect(() => {
    if (!hasSession) return;
    let stopped = false;
    let inFlight: Promise<string | null> | null = null;
    const renew = (): Promise<string | null> => {
      const current = sessionRef.current;
      if (!current) return Promise.resolve(null);
      inFlight ??= renewWorkspaceSession(current)
        .then((next) => {
          if (stopped || sessionRef.current?.token !== current.token) return null;
          sessionRef.current = next;
          if (!next) {
            setSession(null);
            setUser(null);
            setIdToken(null);
            return null;
          }
          setSession(next);
          setIdToken(next.token);
          return next.token;
        })
        // Offline or the server is down: keep the session and try again later.
        .catch(() => null)
        .finally(() => { inFlight = null; });
      return inFlight;
    };
    const renewIfDue = () => {
      const current = sessionRef.current;
      if (current && sessionNeedsRenewal(current)) void renew();
    };
    workspaceApi.setBearerRefresher(renew);
    renewIfDue();
    const timer = setInterval(renewIfDue, SESSION_CHECK_MS);
    const onVisible = () => { if (document.visibilityState === 'visible') renewIfDue(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      workspaceApi.clearBearerRefresher(renew);
    };
  }, [hasSession]);

  const signIn = useCallback(async () => redirectToLogin(), []);

  const adoptWorkspaceSession = useCallback((session: WorkspaceSession) => {
    sessionRef.current = session;
    setUser({
      email: session.email,
      displayName: session.displayName || session.email,
      photoURL: null,
    });
    setIdToken(session.token);
    setSession(session);
    setLoading(false);
  }, []);

  const signOut = useCallback(async () => {
    clearWorkspaceSession();
    sessionRef.current = null;
    setSession(null);
    setUser(null);
    setIdToken(null);
  }, []);

  return (
    <WorkspaceAuthContext.Provider value={{ user, idToken, loading, signIn, signOut, adoptWorkspaceSession }}>
      {children}
    </WorkspaceAuthContext.Provider>
  );
}
