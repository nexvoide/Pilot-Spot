import { useEffect, useMemo, useRef, useState } from "react";
import {
  BaselineSeries,
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  createChart,
  createSeriesMarkers,
  type AutoscaleInfo,
  type IChartApi,
  type ISeriesApi,
  type IPriceLine,
  type UTCTimestamp,
  type ISeriesMarkersPluginApi,
  type Time,
} from "lightweight-charts";
import type { MarketCandle } from "@/lib/binance/types";
import { intervalMs, priceText, rsiLevels, type TechnicalStudy } from "./engine";
import { chartLevels, zoneEvidence } from "./chart-levels";
interface Props {
  candles: MarketCandle[];
  study: TechnicalStudy;
  symbol: string;
  showEma: boolean;
  showZones: boolean;
  showRsi: boolean;
  showTrends: boolean;
  fitKey: number;
  fitLevels?: boolean;
  referencePrice?: number | null;
  sourceName?: string;
  marketType?: "spot" | "perpetual";
}
interface Overlay {
  band: ISeriesApi<"Baseline">;
  line: IPriceLine;
}
interface ChartState {
  chart: IChartApi;
  candles: ISeriesApi<"Candlestick">;
  fast: ISeriesApi<"Line">;
  medium: ISeriesApi<"Line">;
  slow: ISeriesApi<"Line">;
  volume: ISeriesApi<"Histogram">;
  rsi: ISeriesApi<"Line">;
  zones: Map<string, Overlay>;
  trends: ISeriesApi<"Line">[];
  markers: ISeriesMarkersPluginApi<Time>;
}
export function TerminalChart({
  candles,
  study,
  symbol,
  showEma,
  showZones,
  showRsi,
  showTrends,
  fitKey,
  fitLevels = true,
  referencePrice,
  sourceName = "Binance",
  marketType = "spot",
}: Props) {
  const container = useRef<HTMLDivElement>(null);
  const api = useRef<ChartState | null>(null);
  const first = useRef(true);
  const [hover, setHover] = useState<MarketCandle | null>(null);
  const dataRef = useRef(candles);
  dataRef.current = candles;
  const quote =
    referencePrice === undefined
      ? (candles.at(-1)?.close ?? study.close)
      : referencePrice;
  const levels = useMemo(
    () => chartLevels(study.zones, quote),
    [study.zones, quote],
  );
  useEffect(() => {
    if (!container.current) return;
    first.current = true;
    setHover(null);
    const chart = createChart(container.current, {
      autoSize: true,
      height: 490,
      layout: {
        background: { type: ColorType.Solid, color: "#10161f" },
        textColor: "#8795a9",
        fontFamily: "Inter, sans-serif",
        fontSize: 12,
        attributionLogo: true,
        panes: { separatorColor: "#263140", separatorHoverColor: "#3b4c62" },
      },
      grid: {
        vertLines: { color: "#1b253140" },
        horzLines: { color: "#24304070" },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: "#7d8ba9",
          style: LineStyle.Dashed,
          labelBackgroundColor: "#334154",
        },
        horzLine: {
          color: "#7d8ba9",
          style: LineStyle.Dashed,
          labelBackgroundColor: "#334154",
        },
      },
      timeScale: {
        timeVisible: true,
        secondsVisible: false,
        borderColor: "#263140",
        rightOffset: 8,
        barSpacing: 7,
        minBarSpacing: 3,
      },
      rightPriceScale: {
        borderColor: "#263140",
        scaleMargins: { top: 0.14, bottom: 0.12 },
        minimumWidth: 82,
        alignLabels: true,
      },
      localization: { locale: "en-US" },
    });
    const series = chart.addSeries(CandlestickSeries, {
      upColor: "#30dbad",
      downColor: "#f5688a",
      borderVisible: false,
      wickUpColor: "#30dbad",
      wickDownColor: "#f5688a",
      priceLineColor: "#7a91ad",
      priceLineStyle: LineStyle.Dashed,
    });
    const fast = chart.addSeries(LineSeries, {
      color: "#b296ff",
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });
    const medium = chart.addSeries(LineSeries, {
      color: "#ec86bc",
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });
    const slow = chart.addSeries(LineSeries, {
      color: "#e3b96a",
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });
    const volume = chart.addSeries(
      HistogramSeries,
      {
        priceFormat: { type: "volume" },
        lastValueVisible: false,
        priceLineVisible: false,
        base: 0,
      },
      1,
    );
    const rsi = chart.addSeries(
      LineSeries,
      {
        color: "#b296ff",
        lineWidth: 1,
        priceFormat: { type: "custom", formatter: (v: number) => v.toFixed(1) },
        priceLineVisible: false,
        lastValueVisible: true,
        autoscaleInfoProvider: () => ({
          priceRange: { minValue: 0, maxValue: 100 },
        }),
      },
      2,
    );
    rsi.createPriceLine({
      price: rsiLevels.upper,
      color: "#c2ab6550",
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      axisLabelVisible: false,
    });
    rsi.createPriceLine({
      price: rsiLevels.lower,
      color: "#c2ab6550",
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      axisLabelVisible: false,
    });
    rsi.createPriceLine({
      price: rsiLevels.neutral,
      color: "#8192ae60",
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      axisLabelVisible: false,
    });
    const markers = createSeriesMarkers(series, [], { autoScale: false });
    chart.panes()[0]?.setStretchFactor(5);
    chart.panes()[1]?.setStretchFactor(0.8);
    chart.panes()[2]?.setStretchFactor(1.2);
    chart.subscribeCrosshairMove((param) => {
      if (!param.time || typeof param.time !== "number") {
        setHover(null);
        return;
      }
      setHover(
        dataRef.current.find(
          (c) => Math.floor(c.openTime / 1000) === param.time,
        ) ?? null,
      );
    });
    api.current = {
      chart,
      candles: series,
      fast,
      medium,
      slow,
      volume,
      rsi,
      zones: new Map(),
      trends: [],
      markers,
    };
    return () => {
      chart.remove();
      api.current = null;
    };
  }, [symbol, study.interval]);

  useEffect(() => {
    const a = api.current;
    if (!a || !candles.length) return;
    const unique = [
      ...new Map(candles.map((c) => [c.openTime, c])).values(),
    ].sort((x, y) => x.openTime - y.openTime);
    const precision =
      unique.at(-1)!.close < 0.01
        ? 8
        : unique.at(-1)!.close < 1
          ? 6
          : unique.at(-1)!.close < 100
            ? 4
            : 2;
    a.candles.applyOptions({
      priceFormat: { type: "price", precision, minMove: 10 ** -precision },
    });
    a.candles.setData(
      unique.map((c) => ({
        time: Math.floor(c.openTime / 1000) as UTCTimestamp,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      })),
    );
    const emaData = (values: (number | null)[]) =>
      study.candles.flatMap((c, i) =>
        values[i] !== null && values[i] !== undefined
          ? [
              {
                time: Math.floor(c.openTime / 1000) as UTCTimestamp,
                value: values[i]!,
              },
            ]
          : [],
      );
    a.fast.setData(emaData(study.series.ema7));
    a.medium.setData(emaData(study.series.ema21));
    a.slow.setData(emaData(study.series.ema50));
    a.fast.applyOptions({ visible: showEma });
    a.medium.applyOptions({ visible: showEma });
    a.slow.applyOptions({ visible: showEma });
    a.volume.setData(
      study.volumeAvailable
        ? unique.map((c) => ({
            time: Math.floor(c.openTime / 1000) as UTCTimestamp,
            value: c.volume,
            color: c.close >= c.open ? "#30dbad42" : "#f5688a45",
          }))
        : [],
    );
    a.chart.panes()[1]?.setStretchFactor(study.volumeAvailable ? 0.8 : 0.001);
    a.rsi.setData(emaData(study.series.rsi));
    a.rsi.applyOptions({ visible: showRsi });
    a.chart.panes()[2]?.setStretchFactor(showRsi ? 1.2 : 0.001);
    a.markers.setMarkers(
      study.recoveries.map((time) => ({
        time: Math.floor(time / 1000) as UTCTimestamp,
        position: "belowBar" as const,
        shape: "circle" as const,
        color: "#b296ff",
        text: "RSI recovers above 35 · not a buy signal",
      })),
    );
    if (first.current) {
      a.chart.timeScale().setVisibleLogicalRange({
        from: Math.max(0, unique.length - 90),
        to: unique.length + 7,
      });
      first.current = false;
    }
  }, [candles, study, showEma, showRsi]);

  useEffect(() => {
    const a = api.current;
    if (!a) return;
    for (const line of a.trends) a.chart.removeSeries(line);
    a.trends = [];
    if (!showTrends) return;
    for (const trend of study.trendLines) {
      const color = trend.kind === 'support' ? '#64e7d2' : '#eda5e5';
      const options = { color, lineWidth: 2 as const, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, autoscaleInfoProvider: () => null };
      const line = a.chart.addSeries(LineSeries, { ...options, lineStyle: trend.touches >= 3 ? LineStyle.Solid : LineStyle.Dashed });
      line.setData([{ time: Math.floor(trend.startTime / 1000) as UTCTimestamp, value: trend.startPrice }, { time: Math.floor(trend.anchorTime / 1000) as UTCTimestamp, value: trend.anchorPrice }]);
      const projection = a.chart.addSeries(LineSeries, { ...options, lineWidth: 1, lineStyle: LineStyle.Dashed });
      projection.setData([{ time: Math.floor(trend.anchorTime / 1000) as UTCTimestamp, value: trend.anchorPrice }, { time: Math.floor(trend.endTime / 1000) as UTCTimestamp, value: trend.endPrice }]);
      a.trends.push(line, projection);
    }
  }, [study.trendLines, showTrends]);

  useEffect(() => {
    const a = api.current;
    if (!a || !candles.length) return;
    const active = showZones ? levels : [];
    const keep = new Set(active.map((z) => z.label));
    for (const [key, overlay] of a.zones)
      if (!keep.has(key)) {
        a.candles.removePriceLine(overlay.line);
        a.chart.removeSeries(overlay.band);
        a.zones.delete(key);
      }
    for (const zone of active) {
      const color =
        zone.role === "support"
          ? "#42dcb0"
          : zone.role === "resistance"
            ? "#f8799c"
            : "#edc576";
      const lineStyle =
        zone.touches >= 2
          ? LineStyle.Solid
          : zone.touches === 1
            ? LineStyle.Dashed
            : LineStyle.Dotted;
      const options = {
        baseValue: { type: "price" as const, price: zone.low },
        topLineColor: `${color}55`,
        topFillColor1: `${color}22`,
        topFillColor2: `${color}22`,
        bottomLineColor: "transparent",
        bottomFillColor1: "transparent",
        bottomFillColor2: "transparent",
        lineWidth: 1 as const,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
        autoscaleInfoProvider: () => null,
      };
      const priceOptions = {
        price: zone.price,
        color,
        lineWidth: (zone.label.endsWith("1") || zone.role === "testing"
          ? 2
          : 1) as 1 | 2,
        lineStyle,
        axisLabelVisible: true,
        title: zone.label,
        axisLabelColor:
          zone.role === "support"
            ? "#164e3c"
            : zone.role === "resistance"
              ? "#632b40"
              : "#65502a",
        axisLabelTextColor: "#f1f6fc",
      };
      let overlay = a.zones.get(zone.label);
      if (!overlay) {
        overlay = {
          band: a.chart.addSeries(BaselineSeries, options),
          line: a.candles.createPriceLine(priceOptions),
        };
        a.zones.set(zone.label, overlay);
      } else {
        overlay.band.applyOptions(options);
        overlay.line.applyOptions(priceOptions);
      }
      overlay.band.setData([
        {
          time: Math.floor(
            candles[Math.max(0, candles.length - 180)].openTime / 1000,
          ) as UTCTimestamp,
          value: zone.high,
        },
        {
          time: Math.floor(
            (candles.at(-1)!.openTime + intervalMs[study.interval] * 8) / 1000,
          ) as UTCTimestamp,
          value: zone.high,
        },
      ]);
    }
    const nearest = active.filter((z) =>
      ["S1", "R1", "TEST"].includes(z.label),
    );
    a.candles.applyOptions({
      autoscaleInfoProvider: (base: () => AutoscaleInfo | null) => {
        const info = base();
        if (!fitLevels || !nearest.length || !info?.priceRange) return info;
        return {
          ...info,
          priceRange: {
            minValue: Math.min(
              info.priceRange.minValue,
              ...nearest.map((z) => z.low),
            ),
            maxValue: Math.max(
              info.priceRange.maxValue,
              ...nearest.map((z) => z.high),
            ),
          },
        };
      },
    });
  }, [candles, study.interval, levels, showZones, fitLevels]);
  useEffect(() => {
    const a = api.current;
    if (a) a.chart.priceScale("right").applyOptions({ autoScale: true });
  }, [fitLevels]);
  useEffect(() => {
    const a = api.current;
    const count = dataRef.current.length;
    if (a && count) {
      a.chart.timeScale().setVisibleLogicalRange({
        from: Math.max(0, count - 90),
        to: count + 7,
      });
      a.chart.priceScale("right").applyOptions({ autoScale: true });
    }
  }, [fitKey]);
  const active = hover ?? candles.at(-1);
  return (
    <div className="ta-chart-body">
      <div className="ta-chart-ohlc" aria-live="off">
        <span>{hover ? "Crosshair" : "Latest candle"}</span>
        {active && (
          <>
            <span>
              O <b>{priceText(active.open, false)}</b>
            </span>
            <span>
              H <b>{priceText(active.high, false)}</b>
            </span>
            <span>
              L <b>{priceText(active.low, false)}</b>
            </span>
            <span>
              C{" "}
              <b
                className={
                  active.close >= active.open ? "ta-positive" : "ta-negative"
                }
              >
                {priceText(active.close, false)}
              </b>
            </span>
          </>
        )}
      </div>
      <div
        className="ta-chart-canvas"
        ref={container}
        aria-label={`${symbol} ${study.interval} interactive candlestick chart`}
      />
      {showZones && (
        <div
          className="ta-chart-levels"
          aria-label="Support and resistance drawn on chart"
        >
          {levels.map((z) => (
            <span
              className={`ta-chart-level ta-chart-level-${z.role}`}
              key={z.label}
              title={`${z.source} · ${priceText(z.low)} – ${priceText(z.high)}`}
            >
              <b>{z.label}</b>
              <strong>{priceText(z.price)}</strong>
              <small>
                {z.role === "testing" ? "Price inside zone" : zoneEvidence(z)}
              </small>
            </span>
          ))}
          {!levels.some((z) => z.role === "support") && (
            <span className="ta-chart-level-empty">
              No confirmed support below price in this history.
            </span>
          )}
          {!levels.some((z) => z.role === "resistance") && (
            <span className="ta-chart-level-empty">
              No confirmed resistance above price in this history.
            </span>
          )}
        </div>
      )}
      {showTrends && <div className="ta-trend-guide" aria-label="Detected trendlines">
        {!study.fresh && <span>Historical guides: this chart needs fresher candles.</span>}
        {study.trendLines.length ? study.trendLines.map((line) => <span key={line.kind} className={line.kind === 'support' ? 'ta-positive' : 'ta-trend-resistance'}>
          <b>{line.kind === 'support' ? 'Rising support' : 'Falling resistance'}</b> · {line.touches} price tests · at last close {priceText(line.endPrice)}
          <small>{line.touches >= 3 ? 'Repeated tests' : 'Early guide: only two tests'} · extension is a guide, not a forecast</small>
        </span>) : <span>No clear, unbroken trendline on this timeframe. Horizontal zones still apply.</span>}
      </div>}
      <div className="ta-chart-caption">
        <span>
          {sourceName.toUpperCase()} · {marketType.toUpperCase()} · UTC
        </span>
        <span>
          <i className="ta-legend-ema" />
          EMA 7 <i className="ta-legend-medium" />
          EMA 21 <i className="ta-legend-slow" />
          EMA 50 <i className="ta-legend-zone" />
          S/R zones
        </span>
        <span>Scroll to zoom · drag to explore</span>
      </div>
      {showZones && (
        <p className="ta-chart-zone-note">
          S1 / S2: support · R1 / R2: resistance · Amber: price testing a zone.
          Solid zones: price turned here more than once; dashed: one past turn;
          dotted: a moving average. These areas can break.
        </p>
      )}
    </div>
  );
}
