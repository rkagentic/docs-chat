# Watering and Schedules

> Fictional product. Fernhollow Systems and the GC-7 do not exist; this handbook was written as
> sample data for docs-chat's retrieval evaluation.

## Zones

A zone is a group of plants watered by one valve. Each zone can have its own schedule, watering
mode and moisture target. Name zones after what they hold ("Tomatoes east bench") so alerts are
easy to read.

## Schedules

A schedule says when a zone may water. You can choose fixed start times (for example 06:30 and
18:00), an interval (every 2 days), or specific weekdays. Each start time has a run duration.

Two zones on the same valve module never water at the same time: the hub queues them so the
water pressure stays steady. If a queued run is delayed by more than 30 minutes, it is skipped
and logged.

## Moisture-based watering

With moisture-based watering enabled, a scheduled run only happens if the zone's sensor pods
report soil moisture below the zone's target. The default target is 35% volumetric water content
(VWC). Seedling trays usually do better around 45%, and succulents around 20%.

If a zone has several pods, the hub uses the median reading so one badly placed pod does not
cause over-watering. If every pod in a zone is offline, the zone falls back to its plain timed
schedule.

## Drip and mist modes

Drip mode opens the valve for the full run duration. Mist mode pulses the valve: by default 10
seconds on and 50 seconds off, repeated until the run duration is used up. Mist mode suits
propagation benches and cuttings, where a fine, frequent spray keeps leaves damp without
flooding the medium.

## Rain skip

Rain skip cancels runs for outdoor zones when rain is expected or has fallen. It uses a wired rain
gauge if one is connected to the hub's RAIN terminals; otherwise it uses the forecast for the
greenhouse's location. Zones marked as indoor are never skipped. The skip threshold defaults to
4 mm of rain in the previous 24 hours.

## Safety limits

Every run has a maximum duration of 45 minutes, regardless of the schedule. This protects against
a flooded greenhouse if a schedule is entered wrongly. The limit can be raised to 120 minutes per
zone for large drip lines.

## Frost protection

When the climate probe reports air temperature below 2 °C, the hub suspends all watering and,
if you have connected a heater relay, switches the heater on. Watering resumes automatically once
the temperature has stayed above 4 °C for 30 minutes.
