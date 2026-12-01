import { CircleX, MessageSquare, Unplug, X } from "lucide-react";
import { Link } from "react-router";
import { SpecimenLabel, Wordmark, specimenDate } from "@reprodrop/ui";
import { useMe } from "../lib/session";

const FLOW = [
  {
    title: "Start recording",
    body: "Click the extension on the page that's misbehaving. Nothing is captured before you agree.",
  },
  {
    title: "Reproduce the bug",
    body: "Clicks, navigations, console errors and failed requests are noted as you go. Pause any time.",
  },
  {
    title: "Review",
    body: "Edit the generated steps, delete screenshots you don't want to share, add what you expected.",
  },
  {
    title: "Submit",
    body: "The report lands in your dashboard with a timeline, and, if you use Jira, as an issue.",
  },
];

const NEVER = [
  "Passwords, card numbers and one-time codes",
  "What anyone types into a form",
  "Cookies, auth headers, request bodies",
  "Tokens in URLs and stack traces",
  "Anything before you press Start",
];

export function LandingPage() {
  const { data: me } = useMe();
  const today = specimenDate(new Date());

  return (
    <div className="landing">
      <header className="landing__bar">
        <Wordmark />
        <nav aria-label="Account" className="landing__nav">
          {me ? (
            <Link to="/dashboard" className="rd-btn rd-btn--primary">
              Open dashboard
            </Link>
          ) : (
            <>
              <Link to="/login" className="rd-btn rd-btn--ghost">
                Sign in
              </Link>
              <Link to="/signup" className="rd-btn rd-btn--primary">
                Create account
              </Link>
            </>
          )}
        </nav>
      </header>

      <main id="main">
        <section className="hero">
          <div className="hero__text">
            <h1 className="hero__title">
              Catch bugs.
              <br />
              Capture context.
              <br />
              Ship fixes.
            </h1>
            <p className="hero__lede">
              ReproDrop is an open-source browser extension and dashboard that turns “the button
              doesn't work” into a report a developer can act on: steps, screenshots, console
              errors, failed requests and the exact environment.
            </p>
            <div className="hero__cta">
              <Link to={me ? "/dashboard" : "/signup"} className="rd-btn rd-btn--primary">
                {me ? "Open dashboard" : "Get started"}
              </Link>
              <a href="#self-host" className="rd-btn">
                Self-host it
              </a>
            </div>
          </div>

          <figure
            className="hero__specimen"
            aria-label="Example: a vague message becomes a complete report"
          >
            <div className="hero__before">
              <MessageSquare aria-hidden="true" />
              <div>
                <p className="hero__quote">“pay button doesnt work??”</p>
                <p className="hero__source">Slack, 4:52 pm</p>
              </div>
            </div>
            <div className="hero__after">
              <SpecimenLabel
                refLabel="RD-214"
                rows={[
                  { key: "Loc.", value: "shop.acme.test/checkout" },
                  { key: "Date", value: `${today} 16:51` },
                  { key: "Coll.", value: "Priya, support" },
                  { key: "Det.", value: "Chrome 142 · macOS 15.1 · 1440×900" },
                ]}
              />
              <ol className="hero__steps">
                <li>Open shop.acme.test/cart</li>
                <li>Click “Proceed to checkout”</li>
                <li>Fill in the “Email” field</li>
                <li>Click “Pay now”</li>
              </ol>
              <ul className="hero__evidence">
                <li>
                  <Unplug aria-hidden="true" />
                  <code>POST /v2/payments/intent → 500</code>
                </li>
                <li>
                  <CircleX aria-hidden="true" />
                  <code>
                    TypeError: Cannot read properties of undefined (reading 'clientSecret')
                  </code>
                </li>
              </ul>
            </div>
          </figure>
        </section>

        <section className="landing__section" aria-labelledby="flow-title">
          <h2 id="flow-title" className="landing__h2">
            How a report is made
          </h2>
          <ol className="flow">
            {FLOW.map((step) => (
              <li key={step.title}>
                <h3>{step.title}</h3>
                <p>{step.body}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className="landing__section landing__split" aria-labelledby="privacy-title">
          <div>
            <h2 id="privacy-title" className="landing__h2">
              Private by default
            </h2>
            <p className="landing__p">
              Recording only starts when someone presses Start and agrees to a plain-language
              notice. A visible badge and an on-page indicator show while it runs. Reports are
              private to your organization, share links expire, and data is deleted on a schedule
              you choose. Nothing is sent to AI or analytics services.
            </p>
          </div>
          <ul className="never-list" aria-label="Never captured">
            {NEVER.map((item) => (
              <li key={item}>
                <X aria-hidden="true" /> {item}
              </li>
            ))}
          </ul>
        </section>

        <section
          className="landing__section landing__split"
          id="self-host"
          aria-labelledby="selfhost-title"
        >
          <div>
            <h2 id="selfhost-title" className="landing__h2">
              Runs on your own server
            </h2>
            <p className="landing__p">
              One container plus Postgres. No paid services required. Jira Cloud is optional and
              uses your own Atlassian app; a built-in mock lets you try the whole flow without one.
              Apache-2.0 licensed.
            </p>
          </div>
          <pre className="rd-code landing__code">
            <code>{`git clone https://github.com/ayushtiwari163/reprodrop.git
cd reprodrop
cp .env.example .env
docker compose up --build
# open http://localhost:3000`}</code>
          </pre>
        </section>
      </main>

      <footer className="landing__footer">
        <span>ReproDrop · Apache-2.0</span>
        <span>Self-hosted. Your bugs, your server.</span>
      </footer>
    </div>
  );
}
