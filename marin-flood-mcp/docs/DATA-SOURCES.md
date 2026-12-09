# Data sources

Every source is public, needs no key, and was tested with live Marin queries on 2026-12-08. If a source fails, combined answers still return, with a note about the missing piece.

| Source | Endpoint | Used by | Refresh | Cache here | Terms | Known limits |
|---|---|---|---|---|---|---|
| NOAA CO-OPS tides | api.tidesandcurrents.noaa.gov | tide outlook, situation | Predictions fixed; observations every 6 minutes | 5 min (observed), 1 hr (predictions), 1 day (thresholds) | US government work, public domain | Predictions are astronomical only. Richmond has no published flood threshold. Point Reyes uses NOAA's minor high tide flooding level, because NWS has none |
| NWS alerts and forecasts | api.weather.gov | alerts, rain, situation | Alerts as issued; forecasts about hourly | 2 min (alerts), 15 min (forecasts) | Public domain. NWS asks for a User-Agent with contact details: set `MARIN_FLOOD_USER_AGENT` before hosting | NWS alerts only. County AlertMarin messages and evacuation orders are not included |
| NWS National Water Prediction Service | api.water.noaa.gov/nwps | creek status, address profile, situation | Each gauge's own cycle, often 15 minutes to a few hours | 5 min | Public domain | The gauge list was set from NWS county metadata on 2026-12-08. Some gauges have no flood stage, and one (Bolinas Lagoon) is out of service. River forecasts are issued only during events |
| FEMA National Flood Hazard Layer | hazards.fema.gov/arcgis (layer 28) | address profile | As FEMA revises maps | 1 day | Public domain | Effective maps only, without pending revisions. Not an official flood determination; the answer points to FEMA's Map Service Center |
| OpenFEMA | www.fema.gov/api/open | flood history | NFIP claims monthly; declarations as issued | 1 day | OpenFEMA terms; no FEMA endorsement implied | Covers insured losses only, so it undercounts flooding. Reported by zip code and year, never by property |
| US Census geocoder | geocoding.geo.census.gov | address lookup fallback | Census address ranges | 1 day | Public domain | Used only when the county address layer has no single match. May place an address by interpolation |
| Marin County GIS open data | services3/services6.arcgis.com (gisopendata.marincounty.gov) | address profile, rain context | Varies by layer (parcels and addresses 2026-06; sea level rise 2025-12) | 1 day | County of Marin conditions of use: data provided "as is", not survey precise, no warranty | Sea level rise layers come from USGS CoSMoS v2.0 and v2.1 (2012 to 2014), processed by county staff into six scenarios. Newer CoSMoS releases exist. Pump station capacity values look inconsistent and are not shown |

## Thresholds used

| Station | Threshold (feet above MLLW) | Source |
|---|---|---|
| San Francisco 9414290 | 7.04 | NWS minor coastal flooding (NOAA flood levels, converted from station datum) |
| Point Reyes 9415020 | 7.63 | NOAA minor high tide flooding |
| Richmond 9414863 | none | NOAA publishes no minor flood threshold |

## Adding a source

Follow [AGENTS.md](../AGENTS.md):
1. Add the host to `ALLOWED_HOSTS` in `src/http.ts`.
2. Declare it under `services` in `marin.yml`, including whether user input is sent to it.
3. Add a row to this page.
4. Run every free-text field from it through `cleanText`.
5. Add a test.
