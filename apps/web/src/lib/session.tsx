import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { Navigate, useLocation } from "react-router";
import { Skeleton } from "@reprodrop/ui";
import { ApiError, api, setCsrfToken } from "./api";
import type { Me } from "./types";

export const meQueryKey = ["me"] as const;

async function fetchMe(): Promise<Me | null> {
  try {
    const me = await api<Me>("/api/auth/me");
    setCsrfToken(me.csrfToken);
    return me;
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return null;
    throw error;
  }
}

export function useMe() {
  return useQuery({ queryKey: meQueryKey, queryFn: fetchMe, staleTime: 60_000, retry: false });
}

/** The signed-in user. Only call inside <RequireAuth>. */
export function useSession(): Me {
  const { data } = useMe();
  if (!data) throw new Error("useSession used outside RequireAuth");
  return data;
}

export function useIsAdmin(): boolean {
  const me = useSession();
  return me.role === "owner" || me.role === "admin";
}

export function RequireAuth({ children }: { children: ReactNode }) {
  const { data, isPending, error } = useMe();
  const location = useLocation();
  if (isPending) {
    return (
      <div className="boot" aria-busy="true">
        <Skeleton width={160} height={14} />
        <Skeleton width={260} height={10} />
      </div>
    );
  }
  if (error) {
    return (
      <div className="boot">
        <p className="boot__error">
          {error instanceof Error ? error.message : "Couldn't load your session."}
        </p>
      </div>
    );
  }
  if (!data) {
    const next = `${location.pathname}${location.search}`;
    return <Navigate to={`/login?next=${encodeURIComponent(next)}`} replace />;
  }
  return <>{children}</>;
}

export function useSignOut() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api<void>("/api/auth/logout", { method: "POST" }),
    onSettled: () => {
      setCsrfToken("");
      queryClient.clear();
      window.location.assign("/login");
    },
  });
}

export function useSwitchOrganization() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (organizationId: string) =>
      api<{ organizationId: string }>("/api/auth/active-organization", {
        method: "POST",
        body: { organizationId },
      }),
    onSuccess: async () => {
      // Everything cached belongs to the previous organization.
      queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== "me" });
      await queryClient.invalidateQueries({ queryKey: meQueryKey });
    },
  });
}
