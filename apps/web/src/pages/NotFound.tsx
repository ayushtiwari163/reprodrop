import { Link } from "react-router";
import { EmptyState, Wordmark } from "@reprodrop/ui";

export function NotFoundPage() {
  return (
    <div className="public-page">
      <header className="public-bar">
        <Link to="/" className="plain-link">
          <Wordmark />
        </Link>
      </header>
      <main className="page" id="main">
        <EmptyState
          title="Page not found"
          center
          action={
            <Link className="rd-btn" to="/dashboard">
              Go to the dashboard
            </Link>
          }
        >
          The address may be mistyped, or the page has moved.
        </EmptyState>
      </main>
    </div>
  );
}
