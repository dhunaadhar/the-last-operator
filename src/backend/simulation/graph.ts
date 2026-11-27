import type { RouteEdge, UnitType, WorldState } from '../../shared/types';

export interface RoutePlanResult {
  reachable: boolean;
  districtPath: string[];
  edgeIds: string[];
  totalTicks: number;
  totalFuelCost: number;
  totalBatteryCost: number;
  hasUncertainEdge: boolean;
  hasFloodedEdge: boolean;
  uncertainEdgeIds: string[];
  riskScore: number;
  blockedReason?: string;
}

export interface RouteSearchOptions {
  avoidUncertain?: boolean;
  avoidFlooded?: boolean;
  avoidRouteIds?: string[];
  preferredRouteId?: string;
}

export function findEdgeBetween(
  routes: Record<string, RouteEdge>,
  a: string,
  b: string
): RouteEdge | undefined {
  return Object.values(routes).find(
    (r) => (r.from === a && r.to === b) || (r.from === b && r.to === a)
  );
}

export function findShortestPath(
  state: WorldState,
  fromDistrictId: string,
  toDistrictId: string,
  unitType: UnitType,
  options: RouteSearchOptions = {}
): RoutePlanResult {
  if (fromDistrictId === toDistrictId) {
    return {
      reachable: true,
      districtPath: [fromDistrictId],
      edgeIds: [],
      totalTicks: 0,
      totalFuelCost: 0,
      totalBatteryCost: 0,
      hasUncertainEdge: false,
      hasFloodedEdge: false,
      uncertainEdgeIds: [],
      riskScore: 0,
    };
  }

  const isAerial = unitType === 'recon';
  const distIds = Object.keys(state.districts);
  const avoidSet = new Set(options.avoidRouteIds ?? []);
  const costs: Record<string, number> = {};
  const prevNode: Record<string, string | null> = {};
  const prevEdge: Record<string, RouteEdge | null> = {};
  const visited = new Set<string>();

  for (const id of distIds) {
    costs[id] = Infinity;
    prevNode[id] = null;
    prevEdge[id] = null;
  }
  costs[fromDistrictId] = 0;

  while (visited.size < distIds.length) {
    let current: string | null = null;
    let bestCost = Infinity;
    for (const id of distIds) {
      if (!visited.has(id) && costs[id] < bestCost) {
        bestCost = costs[id];
        current = id;
      }
    }
    if (!current || bestCost === Infinity) break;
    if (current === toDistrictId) break;
    visited.add(current);

    for (const edge of Object.values(state.routes)) {
      let neighbor: string | null = null;
      if (edge.from === current) neighbor = edge.to;
      else if (edge.to === current) neighbor = edge.from;
      if (!neighbor || visited.has(neighbor)) continue;

      // Explicit avoidance list (e.g., AI alternative route selection)
      if (avoidSet.has(edge.id)) continue;

      // Ground units cannot traverse blocked roads; aerial recon flies over roadblocks
      if (!isAerial && edge.status === 'blocked') continue;

      // Ground units avoid flooded roads if requested or if flood is impassable for non-rescue
      if (!isAerial && edge.status === 'flooded') {
        if (options.avoidFlooded || unitType !== 'rescue') continue;
      }

      // If avoidUncertain is active, ground units skip uncertain/conflicting edges
      if (
        !isAerial &&
        options.avoidUncertain &&
        (edge.status === 'uncertain' || edge.intelConfidence === 'conflicting')
      ) {
        continue;
      }

      // Compute weighted travel cost
      let weight = edge.baseTravelTicks;
      if (!isAerial) {
        if (edge.status === 'flooded') weight *= 1.8;
        if (edge.status === 'uncertain' || edge.intelConfidence === 'conflicting') weight *= 1.9;
        if (edge.riskLevel === 'high') weight += 2;
        if (edge.riskLevel === 'critical') weight += 4;
      } else {
        weight = Math.max(1, Math.round(edge.baseTravelTicks * 0.65));
      }

      // If AI specified a preferred safe corridor, give a bounded preference bonus
      if (options.preferredRouteId && edge.id === options.preferredRouteId) {
        weight = Math.max(0.5, weight * 0.45);
      }

      const candidate = costs[current] + weight;
      if (candidate < costs[neighbor]) {
        costs[neighbor] = candidate;
        prevNode[neighbor] = current;
        prevEdge[neighbor] = edge;
      }
    }
  }

  if (costs[toDistrictId] === Infinity) {
    return {
      reachable: false,
      districtPath: [],
      edgeIds: [],
      totalTicks: Infinity,
      totalFuelCost: Infinity,
      totalBatteryCost: Infinity,
      hasUncertainEdge: false,
      hasFloodedEdge: false,
      uncertainEdgeIds: [],
      riskScore: 100,
      blockedReason: `No safe passable route from ${state.districts[fromDistrictId]?.name ?? fromDistrictId} to ${state.districts[toDistrictId]?.name ?? toDistrictId}`,
    };
  }

  const districtPath: string[] = [];
  const edgeIds: string[] = [];
  let cursor: string | null = toDistrictId;
  let totalTicks = 0;
  let totalFuelCost = 0;
  let totalBatteryCost = 0;
  let hasUncertainEdge = false;
  let hasFloodedEdge = false;
  const uncertainEdgeIds: string[] = [];
  let riskScore = 0;

  while (cursor) {
    districtPath.unshift(cursor);
    const e = prevEdge[cursor];
    if (e) {
      edgeIds.unshift(e.id);
      const speedFactor = isAerial ? 0.65 : e.status === 'flooded' ? 1.5 : 1.0;
      totalTicks += Math.max(1, Math.round(e.baseTravelTicks * speedFactor));
      if (isAerial) {
        totalBatteryCost += Math.max(4, Math.round(e.distance * 2.2));
      } else {
        totalFuelCost += e.fuelCost;
      }
      if (e.status === 'uncertain' || e.intelConfidence === 'conflicting') {
        hasUncertainEdge = true;
        uncertainEdgeIds.push(e.id);
        riskScore += 30;
      }
      if (e.status === 'flooded') {
        hasFloodedEdge = true;
        riskScore += 25;
      }
      if (e.riskLevel === 'high') riskScore += 15;
      if (e.riskLevel === 'critical') riskScore += 30;
    }
    cursor = prevNode[cursor];
  }

  return {
    reachable: true,
    districtPath,
    edgeIds,
    totalTicks,
    totalFuelCost,
    totalBatteryCost,
    hasUncertainEdge,
    hasFloodedEdge,
    uncertainEdgeIds,
    riskScore: Math.min(100, riskScore),
  };
}
