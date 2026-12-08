# Installing the GC-7

> Fictional product. Fernhollow Systems and the GC-7 do not exist; this handbook was written as
> sample data for docs-chat's retrieval evaluation.

## Before you start

You need a 2.4 GHz Wi-Fi network that reaches the greenhouse, a smartphone with the Fernhollow
Grow app, and a power outlet within two metres of where the hub will hang. The hub does not
support 5 GHz networks or captive portals such as hotel-style login pages.

## Mounting the hub

Mount the hub on a post or wall at eye level, out of direct spray from misters and sprinklers.
The hub is splash resistant but not waterproof. Keep at least 30 cm of clearance below it for
the cables. Use the included template to drill two holes, and fit the hub onto the screws so it
hangs from its keyhole slots.

Avoid mounting the hub on a metal frame member if you can: large sheets of metal shorten the
radio range to the sensor pods.

## Wiring the valve module

Turn off the hub power before wiring. Each VM-4 valve module has one common terminal (C) and four
zone terminals (Z1 to Z4).

1. Connect the common wire from all valves to terminal C.
2. Connect each valve's individual wire to a zone terminal.
3. Connect the valve module to the hub with the supplied ribbon cable.
4. To add more zones, chain a second or third module to the first one's OUT port.

The valve module powers 24 V AC solenoid valves only. Do not connect pumps or mains-voltage
equipment directly; use a pump-start relay for those.

## Pairing sensor pods

New pods ship in storage mode to save their battery. To pair a pod:

1. In the app, open **Devices > Add sensor pod**.
2. Pull the battery tab, then press and hold the pod's button for five seconds until the LED
   pulses amber.
3. The app shows the pod's serial number. Assign it to a zone and give it a name.

If the LED blinks red three times, pairing timed out; hold the button again. Pods must be within
about 10 m of the hub during pairing. You can move them afterwards.

## Connecting to Wi-Fi

During setup the hub creates a temporary network named `GC7-SETUP-xxxx`. The app joins it
automatically and asks for your Wi-Fi name and password. When the hub's status display shows a
solid green cloud icon, it is online.

## First boot and firmware update

On first connection the hub checks for new firmware and installs it before anything else. This
takes up to ten minutes. Do not unplug the hub while the display shows the update progress bar.
After the update the hub restarts and the app offers to create your first watering schedule.
