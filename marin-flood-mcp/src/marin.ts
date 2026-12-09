/**
 * Marin-specific presets: which stations, gauges, zones and map layers count as "Marin".
 * Everything here was checked against the live sources on 2026-12-08.
 */

export const MARIN_SAME_CODE = "006041"; // NWS / EAS county code for Marin, used to filter alerts
export const MARIN_FIPS = "06041"; // OpenFEMA county code

// Rough bounding box, used to reject coordinates that are clearly outside the county
export const MARIN_BBOX = { minLon: -123.03, minLat: 37.81, maxLon: -122.43, maxLat: 38.33 };

export function inMarinBbox(lat: number, lon: number): boolean {
  return lat >= MARIN_BBOX.minLat && lat <= MARIN_BBOX.maxLat && lon >= MARIN_BBOX.minLon && lon <= MARIN_BBOX.maxLon;
}

export type TideStation = { id: string; name: string; covers: string };

export const TIDE_STATIONS: TideStation[] = [
  {
    id: "9414290",
    name: "San Francisco (Golden Gate)",
    covers: "Reference station for Bay king tides: Sausalito, Marin City, Mill Valley, Tiburon, Belvedere, Corte Madera, Larkspur"
  },
  { id: "9414863", name: "Richmond", covers: "Closest Bay station to San Rafael, Larkspur and the San Pablo Bay shoreline" },
  { id: "9415020", name: "Point Reyes", covers: "West Marin coast: Stinson Beach, Bolinas, Inverness, Tomales Bay" }
];

export type Gauge = { lid: string; label: string; community: string; kind: "creek" | "tide" };

// The 17 NWS National Water Prediction Service gauges whose county is Marin
export const MARIN_GAUGES: Gauge[] = [
  { lid: "CMDC1", label: "Corte Madera Creek at Ross", community: "Ross, Kentfield, Larkspur", kind: "creek" },
  { lid: "SBSC1", label: "San Anselmo Creek at Bridge Street", community: "San Anselmo", kind: "creek" },
  { lid: "SYIC1", label: "Sleepy Hollow Creek at Fire Station 20", community: "Sleepy Hollow, San Anselmo", kind: "creek" },
  { lid: "FAXC1", label: "Fairfax Creek at Fire Station 21", community: "Fairfax", kind: "creek" },
  { lid: "FXSC1", label: "Fairfax Creek at Sunnyside", community: "Fairfax", kind: "creek" },
  { lid: "ACMC1", label: "Arroyo Corte Madera del Presidio", community: "Mill Valley", kind: "creek" },
  { lid: "TAMC1", label: "Coyote Creek at Tam Valley", community: "Tamalpais Valley", kind: "creek" },
  { lid: "NVAC1", label: "Novato Creek at Novato (county ALERT gauge)", community: "Novato", kind: "creek" },
  { lid: "NVCC1", label: "Novato Creek at Novato (USGS gauge)", community: "Novato", kind: "creek" },
  { lid: "NVPC1", label: "Novato Creek at Pacheco and San Jose Creeks", community: "Novato", kind: "creek" },
  { lid: "RMBC1", label: "Redwood Creek at Muir Beach", community: "Muir Beach", kind: "creek" },
  { lid: "LTSC1", label: "Lagunitas Creek at Samuel P. Taylor State Park", community: "Lagunitas, Forest Knolls", kind: "creek" },
  { lid: "LNTC1", label: "Lagunitas Creek near Point Reyes Station", community: "Point Reyes Station", kind: "creek" },
  { lid: "OVBC1", label: "Olema Creek at Vedanta Bridge", community: "Olema", kind: "creek" },
  { lid: "WKEC1", label: "Walker Creek near Marshall", community: "Marshall, Tomales", kind: "creek" },
  { lid: "PRYC1", label: "Pacific Ocean at Point Reyes (tide gauge)", community: "Point Reyes", kind: "tide" },
  { lid: "BLZC1", label: "Bolinas Lagoon (tide gauge)", community: "Bolinas, Stinson Beach", kind: "tide" }
];

const AGOL = "https://services6.arcgis.com/T8eS7sop5hLmgRRH/arcgis/rest/services";
const AGOL3 = "https://services3.arcgis.com/dkpOfuz3lCHMxq7I/arcgis/rest/services";

// Marin GIS open data layers (gisopendata.marincounty.gov). Service names contain an en dash.
export const GIS = {
  addressPoints: `${AGOL}/Situs_Address_Points/FeatureServer/0`,
  pumpStations: `${AGOL}/Pump_Stations/FeatureServer/0`,
  channels: `${AGOL}/Channels/FeatureServer/0`,
  supervisorialDistricts: `${AGOL}/Supervisorial_Districts/FeatureServer/30`,
  communities: `${AGOL}/Community_Boundaries/FeatureServer/0`,
  cities: `${AGOL3}/City_Boundaries/FeatureServer/1`,
  rainfallDepth: `${AGOL}/MARIN_HYDROLOGY_FLOOD_RAINFALL_DEPTH_10YR_100YR/FeatureServer/0`
};

export const SEA_LEVEL_SCENARIOS = [
  { label: "10 inches", url: `${AGOL}/Sea_Level_Rise_–_10_inches/FeatureServer/0` },
  { label: "10 inches + 100-year storm surge", url: `${AGOL}/Sea_Level_Rise_–_10_inches__with_storm_surge_/FeatureServer/0` },
  { label: "20 inches", url: `${AGOL}/Sea_Level_Rise_–_20_inches/FeatureServer/0` },
  { label: "20 inches + 100-year storm surge", url: `${AGOL}/Sea_Level_Rise_–_20_inches__with_storm_surge_/FeatureServer/0` },
  { label: "5 feet", url: `${AGOL}/Sea_Level_Rise_–_5_feet/FeatureServer/0` },
  { label: "5 feet + 100-year storm surge", url: `${AGOL}/Sea_Level_Rise_–_5_feet__with_storm_surge_/FeatureServer/0` }
];

export const FEMA_NFHL_FLOOD_ZONES = "https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer/28";

export type Resource = { title: string; url: string; use: string };

// Curated links. The county pages block automated clients, so these are listed rather than read.
export const FLOOD_RESOURCES: Resource[] = [
  { title: "Emergency", url: "tel:911", use: "Call 911 if anyone is in danger or water is entering a home. This tool does not issue warnings." },
  { title: "AlertMarin sign-up", url: "https://emergency.marincounty.gov/sign-alertmarin", use: "Official county emergency alerts by text, call or email" },
  { title: "Marin County emergency portal", url: "https://emergency.marincounty.gov/", use: "Current emergency information from the county" },
  { title: "Flooding in Marin County", url: "https://www.marincounty.gov/your-government/flooding-marin-county", use: "County flood preparedness and response information" },
  { title: "Report flooding", url: "https://www.marincounty.gov/how-do-i/report-flooding", use: "Where to report flooding to the county" },
  { title: "Marin FloodSense dashboard", url: "https://www.marincounty.gov/departments/executive/climate-and-sustainability/sea-level-rise/marin-floodsense-dashboard", use: "Near real-time water levels from the county's new sensors (still being calibrated; data may be preliminary)" },
  { title: "Flood Control District weather gauges", url: "https://flooddistrict.marincounty.gov/weather-gauges", use: "County rain and creek gauge network" },
  { title: "Marin Sea Level Rise Viewer", url: "https://flooddistrict.marincounty.gov/marin-sea-level-rise-viewer", use: "Map of future sea level rise scenarios" },
  { title: "County road restrictions", url: "https://publicworks.marincounty.gov/roadway-restrictions/", use: "Closures on county-maintained roads" },
  { title: "Caltrans QuickMap", url: "https://quickmap.dot.ca.gov/", use: "Closures on state highways such as 101, 1 and 37" },
  { title: "NWS San Francisco Bay Area", url: "https://www.weather.gov/mtr/", use: "Official forecasts and flood or coastal flood warnings" },
  { title: "FEMA Flood Map Service Center", url: "https://msc.fema.gov/portal/home", use: "Official flood insurance rate maps by address" }
];
