import { useState } from "react";
import { TransferScene } from "./FlowRadar";
import { SWAP_POOLS, type RecordedSwap } from "../../../shared/onchain-flow";
import { useRecordedSwaps } from "./data";
import {
  age,
  date,
  Empty,
  External,
  Glyph,
  short,
  time,
} from "./EvidencePanels";

const amount = (n: number) =>
  new Intl.NumberFormat("en-US", { maximumFractionDigits: 8 }).format(n);
function SwapReplay({ swap, cycle }: { swap: RecordedSwap; cycle: number }) {
  return (
    <TransferScene
      kind="swap"
      running={cycle > 0}
      replay={cycle}
      from={{
        symbol: swap.from.symbol,
        name: swap.from.description,
        amount: amount(swap.fromAmount),
        detail: "Exact pool input · rounded display",
        color: "#c4a7ec",
      }}
      to={{
        symbol: swap.to.symbol,
        name: swap.to.description,
        amount: amount(swap.toAmount),
        detail: "Exact pool output · rounded display",
        color: "#86e8c5",
      }}
    />
  );
}
export function RecordedSwaps() {
  const result = useRecordedSwaps(true);
  const [pool, setPool] = useState("all");
  const [selected, setSelected] = useState<string | null>(null);
  const [cycle, setCycle] = useState(0);
  const [visible, setVisible] = useState(12);
  const snapshot = result.data;
  const rows =
    snapshot?.swaps.filter((s) => pool === "all" || s.pool === pool) ?? [];
  const current = rows.find((s) => s.id === selected) ?? rows[0];
  return (
    <section className="cf-panel fe-swaps-page">
      <div className="cf-section-heading">
        <div>
          <p className="cf-kicker">RECORDED CONVERSIONS · ETHEREUM</p>
          <h2>Follow a verified conversion.</h2>
        </div>
        <span className="cf-tag">ON-CHAIN SWAP LOGS</span>
      </div>
      <p className="cf-description">
        Real Ethereum pool exchanges, with both assets and a transaction
        receipt. Choose a record and replay its direction. Investor identity
        remains unknown.
      </p>
      <div className="fe-swap-toolbar">
        <label>
          Pool
          <select
            aria-label="Pool"
            value={pool}
            onChange={(e) => {
              setPool(e.target.value);
              setSelected(null);
              setCycle(0);
              setVisible(12);
            }}
          >
            <option value="all">All three verified pools</option>
            {SWAP_POOLS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} · Uniswap {p.version.toUpperCase()}
              </option>
            ))}
          </select>
        </label>
        <button
          className="cf-button"
          type="button"
          disabled={result.isFetching}
          onClick={() => void result.refetch()}
        >
          Refresh chain records
        </button>
        <span className="fe-muted">Free Ethereum RPC · 90s refresh</span>
      </div>
      {snapshot?.stale && <p className="cf-notice">{snapshot.message}</p>}
      {snapshot?.diagnostics?.length ? (
        <details className="fe-check-details">
          <summary>Connection details</summary>
          {snapshot.diagnostics.map((d, i) => (
            <p className="fe-muted" key={i}>
              {d.provider}: {d.stage} · {d.issue} ·{" "}
              {(d.elapsedMs / 1000).toFixed(1)}s
            </p>
          ))}
        </details>
      ) : null}
      {result.isPending ? (
        <Empty loading title="Verifying pool conversions">
          Checking the chain, token identities, swap logs and canonical block
          timestamps.
        </Empty>
      ) : result.isError ? (
        <Empty title="Chain data unavailable">{result.error.message}</Empty>
      ) : (
        snapshot && (
          <>
            <div className="fe-chain-status">
              <span>
                <strong>
                  {snapshot.stale
                    ? "Older verified records"
                    : snapshot.status === "ready"
                      ? "Verified pool records"
                      : snapshot.status === "partial"
                        ? "Partial pool records"
                        : "RPC unavailable"}
                </strong>
                <small>
                  Observed {date(snapshot.asOf)}
                  {snapshot.checkedAt
                    ? ` · Last refresh ${date(snapshot.checkedAt)}`
                    : ""}
                </small>
                {snapshot.provider && (
                  <small>
                    Ethereum RPC ·{" "}
                    {snapshot.provider === "nodely" ? "Nodely" : "PublicNode"}
                  </small>
                )}
              </span>
              <span>
                <strong>{rows.length} conversions</strong>
                <small>
                  {snapshot.sampled
                    ? "Recent sample: up to 24 per pool"
                    : "Within the scanned block interval"}
                </small>
              </span>
              <span>
                <strong>
                  {snapshot.fromBlock !== null
                    ? `${snapshot.fromBlock.toLocaleString()} – ${snapshot.toBlock?.toLocaleString()}`
                    : "No verified interval"}
                </strong>
                <small>
                  {snapshot.confirmations}-block delay · not a finality
                  guarantee
                </small>
              </span>
            </div>
            {snapshot.status === "unavailable" ? (
              <Empty title="No verified conversions available">
                {snapshot.message}
              </Empty>
            ) : !rows.length ? (
              <Empty title="No swaps in this observed interval">
                No qualifying pool executions were returned for this filter.
                That does not mean no trading happened elsewhere.
              </Empty>
            ) : (
              current && (
                <>
                  <div className="fe-swap-proof">
                    <div className="cf-section-heading">
                      <span className="cf-tag">RECORDED POOL EXECUTION</span>
                      <span className="fe-muted">
                        {date(current.time)} · Block{" "}
                        {current.block.toLocaleString()}
                      </span>
                    </div>
                    <SwapReplay swap={current} cycle={cycle} />
                    <div className="fe-replay-actions">
                      <button
                        className="cf-button"
                        type="button"
                        onClick={() => setCycle((n) => n + 1)}
                      >
                        Replay recorded swap
                      </button>
                      <External
                        href={`https://etherscan.io/tx/${current.transaction}`}
                      >
                        Verify transaction on Etherscan
                      </External>
                    </div>
                    <p className="fe-muted">
                      Replay illustrates this recorded execution. The token
                      amounts are pool amounts; route fees, gas and the final
                      user receipt may differ.
                    </p>
                    <details className="fe-check-details">
                      <summary>Inspect contract and raw evidence</summary>
                      <dl className="fe-raw-evidence">
                        <div>
                          <dt>Transaction</dt>
                          <dd>{current.transaction}</dd>
                        </div>
                        <div>
                          <dt>Pool</dt>
                          <dd>
                            <External
                              href={`https://etherscan.io/address/${current.poolAddress}`}
                            >
                              {current.poolAddress}
                            </External>
                          </dd>
                        </div>
                        <div>
                          <dt>Block hash</dt>
                          <dd>{current.blockHash}</dd>
                        </div>
                        <div>
                          <dt>Log index / protocol</dt>
                          <dd>
                            {current.logIndex} / Uniswap{" "}
                            {current.version.toUpperCase()}
                          </dd>
                        </div>
                        <div>
                          <dt>Raw input / decimals</dt>
                          <dd>
                            {current.rawFrom} / {current.from.decimals}
                          </dd>
                        </div>
                        <div>
                          <dt>Raw output / decimals</dt>
                          <dd>
                            {current.rawTo} / {current.to.decimals}
                          </dd>
                        </div>
                        <div>
                          <dt>Pool caller</dt>
                          <dd>{current.caller}</dd>
                        </div>
                        <div>
                          <dt>Pool recipient</dt>
                          <dd>{current.recipient}</dd>
                        </div>
                      </dl>
                      <p className="fe-muted">
                        Caller and recipient can be routers or other contracts.
                        They are not verified investor identities. PAXG and WBTC
                        are Ethereum tokens; these records do not show a
                        physical gold shipment or native Bitcoin settlement.
                      </p>
                    </details>
                  </div>
                  <div className="cf-table-scroll">
                    <table>
                      <caption className="cf-sr-only">
                        Recorded input and output token amounts at selected
                        Ethereum pools.
                      </caption>
                      <thead>
                        <tr>
                          <th>Recorded source asset</th>
                          <th>Recorded destination asset</th>
                          <th>Pool / protocol</th>
                          <th>Block time</th>
                          <th>Evidence</th>
                        </tr>
                      </thead>
                      <tbody>
                        {rows.slice(0, visible).map((s) => (
                          <tr
                            key={s.id}
                            className={
                              current.id === s.id ? "fe-selected-row" : ""
                            }
                          >
                            <td>
                              <strong>
                                {amount(s.fromAmount)} {s.from.symbol}
                              </strong>
                            </td>
                            <td>
                              <strong>
                                {amount(s.toAmount)} {s.to.symbol}
                              </strong>
                            </td>
                            <td>
                              {SWAP_POOLS.find((p) => p.id === s.pool)?.name}
                              <small>Uniswap {s.version.toUpperCase()}</small>
                            </td>
                            <td title={date(s.time)}>
                              {time(s.time)}
                              <small>{age(s.time, Date.now())}</small>
                            </td>
                            <td>
                              <button
                                type="button"
                                className="cf-text-button"
                                onClick={() => {
                                  setSelected(s.id);
                                  setCycle(0);
                                  document
                                    .querySelector(".fe-swap-proof")
                                    ?.scrollIntoView?.({
                                      behavior: "smooth",
                                      block: "start",
                                    });
                                }}
                              >
                                Inspect swap {short(s.transaction)} · log{" "}
                                {s.logIndex}
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {rows.length > visible && (
                    <div className="fe-show-more">
                      <button
                        className="cf-button"
                        type="button"
                        onClick={() => setVisible((n) => n + 12)}
                      >
                        Show more conversions ({rows.length - visible}{" "}
                        remaining)
                      </button>
                    </div>
                  )}
                </>
              )
            )}
            <div className="fe-claim-result">
              <Glyph name="info" />
              <p>
                {snapshot.message}{" "}
                {snapshot.fromTime && snapshot.toTime
                  ? `Scanned block times: ${date(snapshot.fromTime)} to ${date(snapshot.toTime)}.`
                  : ""}
              </p>
            </div>
          </>
        )
      )}
      <div className="fe-pool-links">
        {SWAP_POOLS.map((p) => (
          <External
            key={p.id}
            href={`https://etherscan.io/address/${p.address}`}
          >
            {p.name} pool contract
          </External>
        ))}
        <External href="https://ethereum.publicnode.com/">
          PublicNode RPC
        </External>
        <External href="https://nodely.io/docs/ethereum">
          Nodely RPC & limits
        </External>
      </div>
    </section>
  );
}
