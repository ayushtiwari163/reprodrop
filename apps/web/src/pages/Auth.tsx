import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router";
import { Alert, Button, Field, Input, SpecimenLabel, Wordmark, specimenDate } from "@reprodrop/ui";
import { ApiError, api, setCsrfToken } from "../lib/api";
import { meQueryKey, useMe } from "../lib/session";
import type { Me } from "../lib/types";

function safeNext(next: string | null): string {
  // Only allow same-site relative paths, so ?next= can't redirect off-site.
  if (next && next.startsWith("/") && !next.startsWith("//")) return next;
  return "/dashboard";
}

export function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="auth">
      <div className="auth__aside" aria-hidden="true">
        <Wordmark />
        <div className="auth__specimen">
          <SpecimenLabel
            refLabel="RD-1042"
            rows={[
              { key: "Loc.", value: "shop.example/checkout" },
              { key: "Date", value: specimenDate(new Date()) },
              { key: "Coll.", value: "QA · Chrome 142" },
              { key: "Obs.", value: "POST /payments → 500" },
            ]}
          />
          <p className="auth__caption">Every bug, pinned with the context to fix it.</p>
        </div>
      </div>
      <div className="auth__main">
        <div className="auth__mobile-brand">
          <Wordmark />
        </div>
        {children}
      </div>
    </div>
  );
}

function useAuthSubmit(path: "/api/auth/login" | "/api/auth/signup") {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: Record<string, string>) =>
      api<Me & { csrfToken: string }>(path, { method: "POST", body }),
    onSuccess: async (data) => {
      setCsrfToken(data.csrfToken);
      await queryClient.invalidateQueries({ queryKey: meQueryKey });
    },
  });
}

export function LoginPage() {
  const [params] = useSearchParams();
  const next = safeNext(params.get("next"));
  const { data: me } = useMe();
  const navigate = useNavigate();
  const login = useAuthSubmit("/api/auth/login");
  const config = useQuery({
    queryKey: ["auth-config"],
    queryFn: () => api<{ allowSignup: boolean }>("/api/auth/config"),
  });
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  if (me) return <Navigate to={next} replace />;

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    login.mutate({ email, password }, { onSuccess: () => navigate(next, { replace: true }) });
  };
  const fields = login.error instanceof ApiError ? login.error.fields : undefined;

  return (
    <AuthLayout>
      <form className="auth__form" onSubmit={onSubmit} noValidate>
        <h1 className="auth__title">Sign in</h1>
        {login.error && !fields ? <Alert tone="error">{login.error.message}</Alert> : null}
        <Field label="Email" error={fields?.email}>
          {(p) => (
            <Input
              {...p}
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoFocus
            />
          )}
        </Field>
        <Field label="Password" error={fields?.password}>
          {(p) => (
            <Input
              {...p}
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          )}
        </Field>
        <Button type="submit" variant="primary" loading={login.isPending}>
          Sign in
        </Button>
        {config.data?.allowSignup ? (
          <p className="auth__switch">
            New to ReproDrop?{" "}
            <Link to={`/signup${next !== "/dashboard" ? `?next=${encodeURIComponent(next)}` : ""}`}>
              Create an account
            </Link>
          </p>
        ) : null}
      </form>
    </AuthLayout>
  );
}

export function SignupPage() {
  const [params] = useSearchParams();
  const next = safeNext(params.get("next"));
  const { data: me } = useMe();
  const navigate = useNavigate();
  const signup = useAuthSubmit("/api/auth/signup");
  const [form, setForm] = useState({ name: "", email: "", password: "" });

  if (me) return <Navigate to={next} replace />;

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    signup.mutate(form, { onSuccess: () => navigate(next, { replace: true }) });
  };
  const fields = signup.error instanceof ApiError ? signup.error.fields : undefined;
  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [key]: e.target.value }));

  return (
    <AuthLayout>
      <form className="auth__form" onSubmit={onSubmit} noValidate>
        <h1 className="auth__title">Create your account</h1>
        <p className="auth__lede">
          You'll get a private workspace. Invite your team once you're set up.
        </p>
        {signup.error && !fields ? <Alert tone="error">{signup.error.message}</Alert> : null}
        <Field label="Name" error={fields?.name}>
          {(p) => (
            <Input
              {...p}
              autoComplete="name"
              required
              value={form.name}
              onChange={set("name")}
              autoFocus
            />
          )}
        </Field>
        <Field label="Email" error={fields?.email}>
          {(p) => (
            <Input
              {...p}
              type="email"
              autoComplete="email"
              required
              value={form.email}
              onChange={set("email")}
            />
          )}
        </Field>
        <Field label="Password" hint="At least 10 characters." error={fields?.password}>
          {(p) => (
            <Input
              {...p}
              type="password"
              autoComplete="new-password"
              required
              value={form.password}
              onChange={set("password")}
            />
          )}
        </Field>
        <Button type="submit" variant="primary" loading={signup.isPending}>
          Create account
        </Button>
        <p className="auth__switch">
          Already have an account? <Link to="/login">Sign in</Link>
        </p>
      </form>
    </AuthLayout>
  );
}
