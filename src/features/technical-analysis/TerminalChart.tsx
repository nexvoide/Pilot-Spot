import { useEffect, useRef, useState } from 'react';
import { BaselineSeries, CandlestickSeries, ColorType, CrosshairMode, HistogramSeries, LineSeries, LineStyle, createChart, createSeriesMarkers, type IChartApi, type ISeriesApi, type UTCTimestamp, type ISeriesMarkersPluginApi, type Time } from 'lightweight-charts';
import type { MarketCandle } from '@/lib/binance/types';
import { intervalMs, priceText, type TechnicalStudy, type TechnicalZone } from './engine';

interface Props { candles: MarketCandle[]; study: TechnicalStudy; symbol: string; showEma: boolean; showZones: boolean; showRsi: boolean; fitKey: number; sourceName?: string; marketType?: 'spot' | 'perpetual' }
export function TerminalChart({ candles, study, symbol, showEma, showZones, showRsi, fitKey, sourceName = 'Binance', marketType = 'spot' }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const api = useRef<{ chart: IChartApi; candles: ISeriesApi<'Candlestick'>; fast: ISeriesApi<'Line'>; slow: ISeriesApi<'Line'>; volume: ISeriesApi<'Histogram'>; rsi: ISeriesApi<'Line'>; zones: ISeriesApi<'Baseline'>[]; markers: ISeriesMarkersPluginApi<Time> } | null>(null);
  const first = useRef(true);
  const [hover, setHover] = useState<MarketCandle | null>(null);
  const dataRef = useRef(candles); dataRef.current = candles;
  useEffect(() => {
    if (!container.current) return;
    first.current = true;
    const chart = createChart(container.current, {
      autoSize: true, height: 490,
      layout: { background: { type: ColorType.Solid, color: '#10161f' }, textColor: '#8795a9', fontFamily: 'Inter, sans-serif', fontSize: 12, attributionLogo: true, panes: { separatorColor: '#263140', separatorHoverColor: '#3b4c62' } },
      grid: { vertLines: { color: '#1b253140' }, horzLines: { color: '#24304070' } },
      crosshair: { mode: CrosshairMode.Normal, vertLine: { color: '#7d8ba9', style: LineStyle.Dashed, labelBackgroundColor: '#334154' }, horzLine: { color: '#7d8ba9', style: LineStyle.Dashed, labelBackgroundColor: '#334154' } },
      timeScale: { timeVisible: true, secondsVisible: false, borderColor: '#263140', rightOffset: 8, barSpacing: 7, minBarSpacing: 3 },
      rightPriceScale: { borderColor: '#263140', scaleMargins: { top: .14, bottom: .12 }, minimumWidth: 72 },
      localization: { locale: 'en-US' },
    });
    const series = chart.addSeries(CandlestickSeries, { upColor: '#30dbad', downColor: '#f5688a', borderVisible: false, wickUpColor: '#30dbad', wickDownColor: '#f5688a', priceLineColor: '#7a91ad', priceLineStyle: LineStyle.Dashed });
    const fast = chart.addSeries(LineSeries, { color: '#b296ff', lineWidth: 2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
    const slow = chart.addSeries(LineSeries, { color: '#e3b96a', lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
    const volume = chart.addSeries(HistogramSeries, { priceFormat: { type: 'volume' }, lastValueVisible: false, priceLineVisible: false, base: 0 }, 1);
    const rsi = chart.addSeries(LineSeries, { color: '#b296ff', lineWidth: 1, priceFormat: { type: 'custom', formatter: (v: number) => v.toFixed(1) }, priceLineVisible: false, lastValueVisible: true, autoscaleInfoProvider: () => ({ priceRange: { minValue: 0, maxValue: 100 } }) }, 2);
    rsi.createPriceLine({ price: 70, color: '#c2ab6550', lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: false });
    rsi.createPriceLine({ price: 30, color: '#c2ab6550', lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: false });
    const markers = createSeriesMarkers(series, [], { autoScale: false });
    chart.panes()[0]?.setStretchFactor(5); chart.panes()[1]?.setStretchFactor(.8); chart.panes()[2]?.setStretchFactor(1.2);
    chart.subscribeCrosshairMove((param) => {
      if (!param.time || typeof param.time !== 'number') { setHover(null); return; }
      setHover(dataRef.current.find((c) => Math.floor(c.openTime / 1000) === param.time) ?? null);
    });
    api.current = { chart, candles: series, fast, slow, volume, rsi, zones: [], markers };
    return () => { chart.remove(); api.current = null; };
  }, [symbol, study.interval]);

  useEffect(() => {
    const a = api.current; if (!a || !candles.length) return;
    const unique = [...new Map(candles.map((c) => [c.openTime, c])).values()].sort((x, y) => x.openTime - y.openTime);
    const precision = unique.at(-1)!.close < .01 ? 8 : unique.at(-1)!.close < 1 ? 6 : unique.at(-1)!.close < 100 ? 4 : 2;
    a.candles.applyOptions({ priceFormat: { type: 'price', precision, minMove: 10 ** -precision } });
    a.candles.setData(unique.map((c) => ({ time: Math.floor(c.openTime / 1000) as UTCTimestamp, open: c.open, high: c.high, low: c.low, close: c.close })));
    const emaData = (values: (number | null)[]) => study.candles.flatMap((c, i) => values[i] !== null && values[i] !== undefined ? [{ time: Math.floor(c.openTime / 1000) as UTCTimestamp, value: values[i]! }] : []);
    a.fast.setData(emaData(study.series.ema20)); a.slow.setData(emaData(study.series.ema50));
    a.fast.applyOptions({ visible: showEma }); a.slow.applyOptions({ visible: showEma });
    a.volume.setData(study.volumeAvailable ? unique.map((c) => ({ time: Math.floor(c.openTime / 1000) as UTCTimestamp, value: c.volume, color: c.close >= c.open ? '#30dbad42' : '#f5688a45' })) : []);
    a.chart.panes()[1]?.setStretchFactor(study.volumeAvailable ? .8 : .001);
    a.rsi.setData(emaData(study.series.rsi)); a.rsi.applyOptions({ visible: showRsi });
    a.chart.panes()[2]?.setStretchFactor(showRsi ? 1.2 : .001);
    a.markers.setMarkers(study.recoveries.map((time) => ({ time: Math.floor(time / 1000) as UTCTimestamp, position: 'belowBar' as const, shape: 'circle' as const, color: '#b296ff', text: 'RSI recovery' })));
    a.zones.forEach((z) => a.chart.removeSeries(z)); a.zones = [];
    function addZone(zone: TechnicalZone, kind: 'support' | 'resistance') {
      if (!a) return;
      const green = kind === 'support';
      const line = a.chart.addSeries(BaselineSeries, { baseValue: { type: 'price', price: zone.low }, topLineColor: green ? '#30dbad70' : '#f5688a70', topFillColor1: green ? '#30dbad12' : '#f5688a12', topFillColor2: green ? '#30dbad12' : '#f5688a12', bottomLineColor: 'transparent', bottomFillColor1: 'transparent', bottomFillColor2: 'transparent', lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, autoscaleInfoProvider: () => null });
      line.setData([{ time: Math.floor(unique[Math.max(0, unique.length - 180)].openTime / 1000) as UTCTimestamp, value: zone.high }, { time: Math.floor((unique.at(-1)!.openTime + intervalMs[study.interval] * 8) / 1000) as UTCTimestamp, value: zone.high }]);
      a.zones.push(line);
    }
    if (showZones) { if (study.support) addZone(study.support, 'support'); if (study.resistance) addZone(study.resistance, 'resistance'); }
    if (first.current) { a.chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, unique.length - 90), to: unique.length + 7 }); first.current = false; }
  }, [candles, study, showEma, showZones, showRsi]);
  useEffect(() => { const a = api.current; const count = dataRef.current.length; if (a && count) a.chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, count - 90), to: count + 7 }); }, [fitKey]); // Deliberately preserves the user's zoom during live updates.
  const active = hover ?? candles.at(-1);
  return <div className="ta-chart-body">
    <div className="ta-chart-ohlc" aria-live="off"><span>{hover ? 'Crosshair' : 'Latest candle'}</span>{active && <><span>O <b>{priceText(active.open, false)}</b></span><span>H <b>{priceText(active.high, false)}</b></span><span>L <b>{priceText(active.low, false)}</b></span><span>C <b className={active.close >= active.open ? 'ta-positive' : 'ta-negative'}>{priceText(active.close, false)}</b></span></>}</div>
    <div className="ta-chart-canvas" ref={container} aria-label={`${symbol} ${study.interval} interactive candlestick chart`} />
    <div className="ta-chart-caption"><span>{sourceName.toUpperCase()} · {marketType.toUpperCase()} · UTC</span><span><i className="ta-legend-ema" />EMA 20 <i className="ta-legend-slow" />EMA 50 <i className="ta-legend-zone" />Support / resistance</span><span>Scroll to zoom · drag to explore</span></div>
  </div>;
}
