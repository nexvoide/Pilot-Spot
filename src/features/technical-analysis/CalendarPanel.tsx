import { Link } from "react-router-dom";
import type { CalendarResult } from "../../../shared/market-calendar";
import { TerminalIcon as Icon } from "./icons";
const dateText = (time: number) =>
  new Intl.DateTimeFormat("en-PK", {
    timeZone: "Asia/Karachi",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(time);
const dayText = (time: number) =>
  new Intl.DateTimeFormat("en-PK", {
    timeZone: "Asia/Karachi",
    dateStyle: "medium",
  }).format(time);
export function CalendarPanel({
  data,
  pending,
  error,
  fetching,
  now,
  onRefresh,
}: {
  data?: CalendarResult;
  pending: boolean;
  error: boolean;
  fetching: boolean;
  now: number;
  onRefresh: () => void;
}) {
  const events = data?.events.filter((e) => e.time > now) ?? [];
  const next = events[0];
  const soon = !!next && next.time - now < 90 * 60000;
  const healthy = !!data && data.status === "live" && !error;
  const status =
    pending && !data
      ? "Checking sources"
      : healthy
        ? "Official feeds checked"
        : data?.status === "partial" && !error
          ? "Partial coverage"
          : events.length
            ? "Saved dates available"
            : "Refresh unavailable";
  return (
    <section
      className="ta-panel ta-event-panel"
      aria-label="Upcoming market events"
    >
      <div className="ta-panel-topline">
        <span>BEFORE YOU ENTER</span>
        <button
          type="button"
          className="ta-icon-button"
          aria-label="Refresh event calendar"
          onClick={onRefresh}
          disabled={fetching}
        >
          <Icon name="refresh" size={16} />
        </button>
      </div>
      <div
        className={`ta-calendar-status ${healthy ? "is-current" : "is-backup"}`}
      >
        {status}
      </div>
      <h3>
        {soon
          ? "An important release is approaching"
          : "Upcoming market events"}
      </h3>
      {!healthy && events.length > 0 && (
        <p className="ta-calendar-notice">
          Some official feeds could not be refreshed. Each date shows whether it
          comes from a checked feed or a saved schedule. Confirm the schedule
          before trading.
        </p>
      )}
      {events.length > 0 ? (
        <ol className="ta-calendar-list">
          {events.slice(0, 3).map((e) => (
            <li key={e.id}>
              <div>
                <strong>{e.name.replace(/ for .*/, "")}</strong>
                <span>
                  {dateText(e.time)} <b>PKT</b>
                </span>
                <small>
                  {e.provenance === "verified"
                    ? `Saved schedule · verified ${dayText(e.verifiedAt)}`
                    : e.provenance === "cached" || error
                      ? `Last fetched ${dateText(e.verifiedAt)}`
                      : "From the official release calendar"}
                </small>
              </div>
              <a
                href={e.source}
                target="_blank"
                rel="noreferrer"
                aria-label={`Official source for ${e.name}`}
              >
                {e.provider ?? "Source"} <Icon name="external" size={12} />
              </a>
            </li>
          ))}
        </ol>
      ) : (
        <p>
          {pending
            ? "Checking the free official release calendars…"
            : healthy
              ? "No covered release was found in the next 45 days. This is a limited calendar, so review other event risks."
              : "The official calendars could not be refreshed and no current backup is available. This does not mean there is no upcoming event risk."}
        </p>
      )}
      <p className="ta-small-note">
        Selected US jobs, CPI, PPI and Fed decisions. Times are in Pakistan time
        (PKT). Other news and releases can also move prices.
      </p>
      {data && (
        <details className="ta-calendar-sources">
          <summary>Feed status &amp; verification</summary>
          <ul>
            {data.sources.map((source) => (
              <li key={source.id}>
                <span>{source.name}</span>
                <b>
                  {source.state === "live"
                    ? "Official feed"
                    : source.state === "verified"
                      ? "Verified backup"
                      : source.state === "cached"
                        ? "Cached schedule"
                        : "Unavailable"}
                </b>
                <small>
                  {source.verifiedAt
                    ? `Verified ${dateText(source.verifiedAt)}`
                    : "No current verified dates from this source"}
                </small>
              </li>
            ))}
          </ul>
          <p>Last refresh attempt: {dateText(data.asOf)} PKT</p>
        </details>
      )}
      <div className="ta-calendar-links">
        <a
          href="https://www.bls.gov/schedule/"
          target="_blank"
          rel="noreferrer"
        >
          BLS calendar <Icon name="external" size={12} />
        </a>
        <a
          href="https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm"
          target="_blank"
          rel="noreferrer"
        >
          Fed calendar <Icon name="external" size={12} />
        </a>
      </div>
      <Link className="ta-economy-link" to="/world-economy">
        Open world economy <Icon name="external" size={13} />
      </Link>
    </section>
  );
}
