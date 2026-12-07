import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import {
  FLOW_GROUPS,
  FLOW_MARKETS,
  type FlowGroup,
  type MarketActivity,
} from "../../../shared/capital-flow";
import { age, compact, marketPrice, signed, time } from "./EvidencePanels";
import { FlowBeams } from "./FlowBeams";
import { useStableFlowRoutes } from "./use-flow-routes";
import {
  assetPosition,
  assetPressure,
  assetRouteKey,
  intraMarketRoutes,
} from "./asset-flow";

const nameOf = (group: FlowGroup) =>
  group === "crypto"
    ? "Crypto"
    : group === "bonds"
      ? "US bonds"
      : FLOW_GROUPS.find((g) => g.id === group)!.name;
const pressureLabel = {
  buy: "Buy-led",
  sell: "Sell-led",
  balanced: "Balanced",
  building: "Building sample",
  old: "Earlier sample",
  empty: "Waiting for trades",
};
interface Props {
  group: FlowGroup;
  activity: MarketActivity[];
  shown: MarketActivity[];
  now: number;
  paused: boolean;
  contextActivity: MarketActivity[];
  limitedMarkets: string[];
  connected: boolean;
  onMarketChange: (group: FlowGroup) => void;
}
export function AssetFlowMap({
  group,
  activity,
  shown,
  now,
  paused,
  contextActivity,
  limitedMarkets,
  connected,
  onMarketChange,
}: Props) {
  const [focused, setFocused] = useState<string | null>(null);
  const [picked, setPicked] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const candidates = useMemo(
    () =>
      intraMarketRoutes(
        activity.filter((a) => !limitedMarkets.includes(a.market.id)),
        now,
        group,
        focused,
        100,
      ),
    [activity, limitedMarkets, now, group, focused],
  );
  const continuing = useMemo(
    () =>
      intraMarketRoutes(
        activity.filter((a) => !limitedMarkets.includes(a.market.id)),
        now,
        group,
        focused,
        100,
        0.12,
      ),
    [activity, limitedMarkets, now, group, focused],
  );
  const routes = useStableFlowRoutes(candidates, true, continuing);
  const current = routes.find((r) => assetRouteKey(r) === picked) ?? routes[0];
  useEffect(() => {
    if (current && assetRouteKey(current) !== picked)
      setPicked(assetRouteKey(current));
  }, [current, picked]);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, []);
  const rows = FLOW_MARKETS.filter((m) => m.group === group)
    .map((m) => shown.find((a) => a.market.id === m.id)!)
    .filter(Boolean);
  const detail = focused ? rows.find((a) => a.market.id === focused) : null;
  const members = new Set(
    routes.flatMap((r) => [r.from.market.id, r.to.market.id]),
  );
  const mobileHeight = Math.max(480, Math.ceil(rows.length / 2) * 150 + 120);
  const source =
    group === "crypto"
      ? "Binance Spot · values in USDT"
      : "trade.xyz on Hyperliquid · USDC contract notional";
  return (
    <div className="am-view">
      <nav
        className="am-market-switcher"
        aria-label="Choose an individual market"
      >
        {FLOW_GROUPS.map((g) => (
          <button
            type="button"
            key={g.id}
            aria-pressed={g.id === group}
            onClick={() => onMarketChange(g.id)}
          >
            {nameOf(g.id)}
          </button>
        ))}
      </nav>
      <div className="am-intro">
        <div>
          <h2 tabIndex={-1} ref={heading}>
            Inside {nameOf(group)}
          </h2>
          <p>
            Select an asset to see its connections. Rose means sell-led
            activity; mint means buy-led activity.
          </p>
        </div>
        <span>
          {source} · {connected ? "feed connected" : "feed connecting"}
        </span>
      </div>
      <div
        className={`mm-map am-map${paused ? " is-paused" : ""}`}
        style={
          {
            "--asset-mobile-height": mobileHeight + "px",
            "--asset-desktop-height": (rows.length > 12 ? 740 : 650) + "px",
          } as CSSProperties
        }
        aria-label={`${nameOf(group)} animated asset network`}
      >
        <FlowBeams
          routes={routes}
          selected={current ? assetRouteKey(current) : ""}
          focused={focused}
          assetMode
          paused={paused}
          contextActivity={contextActivity}
          now={now}
          listening={connected}
        />
        <div className="mm-map-center am-map-center" aria-hidden="true">
          <span>INSIDE</span>
          <strong>{nameOf(group).toUpperCase()}</strong>
          <i />
          <small>{rows.length} tracked assets</small>
        </div>
        {rows.map((a, i) => {
          const state = assetPressure(a, now),
            p = assetPosition(i, rows.length);
          const mobileY = Math.floor(i / 2) * 150 + 85;
          const mobileX =
            rows.length % 2 && i === rows.length - 1 ? 50 : i % 2 ? 75 : 25;
          return (
            <button
              key={a.market.id}
              type="button"
              data-flow-node={a.market.id}
              className={`am-asset am-${state}${focused === a.market.id ? " is-selected" : ""}${focused && focused !== a.market.id && !members.has(a.market.id) ? " is-dimmed" : ""}${connected ? " has-feed" : ""}`}
              aria-label={`Inspect ${a.market.ticker} activity`}
              aria-pressed={focused === a.market.id}
              style={
                {
                  "--ax": p.x * 100 + "%",
                  "--ay": p.y * 100 + "%",
                  "--amx": mobileX + "%",
                  "--amy": mobileY + "px",
                } as CSSProperties
              }
              onClick={() =>
                setFocused(focused === a.market.id ? null : a.market.id)
              }
            >
              <span className="am-ticker">{a.market.ticker}</span>
              <span className="am-state">{pressureLabel[state]}</span>
              <strong
                className={
                  state === "buy"
                    ? "mm-positive"
                    : state === "sell"
                      ? "mm-negative"
                      : ""
                }
              >
                {a.count ? signed(a.delta) : "—"}
              </strong>
              <small>
                {a.last === null
                  ? "No sample yet"
                  : `Last trade ${age(a.last, now)}`}
              </small>
            </button>
          );
        })}
        <div className="am-network-caption">
          {current ? (
            <>
              <strong>
                {current.from.market.ticker}
                <span>→</span>
                {current.to.market.ticker}
              </strong>
              <span>
                {current.strength < 0.2
                  ? "Pressure easing · direction still opposing"
                  : "Concurrent pressure · estimated connection"}
              </span>
            </>
          ) : (
            <>
              <strong>
                {rows.length < 2
                  ? "One bond proxy tracked"
                  : focused
                    ? `${detail?.market.ticker} · waiting for a connection`
                    : "Watching for opposing activity"}
              </strong>
              <span>
                {rows.length < 2
                  ? "No within-market comparison available"
                  : "Fresh, overlapping samples are needed for arrows"}
              </span>
            </>
          )}
        </div>
      </div>
      <div className="am-reading" aria-live="polite">
        <div className="am-reading-heading">
          <h3>
            {detail
              ? `${detail.market.ticker} · ${detail.market.name}`
              : current
                ? `${current.from.market.ticker} and ${current.to.market.ticker}`
                : `${nameOf(group)} · current sample`}
          </h3>
          {focused && (
            <button type="button" onClick={() => setFocused(null)}>
              Show all asset connections
            </button>
          )}
        </div>
        {current ? (
          <>
            <p>
              <b>{current.from.market.name}</b> is sell-led while{" "}
              <b>{current.to.market.name}</b> is buy-led in overlapping samples.
              This suggests relative pressure, not a proven transfer between
              these assets.
            </p>
            <div className="am-pair-values">
              <span>
                Sell-led <b>{current.from.market.ticker}</b>
                <strong className="mm-negative">
                  {signed(current.from.delta)}
                </strong>
              </span>
              <span>
                Buy-led <b>{current.to.market.ticker}</b>
                <strong className="mm-positive">
                  {signed(current.to.delta)}
                </strong>
              </span>
            </div>
          </>
        ) : (
          <p>
            {rows.length < 2
              ? "TLT is the only bond proxy in this feed. Its activity is shown, but an asset-to-asset arrow needs at least two eligible assets."
              : focused
                ? "This asset has no qualifying opposing sample right now. A small, one-sided, old or non-overlapping sample cannot create a connection."
                : "All tracked assets remain visible. Connections appear only when enough fresh buying in one asset overlaps with selling in another."}
          </p>
        )}
        {detail && (
          <div className="am-asset-details">
            <div>
              <span>Buy-initiated value</span>
              <b>{compact(detail.buys)}</b>
            </div>
            <div>
              <span>Sell-initiated value</span>
              <b>{compact(detail.sells)}</b>
            </div>
            <div>
              <span>Observed trades</span>
              <b>{detail.count.toLocaleString()}</b>
            </div>
            <div>
              <span>Last traded price</span>
              <b>{marketPrice(detail.market, detail.price)}</b>
            </div>
          </div>
        )}
        {detail?.market.exposureNote && (
          <p className="am-source-note">{detail.market.exposureNote}</p>
        )}
        {detail && (
          <p className="am-source-note">
            {detail.last === null
              ? "No trades were observed for this asset yet."
              : `Sample last execution: ${time(detail.last)}. ${assetPressure(detail, now) === "old" ? "Earlier observation; excluded from live arrows." : "Trade values describe the sampled venue only."}`}
          </p>
        )}
        {!!routes.length && (
          <div
            className="am-route-choices"
            aria-label="Within-market connections"
          >
            {routes.map((r) => (
              <button
                type="button"
                key={assetRouteKey(r)}
                aria-pressed={
                  current && assetRouteKey(current) === assetRouteKey(r)
                }
                onClick={() => setPicked(assetRouteKey(r))}
              >
                <span>
                  <small>Sell-led</small>
                  <b>{r.from.market.ticker}</b>
                </span>
                <i aria-hidden="true" />
                <span>
                  <small>Buy-led</small>
                  <b>{r.to.market.ticker}</b>
                </span>
              </button>
            ))}
          </div>
        )}
        <p className="am-source-note">
          Showing up to six strongest eligible connections. Amounts are separate
          trade imbalances, not matched cash transfers.{" "}
          {group === "crypto"
            ? "Coverage is limited to the tracked Binance spot pairs."
            : "These are 24/7 derivative proxies; their underlying markets may be closed. This is not verified institutional activity."}
        </p>
      </div>
    </div>
  );
}
