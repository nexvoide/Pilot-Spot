import { useEffect, useMemo, useRef } from "react";
import type { RotationSignal } from "../../../shared/capital-flow";
import { stableFlowRoutes } from "./flow-motion";

export function useStableFlowRoutes(
  candidates: RotationSignal[],
  assetMode = false,
  continuing: RotationSignal[] = [],
) {
  const previous = useRef<RotationSignal[]>([]);
  const routes = useMemo(
    () => stableFlowRoutes(previous.current, candidates, assetMode, continuing),
    [candidates, assetMode, continuing],
  );
  useEffect(() => {
    previous.current = routes;
  }, [routes]);
  return routes;
}
