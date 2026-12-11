# Fonts

## Playwrite BE WAL: our handwriting

The joined-up handwriting of the "Ceci n'est pas une Lens." caption. It is modelled on the handwriting taught in Belgian (Walloon) schools, which fits a Magritte piece made in Brussels.

- **File:** `Assets/Fonts/PlaywriteBEWAL-Regular.ttf`. Pick it in a Text component under Font. Its `.meta` is committed, so everyone's Lens Studio uses the same asset ID: don't re-import it.
- **Weight:** Regular (400), the heaviest this font has. It was made from Google Fonts' variable file (weights 100 to 400) as one fixed weight, because thin strokes disappear on the glasses.
- **Characters:** French accents (é è à ç), apostrophes and « » are included.
- **Licence:** SIL Open Font License 1.1, by TypeTogether (Veronika Burian, José Scaglione). Free to use in the Lens and to keep in this repository; the licence text is in `Docs/Fonts/OFL-PlaywriteBEWAL.txt`. Don't sell the font on its own.

## Keeping it readable on SPECS

Joined-up handwriting is slower to read than print, and the glasses only add light. Starting values; check them on the glasses at the real distance:

- **Short lines only:** titles, captions, place names, the pigeon's words. About six words at most per line.
- **Instructions stay in a plain sans font** (the UI Kit's default), such as "Pinch the bread and pull" or "Take a picture, so it remembers". They have to be read at a glance, often while moving.
- **Big:** capital letters at least about 3 cm tall for text 1 m away, and 6 cm at 2 m. Thin joins break up when smaller.
- **Bright:** white or a light tint. Dark text is invisible (black shows as see-through), and so is a dark outline or shadow.
- **Thicker strokes if needed:** give the Text an outline in the same colour as the letters, about 0.05 to 0.1. It fattens the strokes without changing the look.
- **A calm background:** keep it off bright sky, clouds or the white splats. Over busy content, put it on a UI Kit panel.
- **Facing the wearer,** not flat on the floor: script read at an angle is much harder.
