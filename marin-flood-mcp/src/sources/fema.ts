/** FEMA: flood zones from the National Flood Hazard Layer, and flood history from OpenFEMA. */
import { getJson, withParams } from "../http.js";
import { FEMA_NFHL_FLOOD_ZONES, MARIN_FIPS } from "../marin.js";
import { cleanText } from "../guard.js";
import { pointQuery } from "./gis.js";

const OPENFEMA = "https://www.fema.gov/api/open";

const ZONE_TEXT: Record<string, string> = {
  A: "High risk: 1% annual chance flood area, no base flood elevation set",
  AE: "High risk: 1% annual chance flood area with a base flood elevation",
  AH: "High risk: shallow ponding, 1% annual chance",
  AO: "High risk: shallow sheet flow, 1% annual chance",
  VE: "High risk coastal: 1% annual chance flood with wave action",
  V: "High risk coastal: 1% annual chance flood with wave action, no base flood elevation set",
  X: "Moderate to low risk (outside the 1% annual chance floodplain)",
  D: "Undetermined risk",
  "OPEN WATER": "Open water"
};

export type FloodZone = {
  zone: string;
  subtype: string | null;
  highRisk: boolean;
  baseFloodElevationFeet: number | null;
  meaning: string;
  firmId: string | null;
};

type ZoneAttributes = { FLD_ZONE: string; ZONE_SUBTY: string | null; SFHA_TF: string; STATIC_BFE: number; DFIRM_ID: string | null };

/** FEMA effective flood zone at a point. Returns null when the point has no mapped zone. */
export async function floodZone(lat: number, lon: number, signal?: AbortSignal): Promise<FloodZone | null> {
  const features = await pointQuery<ZoneAttributes>(
    "FEMA National Flood Hazard Layer",
    FEMA_NFHL_FLOOD_ZONES,
    lat,
    lon,
    "FLD_ZONE,ZONE_SUBTY,SFHA_TF,STATIC_BFE,DFIRM_ID",
    signal
  );
  const a = features[0];
  if (!a) return null;
  let meaning = ZONE_TEXT[a.FLD_ZONE] ?? `FEMA zone ${a.FLD_ZONE}`;
  if (a.FLD_ZONE === "X" && a.ZONE_SUBTY?.includes("0.2 PCT")) meaning = "Moderate risk: 0.2% annual chance (500-year) flood area";
  return {
    zone: cleanText(a.FLD_ZONE, 20),
    subtype: cleanText(a.ZONE_SUBTY, 80) || null,
    highRisk: a.SFHA_TF === "T",
    baseFloodElevationFeet: a.STATIC_BFE > -9000 ? a.STATIC_BFE : null,
    meaning,
    firmId: cleanText(a.DFIRM_ID, 20) || null
  };
}

type Claim = {
  yearOfLoss: number;
  dateOfLoss: string;
  reportedZipCode: string | null;
  ratedFloodZone: string | null;
  netBuildingPaymentAmount: number | null;
  netContentsPaymentAmount: number | null;
};

export type ClaimSummary = {
  filter: string;
  totalClaims: number;
  totalPaidDollars: number;
  byYear: { year: number; claims: number; paidDollars: number }[];
  byZip: { zip: string; claims: number; paidDollars: number }[];
  mostRecentLoss: string | null;
};

/** National Flood Insurance Program claims in Marin, optionally for one zip code and from a given year. */
export async function nfipClaims(zip: string | undefined, sinceYear: number, signal?: AbortSignal): Promise<ClaimSummary> {
  const clauses = [`countyCode eq '${MARIN_FIPS}'`, `yearOfLoss ge ${sinceYear}`];
  if (zip) clauses.push(`reportedZipCode eq '${zip}'`);
  const claims: Claim[] = [];
  const pageSize = 10_000;
  for (let skip = 0; ; skip += pageSize) {
    const url = withParams(`${OPENFEMA}/v3/NfipClaims`, {
      $filter: clauses.join(" and "),
      $select: "yearOfLoss,dateOfLoss,reportedZipCode,ratedFloodZone,netBuildingPaymentAmount,netContentsPaymentAmount",
      $top: pageSize,
      $skip: skip
    });
    const body = await getJson<{ NfipClaims: Claim[] }>("OpenFEMA", url, signal, 86_400);
    claims.push(...body.NfipClaims);
    if (body.NfipClaims.length < pageSize) break;
  }

  const paid = (c: Claim) => (c.netBuildingPaymentAmount ?? 0) + (c.netContentsPaymentAmount ?? 0);
  const years = new Map<number, { claims: number; paid: number }>();
  const zips = new Map<string, { claims: number; paid: number }>();
  let total = 0;
  let latest: string | null = null;
  for (const c of claims) {
    const p = paid(c);
    total += p;
    const y = years.get(c.yearOfLoss) ?? { claims: 0, paid: 0 };
    years.set(c.yearOfLoss, { claims: y.claims + 1, paid: y.paid + p });
    const z = /^\d{5}$/.test(c.reportedZipCode ?? "") ? (c.reportedZipCode as string) : "unknown";
    const zz = zips.get(z) ?? { claims: 0, paid: 0 };
    zips.set(z, { claims: zz.claims + 1, paid: zz.paid + p });
    if (!latest || c.dateOfLoss > latest) latest = c.dateOfLoss;
  }
  return {
    filter: zip ? `zip ${zip}, losses since ${sinceYear}` : `all of Marin, losses since ${sinceYear}`,
    totalClaims: claims.length,
    totalPaidDollars: Math.round(total),
    byYear: [...years.entries()].sort((a, b) => b[0] - a[0]).map(([year, v]) => ({ year, claims: v.claims, paidDollars: Math.round(v.paid) })),
    byZip: [...zips.entries()].sort((a, b) => b[1].claims - a[1].claims).map(([z, v]) => ({ zip: z, claims: v.claims, paidDollars: Math.round(v.paid) })),
    mostRecentLoss: latest ? latest.slice(0, 10) : null
  };
}

type Declaration = { disasterNumber: number; declarationDate: string; incidentType: string; declarationTitle: string; declarationType: string };

export type DisasterDeclaration = { number: number; date: string; type: string; title: string; kind: string };

/** Federal disaster declarations covering Marin for floods, storms and coastal storms. */
export async function floodDeclarations(sinceYear: number, signal?: AbortSignal): Promise<DisasterDeclaration[]> {
  const url = withParams(`${OPENFEMA}/v2/DisasterDeclarationsSummaries`, {
    $filter: `state eq 'CA' and fipsCountyCode eq '041' and declarationDate ge '${sinceYear}-01-01T00:00:00.000Z'`,
    $select: "disasterNumber,declarationDate,incidentType,declarationTitle,declarationType",
    $orderby: "declarationDate desc",
    $top: 1000
  });
  const body = await getJson<{ DisasterDeclarationsSummaries: Declaration[] }>("OpenFEMA", url, signal, 86_400);
  const seen = new Set<number>();
  return body.DisasterDeclarationsSummaries.filter(d => /flood|storm|coastal|mud/i.test(`${d.incidentType} ${d.declarationTitle}`))
    .filter(d => (seen.has(d.disasterNumber) ? false : (seen.add(d.disasterNumber), true)))
    .map(d => ({ number: d.disasterNumber, date: d.declarationDate.slice(0, 10), type: cleanText(d.incidentType, 40), title: cleanText(d.declarationTitle, 200), kind: cleanText(d.declarationType, 10) }));
}
