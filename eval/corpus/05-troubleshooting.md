# Troubleshooting

> Fictional product. Fernhollow Systems and the GC-7 do not exist; this handbook was written as
> sample data for docs-chat's retrieval evaluation.

## Status light patterns

The hub's status light summarises its state:

| Pattern | Meaning |
| --- | --- |
| Solid green | Normal operation, online |
| Slow green pulse | Normal operation, offline (schedules still run) |
| Amber pulse | Pairing mode |
| Fast red blink | Hardware fault; check the error code on the display |
| Solid blue | Firmware update in progress |

## Error codes

The display and the app show an error code when something needs attention.

### E-101: Sensor pod offline

The hub has not heard from a sensor pod for 30 minutes. Check the pod's battery, move it closer to
the hub, or remove metal objects between them. A pod that stays offline for 24 hours is marked as
lost and its zone falls back to timed watering.

### E-214: Valve stuck open

Flow was detected on a zone that should be closed. Usually debris is holding the valve's diaphragm
open. Close the manual shut-off, open the valve bonnet and rinse the diaphragm. If the flow
continues with the valve disconnected, the fault is in the plumbing, not the GC-7.

### E-305: Pod battery low

A sensor pod's battery is below 15%. The pod keeps reporting for roughly two more weeks. See the
maintenance guide for how to replace the battery.

### E-410: Cloud unreachable

The hub is on Wi-Fi but cannot reach Fernhollow's servers. Local control and schedules keep
working. Check that your router allows outbound HTTPS on port 443 and that the date on the hub is
correct; a wrong date breaks the secure connection.

### E-512: Firmware check failed

The downloaded firmware did not pass its integrity check, so the hub kept its current version.
The hub retries the download automatically after one hour. Repeated E-512 errors usually mean an
unstable Wi-Fi connection.

## Restarting the hub

Hold the hub's reset button for three seconds to restart it. Your settings, schedules and pairing
are kept.

## Factory reset

Hold the reset button for twelve seconds, until the status light turns white. A factory reset
erases Wi-Fi settings, schedules and paired pods. History already uploaded to your account is not
deleted. Use a factory reset before giving the hub to someone else.
