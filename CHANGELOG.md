# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
uses [Semantic Versioning](https://semver.org/). Releases are tagged `vX.Y.Z`.

## [1.0.0] - 2026-12-03

First release. This is the successor to the phone page in
[temperature-website](https://github.com/karldyson/temperature-website).

### Added
- `app.html`: a web app for the phone's home screen.
  - It opens on the outside temperature: the current value, trend in °C per hour, low and high, and a
    graph.
  - Every other location follows, with humidity and CO2 chips, a condensation warning, and a warning
    when a location goes quiet.
  - Tap a location for its graphs of temperature, humidity and CO2.
  - Graphs cover 24 hours, 48 hours or 7 days. Drag along one to read a value.
  - It refreshes every 30 seconds and when you return to it, and shows a banner if the server can't be
    reached.
  - Light and dark mode, with a side-by-side layout on wide screens and in landscape.
  - A web app manifest and icons, so it opens full screen from the home screen.
- `api.php`: JSON for the app from a fixed set of Prometheus queries, or a plain-text summary for
  `curl`.
- `config.example.php`: copy it to `config.php`, which git ignores.

[1.0.0]: https://github.com/karldyson/environment-webapp/releases/tag/v1.0.0
