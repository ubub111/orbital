# ORBITAL / Beyond the known

An independent, responsive experimental WebGL portfolio site about planets and orbital mechanics.

## Live site

**https://ubub111.github.io/orbital/** (requires enabling GitHub Pages in repository settings).

## Features

- Native WebGL 1.0 full-screen procedural fragment shader, animated starfield and planets.
- Three selectable worlds: Earth, Mars and Saturn (stylized illustrations, not accurate astronomical textures).
- Earth circular-orbit calculator with adjustable 200–2000 km altitude, orbital speed and period derived from Earth's standard gravitational parameter.
- Responsive layout, scroll reveal, accessible controls, reduced-motion support and reduced GPU pixel density.
- No tracking scripts, no external JavaScript, no build tools and no runtime dependencies.

## Run locally

```bash
python -m http.server 8000
```

Open **http://localhost:8000/**. You may also open `index.html` directly.

## GitHub Pages

Repository owner: Settings → Pages → Build and deployment → **GitHub Actions**. The workflow at `.github/workflows/pages.yml` deploys the site on push to `main`.

## Limitations

This is an independently developed **portfolio concept**, not a real space organization. Orbital calculations assume a circular two-body Earth orbit with no drag, perturbations or relativity. Planetary rendering is a stylized procedural shader, not an astronomical simulation. Native WebGL availability is device-dependent; a CSS fallback is provided.

## Stack

Semantic HTML · CSS · Vanilla JavaScript · WebGL / GLSL · GitHub Actions / Pages

© 2026 ORBITAL — Portfolio demo.
