import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { api } from "../lib/api";
import { EXTENSION_GUIDE_URL, RELEASES_URL, SITE_URL } from "../lib/links";
import { useMe } from "../lib/session";
import { AuthLayout } from "./Auth";

/**
 * What someone sees when they open a ReproDrop server's address: which product this is, and the way
 * in. The marketing site lives elsewhere; a self-hosted instance shouldn't advertise itself.
 */
export function InstanceHomePage() {
  const { data: me, isPending } = useMe();
  const config = useQuery({
    queryKey: ["auth-config"],
    queryFn: () => api<{ allowSignup: boolean }>("/api/auth/config"),
    enabled: !me,
  });

  return (
    <AuthLayout>
      <main id="main" className="auth__form instance-home">
        <h1 className="auth__title">This is a ReproDrop server</h1>
        <p className="instance-home__lede">
          Your team collects bug reports here from the ReproDrop browser extension: steps,
          screenshots, console errors and failed requests, with the environment they happened in.
        </p>

        {isPending ? null : me ? (
          <div className="instance-home__actions">
            <p className="auth__lede">Signed in as {me.user.name}.</p>
            <Link to="/dashboard" className="rd-btn rd-btn--primary">
              Open dashboard
            </Link>
          </div>
        ) : (
          <div className="instance-home__actions">
            <Link to="/login" className="rd-btn rd-btn--primary">
              Sign in
            </Link>
            {config.data?.allowSignup ? (
              <Link to="/signup" className="rd-btn">
                Create account
              </Link>
            ) : null}
          </div>
        )}

        <ul className="instance-home__links">
          <li>
            <a href={RELEASES_URL} rel="noreferrer">
              Get the browser extension
            </a>
            <span>
              {" "}
              then point it at this server (
              <a href={EXTENSION_GUIDE_URL} rel="noreferrer">
                setup guide
              </a>
              )
            </span>
          </li>
          <li>
            <a href={SITE_URL} rel="noreferrer">
              About ReproDrop ↗
            </a>
          </li>
        </ul>
      </main>
    </AuthLayout>
  );
}
