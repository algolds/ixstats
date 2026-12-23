"use client";

import React, { createContext, useContext, useEffect, useMemo } from "react";
import {
  useClerk,
  useUser as useClerkUser,
  useAuth as useClerkAuth,
  SignInButton as ClerkSignInButton,
  SignOutButton as ClerkSignOutButton,
  UserButton as ClerkUserButton,
} from "@clerk/nextjs";
import type { GetTokenOptions, SignOutOptions } from "@clerk/nextjs/types";
import { Link as Link2 } from "iconoir-react";
import { IxnayIDCard } from "~/components/settings/IxnayIDCard";
import { initConsoleCapture } from "~/lib/logging";
import { useHydrated } from "~/hooks/useHydrated";

if (typeof window !== "undefined") {
  initConsoleCapture();
}

type ClerkUser = ReturnType<typeof useClerkUser>["user"];

interface AuthContextType {
  user: ClerkUser;
  isLoaded: boolean;
  isSignedIn: boolean;
  signOut: (options?: SignOutOptions) => Promise<void>;
  getToken?: (options?: GetTokenOptions) => Promise<string | null>;
  /** Opens Clerk's sign-in-or-up dialog. */
  openSignIn?: () => void;
}

// Clerk is the default auth provider - always use it when available
const isClerkConfigured = Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY?.startsWith("pk_"));

const isDevEnvironment = process.env.NODE_ENV === "development";
const isProductionEnvironment = process.env.NODE_ENV === "production";
const isUsingTestKeys = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY?.startsWith("pk_test_");
const isUsingLiveKeys = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY?.startsWith("pk_live_");

// Production environment validation
// Note: Clerk's built-in "development keys" warning is expected in development
// and does not indicate an error - it's just Clerk reminding developers
// not to use development keys in production environments.
if (typeof window === "undefined") {
  // Server-side only
  if (isProductionEnvironment && !isUsingLiveKeys && isClerkConfigured) {
    console.warn("⚠️  PRODUCTION WARNING: Not using live Clerk keys in production environment");
  }
  if (isDevEnvironment && isUsingLiveKeys) {
    console.warn("⚠️  DEVELOPMENT WARNING: Using live Clerk keys in development environment");
  }
}

const AuthContext = createContext<AuthContextType | null>(null);

function assertClerkConfigured(component: string) {
  if (!isClerkConfigured) {
    throw new Error(
      `[${component}] Clerk is not configured. Set NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY (pk_*) and CLERK_SECRET_KEY (sk_*) before rendering authentication components.`
    );
  }
}

// Conditional AuthProvider that only uses Clerk hooks when Clerk is configured
export function ClerkAuthProvider({ children }: { children: React.ReactNode }) {
  const clerkUser = useClerkUser();
  const clerkAuth = useClerkAuth();
  const clerk = useClerk();
  // The server never knows the user (the root layout passes Clerk no auth state), so the hydrating
  // pass must not either: a hydration that runs after Clerk loaded (late or retried) would otherwise
  // render signed-in over signed-out server HTML. The live state applies right after hydration.
  const hydrated = useHydrated();

  // Memoize auth value to prevent unnecessary re-renders
  const authValue: AuthContextType = useMemo(() => {
    const live = hydrated && clerkUser.isLoaded;
    return {
      user: live ? (clerkUser.user ?? null) : null,
      isLoaded: live,
      isSignedIn: live && Boolean(clerkUser.isSignedIn),
      signOut: clerkAuth.signOut,
      getToken: clerkAuth.getToken,
      openSignIn: () => clerk.openSignIn({ withSignUp: true }),
    };
  }, [hydrated, clerkUser, clerkAuth, clerk]);

  return <AuthContext.Provider value={authValue}>{children}</AuthContext.Provider>;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  if (process.env.NODE_ENV === "test") {
    const testAuthValue: AuthContextType = {
      user: { id: "admin_1", username: "admin", publicMetadata: { role: "admin" } } as any,
      isLoaded: true,
      isSignedIn: true,
      signOut: async () => {},
      getToken: async () => "mock-token",
    };
    return <AuthContext.Provider value={testAuthValue}>{children}</AuthContext.Provider>;
  }

  assertClerkConfigured("AuthProvider");
  return <ClerkAuthProvider>{children}</ClerkAuthProvider>;
}

// Custom hooks that work with or without Clerk
export function useUser() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("[useUser] must be used within <AuthProvider>.");
  }
  return {
    user: context.user,
    isLoaded: context.isLoaded,
    isSignedIn: context.isSignedIn,
  };
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("[useAuth] must be used within <AuthProvider>.");
  }
  return {
    isLoaded: context.isLoaded,
    isSignedIn: context.isSignedIn,
    signOut: context.signOut,
    getToken: context.getToken,
  };
}

/**
 * For a member-only action shown to everyone: the function that opens sign-in while the visitor is
 * signed out, else null (signed in, or not known yet).
 */
export function useSignInPrompt(): (() => void) | null {
  const context = useContext(AuthContext);
  return context?.isLoaded && !context.isSignedIn ? (context.openSignIn ?? null) : null;
}

// Fallback components for when Clerk is not configured
export function SignedIn({ children }: { children: React.ReactNode }) {
  const { isSignedIn } = useAuth();
  return isSignedIn ? <>{children}</> : null;
}

export function SignedOut({ children }: { children: React.ReactNode }) {
  const { isSignedIn } = useAuth();
  return !isSignedIn ? <>{children}</> : null;
}

export function SignOutButton(props: React.ComponentProps<typeof ClerkSignOutButton>) {
  assertClerkConfigured("SignOutButton");
  return <ClerkSignOutButton {...props} />;
}

export function SignInButton(props: React.ComponentProps<typeof ClerkSignInButton>) {
  assertClerkConfigured("SignInButton");

  useEffect(() => {
    if (isDevEnvironment && isUsingLiveKeys) {
      console.warn(
        "⚠️ DEVELOPMENT WARNING: Using live Clerk keys in development. Switch to test keys (pk_test_*, sk_test_*) for development."
      );
    } else if (isProductionEnvironment && isUsingTestKeys) {
      console.error(
        "🚨 PRODUCTION ERROR: Using test Clerk keys in production! Switch to live keys (pk_live_*, sk_live_*) for production."
      );
    }
  }, []);

  return <ClerkSignInButton {...props} />;
}

export function UserButton(props: React.ComponentProps<typeof ClerkUserButton>) {
  assertClerkConfigured("UserButton");
  return (
    <ClerkUserButton {...props}>
      <ClerkUserButton.UserProfilePage
        label="IxnayID"
        url="ixnayid"
        labelIcon={<Link2 className="h-4 w-4" />}
      >
        <IxnayIDCard />
      </ClerkUserButton.UserProfilePage>
    </ClerkUserButton>
  );
}
