# Climate Control

> Fictional product. Fernhollow Systems and the GC-7 do not exist; this handbook was written as
> sample data for docs-chat's retrieval evaluation.

## Temperature setpoints

Climate control needs the CP-1 climate probe. You set a day setpoint and a night setpoint; the
default is 24 °C by day and 16 °C at night. Day starts at sunrise and ends at sunset for the
greenhouse's location, or at fixed times if you prefer.

## Vent control

Motorised vent openers are wired to the hub's VENT terminals. The hub opens the vents in steps
of 20% as the air temperature rises above the setpoint, and closes them as it falls. Vents close
completely when wind speed from a connected anemometer exceeds 40 km/h, to protect the hinges.

## Fans

Circulation fans run on a fan curve: off below the setpoint, 30% speed at the setpoint, and full
speed at 6 °C above it. Fans on variable-speed outputs follow the curve smoothly; fans on plain
relay outputs switch on at the 30% point.

## Humidity

The hub tracks relative humidity and the vapour pressure deficit (VPD). When humidity stays above
85% for more than 20 minutes, the hub briefly opens the vents and runs the fans to dry the air,
which reduces the risk of fungal disease such as grey mould.

## CO2 readings

The CP-1 probe reports CO2 concentration. The GC-7 only displays and logs CO2; it does not
control CO2 burners or bottled CO2 injection.

## Night setback

Night setback lowers the heating target overnight to save energy. Plants such as tomatoes and
peppers tolerate a 6 to 8 °C drop at night without harm. Setback starts one hour after sunset by
default.

## Heat alarm

If air temperature reaches 38 °C, the hub raises a heat alarm: it opens all vents fully, runs all
fans at full speed, and sends a push notification. The alarm clears when the temperature falls
below 35 °C.
