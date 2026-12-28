# The brand of tsugo

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="logo/logo-light.svg">
  <img src="logo/logo.svg" alt="tsugo" width="300">
</picture>

**[tsugo-brand.pdf](tsugo-brand.pdf) shows how to use it**, with examples: the logo, the space around it, the colors, the dog, the fonts, and what not to do.

| Folder | What is in it |
|---|---|
| [`logo/`](logo) | The logo (`logo`) and only the word (`word`). `-light` is for a dark background |
| [`icon/`](icon) | The icon in yellow, green and black. Yellow is the first choice |
| [`dog/`](dog) | The dog in each pose, in five coats |
| [`social/`](social) | A share image (1200 × 630) and an avatar (1024 × 1024) in the three colors |
| [`colors.css`](colors.css) | The colors, as CSS variables |

Each drawing is an SVG and a PNG. The PNG files of the logo and the dog have no background.

## The most important rules

- The name is **tsugo**, always in lower case.
- Use the dark word on yellow and white, and `-light` on green and black.
- The dog can stand beside the word. It is never one of its letters.
- Keep the white line around the dog. Without it, the dog goes away on black.
- Do not stretch or rotate the logo, and do not give it other colors.

## The dog

| | | | |
|:---:|:---:|:---:|:---:|
| <img src="dog/tsugo/head.svg" width="130" alt=""><br>`head` | <img src="dog/tsugo/happy.svg" width="130" alt=""><br>`happy` | <img src="dog/tsugo/sad.svg" width="130" alt=""><br>`sad` | <img src="dog/tsugo/listening.svg" width="130" alt=""><br>`listening` |
| <img src="dog/tsugo/peeking.svg" width="150" alt=""><br>`peeking` | <img src="dog/tsugo/sitting.svg" width="130" alt=""><br>`sitting` | <img src="dog/tsugo/sleeping.svg" width="150" alt=""><br>`sleeping` | <img src="dog/tsugo/walking.svg" width="150" alt=""><br>`walking` |

Black and tan is tsugo. The other coats are its friends: `sesame`, `sakura`, `cream` and `red`. Only tsugo has the pose `listening`.

## The colors

| | Page | Text | Button |
|---|---|---|---|
| Yellow | `#ffce3d` | `#1d1822` | `#1d1822` |
| Green | `#0f4a3a` | `#fbf3e2` | `#ffc98f` |
| Black | `#000` | `#fff4ea` | `#ff8fb0` |

The fonts are [Inter Tight](https://fonts.google.com/specimen/Inter+Tight) for titles and text, and [JetBrains Mono](https://fonts.google.com/specimen/JetBrains+Mono) for code.

## To change it

Only this README is written by hand. The other files come from the drawings and the colors of the site, so that the two are always equal. In [tsugo-lp](https://github.com/tsugohq/tsugo-lp):

```sh
pnpm brand
pnpm brand:kit ../tsugo/brand
```

`pnpm brand` makes the files of the site, and `pnpm brand:kit` makes this folder. They need a Mac with the Brave browser.
