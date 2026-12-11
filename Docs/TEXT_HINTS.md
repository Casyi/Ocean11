# Text hints

Every piece of text the wearer sees, in order. The step numbers are those of `Docs/STORYBOARD_V3.md`. The spoken lines are in `Docs/VOICE.md`.

## The rule

The text says **what to do**. The voice tells the story. They never say the same thing, and the text is never spoken.

- Five words or fewer, where possible.
- One text at a time, on a small panel low in the view.
- Show it when the wearer has to do something. Hide it as soon as they have done it.
- A step with no text below should show no text.

## Texts, step by step

| Step | Text on screen | Show it when | Hide it when |
| --- | --- | --- | --- |
| Start | "Le Pigeon Voyageur" and under it "For the birds that carried our messages home." | The Lens starts, for 3 seconds | The crack appears |
| 1 | "Come closer" | The crack is on the floor | The wearer is about 1 m from the crack |
| 5 | "Tap the shell" | The egg floats in front of the wearer | The first tap |
| 7 | "Hold out your open hand" | The chick has hatched and backed away | The open hand is seen |
| 8 | "Lower your hand" | Seed is in the palm | The chick starts to eat |
| 13 | The name of the place, for example "Le Greenwich" | The bird's memory has become the place | The memory folds into the card |
| 15 | "Take your pigeon to Le Greenwich · 150 m" | The memory has folded into the card by the hand | The wearer arrives. The distance counts down on the way |
| 18 | "Take a picture, so it remembers" | The wearer arrives at the place | The picture is taken |
| 22 | Two buttons: "Next place" and "Go home" | The chick has grown | One of them is pressed |

Steps 2, 3, 4, 6, 9 to 12, 14, 16, 17, 19 to 21, 23 and 24 have no text.

## Texts that only show when needed

| Text | Show it when |
| --- | --- |
| "Finding the sky…" | The walk has started and there is no GPS position yet |
| A button: "I'm here" | After 60 seconds of walking, in case GPS does not bring the wearer to the place |
| "That was the last place." | "Next place" is pressed and no place is left |
| "See you next time." | "Go home" is pressed |

## The names of the places

Use these exact names on the card and above the memory: "Le Greenwich", "La Fleur en Papier Doré", "Magritte Museum", "Pigeon Soldier monument".

## One text to change in the project

The walk script still shows "You're here. Take a picture." on arrival. The story text is "Take a picture, so it remembers". Change the field **Arrived Text** on the `PlaceGuide` component in `Assets/Walk/MysteryWalk.prefab`.

## Test texts, not part of the experience

The test menu, "Make a memory" and the place buttons in the Memories test area are for the team only. Switch them off for the jury.
