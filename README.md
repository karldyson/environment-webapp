# environment-webapp

A small web app for your phone's home screen. It opens on the outside temperature and lists every other location's temperature, humidity and CO2, with graphs, all read from Prometheus.

It's designed to work with:

* [pico-temperature](https://github.com/karldyson/pico-temperature): Raspberry Pi Pico W firmware that reads DS18B20, SHT3x and SCD4x sensors and multicasts the readings.
* [prometheus_temperature_exporter](https://github.com/karldyson/prometheus_temperature_exporter): receives those readings and exports them to Prometheus, including Grafana dashboards.

There are [blog articles](https://karld.blog/tags/temperature) that talk about them.

## What it shows

* **Outside, first and big:**
  * the current temperature;
  * whether it's rising, falling or steady, and how fast in °C per hour;
  * the low and high over the graph range;
  * a graph.

  Below 3 °C the temperature turns blue (frost).
* **Everywhere else:** one row per location with its temperature and trend arrow, plus chips for:
  * relative humidity, coloured like the exporter's Grafana dashboards (green 40–60%);
  * CO2, coloured green below 800 ppm, then yellow, orange from 1000 ppm and red from 1400 ppm;
  * condensation risk, when the air is within 3 °C of its dew point;
  * a warning when the location hasn't been heard from for over a minute.
* **Tap a location** to see:
  * its low and high, and its trend;
  * its margin above dew point;
  * when it was last heard from;
  * graphs of temperature, humidity and CO2 (whichever it sends).

  Tap again to close it. The app remembers which locations you opened.
* **Graphs:** switch between 24 hours, 48 hours and 7 days at the top of the list. Drag a finger along a graph, or hover with a mouse, to read the value at that time.
* **Refreshing:** every 30 seconds, and straight away when you switch back to the app. If the server can't be reached, a banner says so and the last readings stay on screen.
* **Layout:** light and dark mode follow your phone. On a wider screen, or a phone turned sideways, Outside sits beside the list.
* **Locations without a current reading are left out,** for example a test unit that has since gone.

There are no libraries and no requests to anywhere except your own server; the graphs are plain SVG.

## Requirements

* A web server with PHP 7.4 or later that can reach Prometheus. The PHP curl extension is optional; without it, PHP's built-in HTTP support is used.
* Prometheus scraping prometheus_temperature_exporter:
  * 2.0.0 or later for humidity;
  * 3.0.0 or later for CO2.
* For the dew point margin and condensation warning, the exporter's recording rules (`prometheus_temperatured.rules.yml`).

## Installing

1. Copy these files to a directory your web server serves:
   * `app.html`, `app.css`, `app.js`
   * `api.php`, `config.example.php`
   * `manifest.webmanifest`, `icon.svg`, `icon-192.png`, `icon-512.png`, `apple-touch-icon.png`
1. In that directory, copy `config.example.php` to `config.php` and edit it (see [Settings](#settings)).
1. Open `app.html` in a browser.

To add it to an iPhone's home screen: open it in Safari, tap Share, then **Add to Home Screen**. It opens full screen, like an app. On Android, use Chrome's **Add to Home screen** or **Install app**.

There's no offline mode. That would need a service worker, which browsers only allow over HTTPS.

## Settings

`config.php` holds your settings. Git ignores it, so your server's details never end up in the repo. `config.example.php` shows every setting:

| Setting | Example | Meaning |
|---|---|---|
| `prometheus` | `http://localhost:9090` | **Required.** The Prometheus that scrapes the exporter, as `api.php` reaches it |
| `bearer_file` | `null` | A file holding a bearer token to send to Prometheus, if it's behind something that needs one. Keep it outside the web root |
| `skip_sensors` | `['DefaultSensorName']` | Locations to leave out, by `sensor_name` (e.g. `ColdWaterTank`) |
| `outside` | `'Outside'` | The `sensor_name` shown big at the top |
| `order` | `[]` | Optional order for the list, by `sensor_name`. Anything not listed follows alphabetically |
| `grafana_url` | `null` | Optional link in the footer, e.g. to the exporter's Environment dashboard |

## The data behind it

`app.html` gets everything from `api.php`. That runs a fixed set of PromQL queries; the browser can't send its own.

* `api.php?range=24h` (or `48h`, `7d`) returns JSON with each location's:
  * latest values and trend;
  * low and high over the range;
  * graph series.
* `api.php?format=text`, or any request from `curl` or `wget`, returns a plain-text summary:

```
$ curl -s https://example.com/environment/api.php
⬇️  21.8 °C  29.0 °C  34.2 °C - Airing Cupboard
➡️   3.9 °C   6.3 °C   8.2 °C - Garage
⬆️  16.9 °C  18.8 °C  21.5 °C - Office, 46% RH, 686 ppm CO2
⬇️  -0.4 °C   5.7 °C   8.6 °C - Outside
Fetched at Thu Nov 26 12:50:17 UTC 2026 (min/max over 24h)
```

Each line shows the trend, then the low, current and high temperatures, then the location.

## Changes

See [CHANGELOG.md](CHANGELOG.md).

## License

Apache 2.0; see [LICENSE](LICENSE).

## Copyright

&copy; Copyright 2026 Karl Dyson. All rights reserved.

## Warranty

None. Nada. Zilch. Nothing. Neither stated, or implied.
