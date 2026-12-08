# Fernhollow GC-7 Product Overview

> Fictional product. Fernhollow Systems and the GC-7 do not exist; this handbook was written as
> sample data for docs-chat's retrieval evaluation.

## What the GC-7 does

The Fernhollow GC-7 is a greenhouse controller for hobby and small commercial growers. It
waters plants by zone, opens and closes vents, switches circulation fans, and keeps a history of
soil and air readings. Growers set targets in the Fernhollow Grow mobile app and the controller
keeps the greenhouse within them, even when the internet connection drops.

The controller makes decisions locally. Cloud access is only needed for remote viewing, alerts
and firmware downloads, so schedules keep running during an outage.

## System components

A GC-7 installation has three kinds of hardware:

- **Hub (GC-7H).** The wall-mounted brain of the system. It has a small status display, the
  radio that talks to sensor pods, and terminals for the valve module and fans.
- **Sensor pods (SP-2).** Battery-powered stakes pushed into the soil. Each pod measures soil
  moisture, soil temperature and light, and reports to the hub every five minutes.
- **Valve module (VM-4).** Switches up to four 24 V AC irrigation valves. Up to three valve
  modules can be chained, which is where the twelve-zone limit comes from.

An optional climate probe (CP-1) adds air temperature, humidity and CO2 readings.

## Technical specifications

| Item | Value |
| --- | --- |
| Zones | Up to 12 (three VM-4 modules) |
| Sensor pods per hub | Up to 24 |
| Pod radio range | About 120 m line of sight, 40 m through glass and plants |
| Hub power | 24 V DC, 1.5 A adapter included |
| Valve output | 24 V AC solenoid valves, 0.5 A per zone |
| Operating temperature | -10 °C to 50 °C (hub) |
| Wi-Fi | 2.4 GHz 802.11 b/g/n |
| Ingress rating | Hub IP54, sensor pods IP67 |

## The Fernhollow Grow app

The app runs on Android and iOS. It is used for first-time setup, editing schedules, viewing
charts and receiving alerts. One account can be shared with family members or staff through
invitations; invited users can be given view-only or full-control access.

A web dashboard offers the same charts in a browser but cannot pair new hardware.
