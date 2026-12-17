# Bushby 3D model: version rules (set 11 Dec 2026, Matt: "Make a system and stick to it")

Every change gets a new number, chosen by these rules and nothing else. The corner label shows both numbers: **V<engine> · <model>**, e.g. `V3.1.0 · k3`. The tablet reports the same text to Home Assistant.

## Engine version: MAJOR.MINOR.PATCH (window.__bzEngine)
- **MAJOR**: a new engine generation. Raise it only when homes' parts must be rebuilt for the new engine to work. MINOR and PATCH go back to 0.
- **MINOR**: a change you can see or use. Something looks or behaves differently, or there's a new feature (e.g. furniture lowering with the walls, a new page, a new kind of pin). PATCH goes back to 0.
- **PATCH**: a fix or small adjustment with no new behaviour (a wrong colour, a label that overlaps, a crash).
- One version per published engine. Never re-publish a changed engine under an old number.
- Every new engine is published as app/engine/engine-<version>.txt, set in hub-files.json, copied to the laptop master, and logged in README.txt with its version, what changed and why.

## Model version, per home (house.json model part `v`)
- A letter for the home plus a number: Copenhagen **b**, the second home **k**. A new home gets the next free letter, recorded here.
- Raise it by one every time that home's model files change: a re-bake, re-processing or a changed atlas. It also makes phones and tablets fetch the new files instead of cached ones.
- Model numbers never go back and are never re-used.

## Release folders
- Named by date and time (`Release\YYYY-MM-DD HHMM`), with MD5.txt inside. README.txt and the Notion Homes row name the engine and model version in each.

## History
- 3.0.1 to 3.0.19: before these rules, every engine change raised the last number. They keep those numbers.
- 3.1.0 (11 Dec 2026): first version under these rules (furniture lowering in 10 cm steps, version label).
- 3.1.1 (11 Dec 2026): PATCH, fix to 3.1.0: furniture bends down smoothly as one closed shape; you no longer see inside cupboards.
- 3.2.0 (11 Dec 2026): MINOR, changes you can see: pins never sit on top of each other (one waits until there is room) and the white fade behind the top bar is back, lighter and shorter.
- 3.3.0 (11 Dec 2026): MINOR, new feature: Menu > Signal in customer previews (heat map of the hub signal from the home's own walls and device spots, same rule as Studio's Signal plan). Not shown on live homes.
- 3.4.0 (11 Dec 2026): MINOR, changes you can see: tall furniture comes down the same way as the walls, with a clean vertical cut at the line (3.1.1's bend made cupboards look like they were melting).
- 3.5.0 (11 Dec 2026): MINOR, new options and changes you can see: home setting heating:false; Climate uses Matter and other radio thermometers and matches areas by word; music pins show the track; TV "ambilight" glow.
- 3.5.1 (11 Dec 2026): PATCH: Ambilight painted on the wall behind the TV again; model files keep their own version (fv) so a parts change does not re-download the house; quicker start.
- 3.6.0 (11 Dec 2026): MINOR, change you can see: a "Loading your home" card with progress while the house downloads.
- 3.8.3 (13 Dec 2026): MINOR, new option: the hub helper input_number.away_heating_set_point (7-17 °C) sets Away and the lowest dial value (the lower of 14 °C and it) for that home; the room − buttons follow it. Homes without the helper are unchanged. Matt, for Worthing Away 12 °C.
- 3.8.4 (13 Dec 2026): PATCH, fix: the room card dial and the Welcome dials had their own 14 °C bottom; they now go as low as the home's Away setting (same rule as 3.8.3). Homes without the helper unchanged.
- 3.8.5 (13 Dec 2026): PATCH, fix: the camera's near plane follows the viewing distance, so phones no longer flicker between surfaces a few mm apart (Worthing); live pin cards use a home's guest name (gname) when it sets one. Released only as part of 3.9.0.
- 3.9.0 (13 Dec 2026): MINOR, new feature: Menu > Alexa, opening the Alexa page (bushby-alexa.js beside the model). The line only shows when that page's opener exists, which is only on homes Studio set up for Alexa (sensor.bushby_alexa_bridge); other homes look the same. Matt: "is it something we need to include on the engine?"
- 3.10.0 (13 Dec 2026): MINOR, change you can see: Huso brand (Huso logo in the top bar and Welcome, navy #13294B for teal, amber for the light, warm sand tints; room and outside temperature pins mint). Matt: "lets update master engine", Copenhagen only for now. NOT the newest in hub-files.json (stays 3.9.0) until the rebrand go-live day, so other homes are not offered it.
- 3.11.0 (13 Dec 2026): MINOR, change you can see: the version moves from the corner to the foot of the Menu; the Menu button is small (phone: a quarter of the bar, beside Heating; laptop: fits its word). Matt: "move the v number onto the menu", "menu button way smaller". Copenhagen only, like 3.10.0.
- 3.12.0 (13 Dec 2026): MINOR, change you can see, phones only (760 px and narrower; laptops and wall tablets unchanged): the gear is hidden and becomes the last Menu line ("Sign out or change home" / "Your homes"); Menu sits in the gear's top-right corner; no clock; 3D/Plan and Heating are slim; Key is a round icon button; the status line is a dot you tap to read (a second tap does what it always did; water detected always shows in full). Matt: "combine the menu and settings into one drop down", "key can be shortened into a button", "3d and plan a lot smaller", plus hide the clock and slim alert pill. Copenhagen only until go-live; hub-files.json stays 3.9.0.
- 3.12.1 (14 Dec 2026): PATCH, fixes 3.12.0 on phones. Matt: "the buttons at the top just don't look aligned". One row: logo left, 3D/Plan and Menu side by side on the right, both 36 px tall with the same corners and border, centred on the logo. Screens too narrow for one row keep 3D/Plan under the logo. Heating (homes with heating) sits on its own row at the left. Copenhagen only; hub-files.json stays 3.9.0.
- 3.12.2 (14 Dec 2026): PATCH, change you can see. Matt: "the brand logo is hard to see". Once the 3D sky is mostly dark, the logo turns white (white mark, navy chevron, gold dot, white word, soft shadow), and it turns navy again in daylight. Applies on every screen. Copenhagen only; hub-files.json stays 3.9.0.
- 3.12.3 (14 Dec 2026): PATCH, change you can see, phones only. The phone logo is the navy circle alone, the same height as 3D/Plan and Menu, with a thin white edge, the buttons' border and their shadow. The white fade is removed on a phone. Laptops and wall tablets keep the full logo, the fade and the white logo at night. Matt chose option I. Copenhagen only; hub-files.json stays 3.9.0.
- 3.12.4 (14 Dec 2026): PATCH, change you can see, phones only. The round huso logo is the Menu button, top right (white edge and button border; navy ring when open). 3D/Plan sits top left. The full huso logo heads the open Menu. Matt: "could the button be the menu button", "when you press the button it should show on the menu". Laptops unchanged. Copenhagen only; hub-files.json stays 3.9.0.
- Homes: Copenhagen b (b25 live), the second home k (k4 released).
- 3.18.2 (16 Dec 2026): PATCH, fix, homes only: tapping "X not responding" opens that device's own card (it opened the Heating page when the device had no room); a home without smart radiators never shows Worthing's room list; "Water detected" in a home no longer uses the letting's words (utility room, Airbnb). Matt: "When i selected the printer not working icon, this page opens up". Copenhagen only; hub-files.json stays 3.18.1. 3.19.0 must take patch_3182.py too before it goes into the master.
- 3.20.0 (17 Dec 2026): MINOR, changes you can see, homes only (3.19.x are the letting home's numbers, so homes go from 3.18.2 to 3.20.0): the water alert shows on the 3D view until the sensor is dry, with the room's name; 3D and Plan start closer on upright phones (760 px and narrower), worked out from each home's own rooms; Heating, Climate, Electricity price and Signal have the same page top and font as the app's other pages; the open Menu line is warm sand. Copenhagen only for now; hub-files.json stays 3.18.1. Base for the homes engine at the split on 20 Dec.
- 3.21.0 (17 Dec 2026): MINOR, new page, homes only: Home status (Menu, and the dot on the 3D home) holds leaks, doors, devices that aren't responding and the leak history; Climate keeps rooms, outside and heating. A door or leak sensor that isn't responding reads "Not known", never "All closed" or "All dry". Lettings keep their pages. Home b only for now; hub-files.json stays 3.18.1. Base for the homes engine at the split on 20 Dec, in place of 3.20.0.
