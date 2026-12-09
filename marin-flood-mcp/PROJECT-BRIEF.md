# Project brief: Marin Flood MCP

## Project

An MCP server that lets AI assistants answer flood questions about Marin County from official public data: tides and king tides, creek levels, weather alerts, rain forecasts, FEMA flood zones, sea level rise exposure and flood history. It is the first MarinOS proof of concept for giving AI tools a governed, county-shaped way to reach public data.

## Problem

People increasingly ask AI assistants instead of searching and clicking. When they ask about flooding in Marin, the assistant answers from whatever it found on the web, which may be stale, wrong or missing county guidance. The authoritative answers are spread across NOAA, NWS, FEMA and county GIS, and county sites block automated readers.

## Why this matters

- Confirmed: Marin faces El Niño storms and king tides from 2026-12-24 to 2026-12-26, with San Francisco high tides predicted above the NWS minor coastal flood threshold.
- Confirmed: NWS issued a Coastal Flood Advisory for Marin on 2026-12-08, and the server reported it with tide estimates within 0.1 ft of the NWS forecast.
- Confirmed: Federal flood data is open to software; the county's own real-time flood data (FloodSense sensors, Flood District gauges, county flood pages) is not.
- Inferred: A governed MCP lets the county decide what AI tools see and which safety language comes with every answer.

## Users

- County staff who answer the public during flood events: emergency operations, communications, public works, the Board office.
- Staff testing how AI tools can use county data.
- Later, residents through a county assistant or a public listing (not in this version).

## Experience

A staff member asks an AI assistant "Is anything flooding in Marin right now?" or "Is 201 Shoreline Hwy in a flood zone?" The assistant calls this server and answers with current readings, sources, times, and the county's safety language (call 911, AlertMarin).

## Scope

- Eight read-only tools: situation snapshot, tide outlook, creek status, alerts, rain forecast, address flood profile, flood history, official links.
- Public data only, no API keys, no county systems.
- Runs on one computer over stdio.
- Security controls from NSA's MCP guidance (see SECURITY.md).

## Not included

- Any action that changes data, sends messages or issues warnings.
- Private, staff-only or personal data.
- County FloodSense and Flood District gauge data (needs county access).
- A hosted or public endpoint.
- Languages other than English.

## Key decisions

| Decision | Status |
|---|---|
| Public data only in this server; private data would go in a separate server | Confirmed |
| Read-only tools only | Confirmed |
| Every answer names sources and points to 911 and AlertMarin | Confirmed |
| Street addresses are logged only as salted hashes by default | Proposed: needs policy confirmation |
| Hosting location and owner | Open |
